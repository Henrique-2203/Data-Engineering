import { randomUUID } from 'node:crypto';
import type { Db } from '../db.ts';
import { config } from '../config.ts';
import { isPlatformAdmin } from '../reports.ts';
import { createWebPushAdapter, loadDevices, type sendToSubscriptions } from '../push.ts';
import { AdapterRegistry, SimulatedFcmAdapter, type DeviceAdapter, type DeviceMessage } from './adapters.ts';
import { FcmAdapter, fcmReady, googleAdcAuth } from './fcm.ts';
import { LOCKED_CATEGORIES, type DeliveryMode, type NotificationCategory, type NotificationPriority, type NotificationScope, type NotificationSocketEvent, type NotificationTarget } from '../../../shared/notifications.ts';
import { DELIVERY_TTL_MS, EVENT_TYPES, type EventTypeName, isEventType } from './catalog.ts';
import { setEngine } from './hub.ts';
import { reconcileEvents } from './reconcile.ts';
import { OpsService } from './ops.ts';

/**
 * Notification Engine (fase N1).
 *
 * evento de negócio -> publish() -> [um único comando SQL: evento + notificações + fila] -> worker -> adaptadores (Socket.IO, Web Push)
 *
 * - A fonte da verdade é o banco: o histórico existe mesmo com todos os aparelhos offline.
 * - Idempotente (chave de deduplicação única) e atômico (evento, notificações e fila nascem na MESMA instrução).
 * - Nunca bloqueia o fluxo de negócio: publish() não lança erro. Nada de rede dentro da criação.
 * - Entrega pelo menos uma vez, com repetição possível: não existe "exatamente uma vez" com provedores externos.
 * - Quem é da equipe é conferido de novo na leitura E na entrega (revogar o privilégio corta o que ainda não saiu).
 */

export interface RealtimeLike {
  emitUser(userId: string, event: string, payload: unknown): void;
  isActive(userId: string): boolean;
  /** quantos aparelhos da pessoa estão conectados (opcional: sem isto o motor não sabe e não afirma que ninguém ouviu) */
  connectedCount?(userId: string): number;
  /**
   * presença POR APARELHO (N4.1; opcional): sem ela o motor mantém a regra antiga por pessoa. Com ela, a atividade no computador NÃO cala o
   * celular, e um aparelho que o app não identificou conta como "não sei" (nunca suprime por falta de informação).
   */
  presence?: { isDeviceConnected(userId: string, installId: string): boolean; isDeviceForeground(userId: string, installId: string): boolean };
}

export interface PublishInput {
  type: EventTypeName;
  /** chave de deduplicação: o mesmo acontecimento publicado duas vezes vira uma notificação só */
  dedupeKey: string;
  /** id seguro da entidade (chamado, denúncia, conta...), só para abrir o detalhe depois de autorizar */
  entityId?: string | null;
  entityType?: string | null;
  /** só vale se o tipo permitir (priorityRange); fora do limite é ignorado */
  priority?: NotificationPriority;
  /** só para testes/uso interno: destinatários explícitos (ids). Padrão: a equipe atual */
  recipients?: string[];
}

export interface DeliveryContext {
  outboxId: string;
  notificationId: string;
  userId: string;
  username: string;
  channel: 'socket' | 'webpush';
  attempts: number;
  scope: NotificationScope;
  category: NotificationCategory;
  priority: NotificationPriority;
  title: string;
  body: string;
  target: NotificationTarget;
  createdAt: string;
  /** fim do prazo de ENTREGA desta linha da fila (ISO); o provedor recebe o tempo restante (FCM: ttl) */
  expiresAt?: string;
}

/**
 * Resultado de UMA tentativa de transporte (o que o transporte consegue afirmar de verdade):
 *  - accepted: o provedor de push aceitou em TODAS as inscrições atuais (não é visualização);
 *  - partial:  aceitou em algumas e as outras foram encerradas/recusadas de vez;
 *  - emitted:  emitido ao Socket.IO para N clientes conectados (não é confirmação do cliente);
 *  - no_client: ninguém conectado (a notificação continua persistida e é recuperada pela API);
 *  - retry:    falha temporária (`accepted` = quantas inscrições já aceitaram, para fechar como parcial se esgotar);
 *  - failed:   falha definitiva; suppressed: decidido não enviar (preferência, revogação, sem aparelho...).
 */
export type AdapterResult = { result: 'accepted' | 'partial' | 'emitted' | 'no_client' | 'retry' | 'failed' | 'suppressed'; detail?: string; accepted?: number; retryAfterMs?: number };

// ----------------------------------------------------------------------------------------------
// Decisão de entrega: função PURA (testável sem banco)
// ----------------------------------------------------------------------------------------------

export interface DecideInput {
  scope: NotificationScope;
  category: NotificationCategory;
  priority: NotificationPriority;
  channel: 'socket' | 'webpush';
  /** modo escolhido pela pessoa para a categoria (null = padrão: imediato) */
  mode: DeliveryMode | null;
  /** a pessoa AINDA é da equipe? (conferido agora, não quando a notificação nasceu) */
  isAdminNow: boolean;
  alreadyRead: boolean;
  /** a pessoa está com o Resenha aberto e visível em algum aparelho (por pessoa, NÃO por aparelho) */
  userActive: boolean;
  /** já existe outra notificação do mesmo grupo dentro da janela */
  groupedRecently: boolean;
}
export type Decision = { send: true } | { send: false; reason: string };

/**
 * Regras:
 *  - privilégio revogado: nada de notificação administrativa, em nenhum canal;
 *  - já lida: não avisa de novo;
 *  - segurança e infraestrutura (categorias travadas) e P0: sempre imediato, ignoram preferências;
 *  - P1: "só na central" é respeitado; resumo/desligado viram imediato (P1 nunca some);
 *  - P2–P4: seguem a preferência (imediato / resumo / só central);
 *  - Web Push: presença NÃO suprime P0–P2 (um computador aberto não pode calar o celular); só o P3 some quando a pessoa está ativa
 *    (o Socket.IO já avisou), e o P3 repetido no mesmo grupo é agrupado.
 */
export function decide(i: DecideInput): Decision {
  if (i.scope === 'admin' && !i.isAdminNow) return { send: false, reason: 'revoked' };
  if (i.alreadyRead) return { send: false, reason: 'already_read' };
  const locked = (LOCKED_CATEGORIES as readonly string[]).includes(i.category);
  const mode: DeliveryMode = locked || i.priority === 0 ? 'immediate' : (i.mode ?? 'immediate');
  if (i.priority === 1) {
    if (mode === 'center') return { send: false, reason: 'center_only' };
  } else if (mode === 'center') return { send: false, reason: 'center_only' };
  else if (mode === 'digest') return { send: false, reason: 'digest_pending' };
  else if (mode === 'off') return { send: false, reason: 'off' };
  if (i.channel === 'webpush') {
    if (i.priority >= 3 && i.userActive) return { send: false, reason: 'user_active' };
    if (i.priority >= 3 && i.groupedRecently) return { send: false, reason: 'coalesced' };
  }
  return { send: true };
}

/** Espera antes da próxima tentativa: exponencial com jitter (30 s, 1 min, 2 min... teto de 1 h). */
export function backoffMs(attempts: number, rand: () => number = Math.random): number {
  const base = Math.min(30_000 * 2 ** Math.max(0, attempts - 1), 3_600_000);
  return Math.round(base * (0.5 + rand() * 0.5));
}

/** Texto de erro SEM URLs, e-mails, IPs nem sequências longas de números/letras (poderiam ser dados de alguém). */
export function sanitizeError(e: unknown): string {
  return String((e as { message?: string })?.message ?? e)
    .replace(/https?:\/\/\S+/g, '[url]')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]')
    .replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, '[ip]')
    .replace(/[A-Za-z0-9_-]{24,}/g, '[id]')
    .slice(0, 200);
}

const GROUP_WINDOW_MIN: Record<string, number> = Object.fromEntries(
  Object.values(EVENT_TYPES).flatMap((t) => ('group' in t && t.group ? [[t.group.key, t.group.windowMin] as const] : [])),
);

// ----------------------------------------------------------------------------------------------
// Caixa de testes (nada é enviado de verdade)
// ----------------------------------------------------------------------------------------------

export interface TestOutboxItem {
  channel: 'socket' | 'webpush';
  userId: string;
  nid: string;
  title: string;
  body: string;
  priority: number;
  target: string;
  /** quantas inscrições de Web Push receberiam (webpush) */
  subscriptions?: number;
}
const testOutbox: TestOutboxItem[] = [];
export const getTestOutbox = () => testOutbox.slice();
export const clearTestOutbox = () => void (testOutbox.length = 0);

// ----------------------------------------------------------------------------------------------

export interface EngineOptions {
  rt?: RealtimeLike;
  /** quem é da equipe AGORA (padrão: PLATFORM_ADMINS) */
  isAdmin?: (username: string) => boolean;
  /** nomes de usuário da equipe (padrão: PLATFORM_ADMINS) */
  adminUsernames?: () => string[];
  testOutbox?: boolean;
  maxAttempts?: number;
  tickMs?: number;
  /** quanto tempo a reserva de um item vale antes de outro worker poder assumir (é renovada por item, logo antes de processá-lo) */
  lockSeconds?: number;
  batch?: number;
  /** tempo máximo de UM transporte (padrão: 80% da reserva, no máximo 60 s). Só os testes mudam, para simular um worker travado. */
  adapterTimeoutMs?: number;
  /** acorda o worker logo depois de publicar (padrão: sim; os testes desligam para controlar o momento do processamento) */
  autoKick?: boolean;
  /** troca o envio ao provedor de Web Push (testes: simula aceite parcial, falhas temporárias e permanentes por inscrição) */
  pushSender?: typeof sendToSubscriptions;
  /** testes: registra o simulador de FCM (sem credenciais nem rede) no canal fcm; 'lab' = aceita qualquer token (marcado como simulado) */
  simulateFcm?: boolean | 'lab';
  /**
   * N4.2: adaptador FCM a usar (testes: FcmAdapter com OAuth fictício e transporte local). Sem isto, o FCM REAL só é registrado com
   * FCM_ENABLED=1, FCM_PROJECT_ID e GOOGLE_APPLICATION_CREDENTIALS; faltando qualquer um, o canal fica "não implementado" e nada é enviado.
   */
  fcm?: DeviceAdapter | null;
  /** troca os transportes (testes) */
  adapters?: Partial<Record<'socket' | 'webpush', (ctx: DeliveryContext) => Promise<AdapterResult>>>;
}

export class NotificationEngine {
  private timer: ReturnType<typeof setInterval> | null = null;
  /** timer único da próxima entrega pendente (retentativa ou reserva vencida); nulo quando não há nada a esperar */
  private wake: ReturnType<typeof setTimeout> | null = null;
  private lastCleanup = 0;
  private lastReconcile = 0;
  /** falhas de PUBLICAÇÃO (o aviso não nasceu): contagem + últimas, sem dados de pessoas (só tipo, hora e classe do erro) */
  publishFailureCount = 0;
  readonly publishFailures: { at: string; type: string; error: string }[] = [];
  reconcileStats = { runs: 0, published: 0, lastAt: null as string | null, lastError: null as string | null, sourceErrors: {} as Record<string, string> };
  /**
   * Recuperação de publicações que FALHARAM (N4.2.1). A publicação é idempotente pela dedupeKey, então tentar de novo nunca duplica.
   * Só há timer quando existe falha pendente (sem falhas = nenhuma consulta extra; o Neon pode dormir). Depois das tentativas:
   *  - tipo reconciliável (o fato está no banco): "awaiting_reconcile" — a reconciliação continua procurando por 48 h;
   *  - tipo NÃO reconciliável (e-mail falhando, capacidade, backup ok, testes): "unrecoverable", visível no diagnóstico.
   */
  private readonly recovery = new Map<string, { input: PublishInput; attempts: number; firstAt: string; lastAt: string; error: string; state: 'pending' | 'recovered' | 'awaiting_reconcile' | 'unrecoverable' }>();
  private recoveryTimer: ReturnType<typeof setTimeout> | null = null;
  /** espera entre as tentativas (ms); os testes encurtam */
  recoveryDelaysMs = [30_000, 2 * 60_000, 10 * 60_000, 30 * 60_000];
  private lastCount = 0;
  private running: Promise<number> | null = null;
  private stopped = false;
  private readonly isAdmin: (u: string) => boolean;
  private readonly admins: () => string[];
  private readonly maxAttempts: number;
  private readonly lockSeconds: number;
  private readonly batch: number;
  private emailFailures: number[] = [];

  constructor(
    readonly db: Db,
    private readonly opts: EngineOptions = {},
  ) {
    this.isAdmin = opts.isAdmin ?? isPlatformAdmin;
    this.admins = opts.adminUsernames ?? (() => config.platformAdmins);
    this.maxAttempts = opts.maxAttempts ?? config.notificationEngine.maxAttempts;
    this.lockSeconds = opts.lockSeconds ?? 120;
    this.batch = opts.batch ?? 20;
    // central de operações (N3): ocorrências ativas; o aviso P0 reaproveita o catálogo e a fila da N1 (uma vez por geração da ocorrência)
    // adaptadores de entrega POR CANAL (N4.1): só o Web Push é real; fcm/electron ficam "não implementados" (nunca afirmam sucesso)
    this.adapters = new AdapterRegistry([createWebPushAdapter(db, opts.pushSender)]);
    if (opts.fcm) this.adapters.register(opts.fcm);
    else if (opts.fcm === undefined && fcmReady()) this.adapters.register(new FcmAdapter({ projectId: config.fcm.projectId!, auth: googleAdcAuth() }));
    if (opts.simulateFcm) {
      this.fcmSimulator = new SimulatedFcmAdapter(opts.simulateFcm === 'lab');
      this.adapters.register(this.fcmSimulator);
    }
    this.ops = new OpsService(db);
    this.ops.sources = {
      emailSuspected: () => this.emailFailures.length,
      publishCritical: async (id, generation) => void (await this.publish({ type: 'ops_critical', dedupeKey: `ops-critical:${id}:${generation}`, entityType: 'occurrence', entityId: id })),
    };
  }

  /** Ocorrências operacionais (N3). */
  readonly ops: OpsService;
  /** Adaptadores de entrega por canal (N4.1). */
  readonly adapters: AdapterRegistry;
  /**
   * Aviso DIRETO pelo FCM fora da fila (N4.2), para o fluxo que já existe sem fila: a resposta do suporte à pessoa (o Web Push dele continua
   * no sendPush). Texto genérico + `sid` só. Só envia com o FCM REAL disponível (flag e credenciais); o aparelho com o app em primeiro plano
   * é poupado (o Socket.IO já mostrou); a atividade em OUTRO aparelho não cala o celular. Sem retentativa, como o envio que já existia.
   */
  async deliverDirectFcm(userId: string, msg: DeviceMessage): Promise<number> {
    if (this.stopped || !this.adapters.available('fcm')) return 0;
    try {
      const presence = this.opts.rt?.presence;
      const devices = (await loadDevices(this.db, [userId])).filter((d) => d.channel === 'fcm' && !(d.install_id && presence?.isDeviceForeground(userId, d.install_id)));
      if (!devices.length) return 0;
      const out = await this.adapters.get('fcm').send(this.db, devices, { ...msg, expiresAt: msg.expiresAt ?? new Date(Date.now() + 12 * 3600_000).toISOString() });
      for (const r of out) {
        await this.db.query('update push_subscriptions set last_attempt_at = now(), last_result = $2, last_detail = $3 where id = $1', [r.id, r.result, r.result === 'accepted' ? null : (r.detail ?? null)]);
        if (r.result === 'permanent' && r.detail === 'gone') await this.db.query("update push_subscriptions set state = 'expired', expired_at = now() where id = $1", [r.id]);
      }
      return out.filter((r) => r.result === 'accepted').length;
    } catch (e) {
      console.warn('[fcm] aviso direto falhou', sanitizeError(e));
      return 0;
    }
  }

  /** FCM (N4.2) para o diagnóstico da equipe: ligado ou não e só CONTAGENS por classe de resultado (nunca tokens, ids ou payloads) */
  fcmHealth() {
    const a = this.adapters.get('fcm');
    const stats = a instanceof FcmAdapter ? { ...a.stats } : null;
    return { available: this.adapters.available('fcm'), simulated: a.simulated, stats };
  }
  /** só nos testes (simulateFcm): o que o simulador "enviou" */
  fcmSimulator: SimulatedFcmAdapter | null = null;

  get testMode() {
    return this.opts.testOutbox ?? config.notificationEngine.testOutbox;
  }

  isAdminNow(username: string) {
    return this.isAdmin(username);
  }

  // ---------- publicar ----------

  /** Destinatários administrativos: a equipe atual que existe no banco. */
  async adminRecipients(): Promise<{ id: string; username: string }[]> {
    const names = this.admins();
    if (!names.length) return [];
    const rows = await this.db.query<{ id: string; username: string }>('select id, username from users where username = any($1) and not is_bot', [names]);
    return rows.filter((r) => this.isAdmin(r.username));
  }

  /**
   * Cria evento + notificações + fila numa ÚNICA instrução SQL (atômica no Postgres e no PGlite). Idempotente por dedupeKey.
   * Nunca lança erro: uma falha aqui não pode quebrar cadastro, suporte, denúncia etc.
   */
  async publish(input: PublishInput): Promise<{ created: number; duplicate: boolean } | null> {
    if (this.stopped) return null;
    try {
      if (!isEventType(input.type)) return null;
      const t = EVENT_TYPES[input.type] as import('./catalog.ts').EventType;
      let priority: NotificationPriority = t.priority;
      if (input.priority !== undefined && t.priorityRange && input.priority >= t.priorityRange[0] && input.priority <= t.priorityRange[1]) priority = input.priority;
      let users: string[];
      if (input.recipients) users = [...new Set(input.recipients)];
      else if (t.scope === 'admin') users = (await this.adminRecipients()).map((a) => a.id);
      else return null; // pessoais (fase N5) sempre com destinatários explícitos
      if (!users.length) return { created: 0, duplicate: false };
      const eventId = randomUUID();
      const ids = users.map(() => randomUUID());
      const [r] = await this.db.query<{ events: number; created: number }>(
        `with ev as (
           insert into notification_events (id, type, category, scope, priority, entity_type, entity_id, dedupe_key)
           values ($1::text, $2::text, $3::text, $4::text, $5::smallint, $6::text, $7::text, $8::text)
           on conflict (dedupe_key) do nothing returning id
         ), rec as (
           -- "desligado" só vale de P2 para baixo: P0 e P1 nunca são descartados pela preferência
           select r.nid, r.uid from unnest($9::text[], $10::text[]) as r(nid, uid)
           where not exists (select 1 from notification_preferences p where p.user_id = r.uid and p.category = $3::text and p.mode = 'off' and $5::smallint >= 2)
         ), ins as (
           insert into notifications (id, event_id, user_id, scope, category, priority, title, body, target, entity_id, group_key, expires_at)
           select rec.nid, ev.id, rec.uid, $4::text, $3::text, $5::smallint, $11::text, $12::text, $13::text, $7::text, $14::text, now() + make_interval(days => $15::int)
           from ev, rec
           returning id, user_id, priority
         ), ob as (
           insert into notification_outbox (id, notification_id, user_id, channel, expires_at)
           select ins.id || ':' || ch, ins.id, ins.user_id, ch, now() + make_interval(secs => $16::double precision / 1000)
           from ins cross join unnest(array['socket', 'webpush']) as ch
           where ins.priority <= 3
           returning id, notification_id, channel
         ), dl as (
           insert into notification_deliveries (outbox_id, notification_id, channel, status)
           select id, notification_id, channel, 'queued' from ob
           returning 1
         )
         select (select count(*) from ev)::int as events, (select count(*) from ins)::int as created`,
        [eventId, input.type, t.category, t.scope, priority, input.entityType ?? null, input.entityId ?? null, input.dedupeKey, ids, users, t.title, t.body, t.target, t.group?.key ?? null, t.keepDays, DELIVERY_TTL_MS[priority]],
      );
      if (r.created > 0) this.kick();
      return { created: r.created, duplicate: r.events === 0 };
    } catch (err) {
      // NÃO esconde a falha: conta, guarda (sem dados pessoais) e aparece nos diagnósticos; a reconciliação recupera depois
      this.publishFailureCount++;
      this.publishFailures.push({ at: new Date().toISOString(), type: String(input.type).slice(0, 40), error: sanitizeError(err).slice(0, 160) });
      if (this.publishFailures.length > 20) this.publishFailures.shift();
      console.warn('[notificações] não foi possível publicar', sanitizeError(err));
      this.queueRecovery(input, sanitizeError(err).slice(0, 160));
      return null;
    }
  }

  private queueRecovery(input: PublishInput, error: string) {
    const now = new Date().toISOString();
    const cur = this.recovery.get(input.dedupeKey);
    if (cur && cur.state === 'pending') {
      cur.lastAt = now;
      cur.error = error;
      return;
    }
    if (!cur && this.recovery.size >= 200) {
      // memória limitada: o mais antigo já resolvido sai primeiro
      const old = [...this.recovery.entries()].find(([, v]) => v.state !== 'pending');
      if (old) this.recovery.delete(old[0]);
      else return;
    }
    this.recovery.set(input.dedupeKey, { input, attempts: cur?.attempts ?? 0, firstAt: cur?.firstAt ?? now, lastAt: now, error, state: 'pending' });
    this.scheduleRecovery();
  }

  private scheduleRecovery() {
    if (this.stopped || this.recoveryTimer) return;
    const pending = [...this.recovery.values()].filter((v) => v.state === 'pending');
    if (!pending.length) return;
    const attempts = Math.min(...pending.map((p) => p.attempts));
    const delay = this.recoveryDelaysMs[Math.min(attempts, this.recoveryDelaysMs.length - 1)];
    this.recoveryTimer = setTimeout(() => {
      this.recoveryTimer = null;
      void this.retryFailedPublishes();
    }, delay);
    this.recoveryTimer.unref?.();
  }

  /** Tenta de novo as publicações que falharam (idempotente) e, se o banco voltou, roda a reconciliação para pegar o que mais faltar. */
  async retryFailedPublishes(): Promise<{ recovered: number; pending: number }> {
    let recovered = 0;
    const reconcilable = new Set(['support_new', 'support_user_reply', 'report_new', 'apoio_pending', 'signup_new', 'waitlist_new', 'backup_failed']);
    for (const [key, item] of this.recovery) {
      if (item.state !== 'pending' || this.stopped) continue;
      item.attempts++;
      // marca como "em nova tentativa" ANTES: se falhar de novo, publish() volta a enfileirar como pendente
      item.state = 'recovered';
      const res = await this.publish(item.input);
      const now = this.recovery.get(key)!;
      if (!res && now === item) {
        // publish() devolveu nada SEM falhar (tipo/destinatários inválidos): não adianta repetir
        now.state = 'unrecoverable';
        continue;
      }
      if (res) {
        now.state = 'recovered';
        now.lastAt = new Date().toISOString();
        recovered++;
      } else if (now.attempts >= this.recoveryDelaysMs.length) {
        now.state = reconcilable.has(String(item.input.type)) ? 'awaiting_reconcile' : 'unrecoverable';
        console.warn(`[notificações] publicação de ${String(item.input.type).slice(0, 40)} não recuperada após ${now.attempts} tentativa(s): ${now.state}`);
      }
    }
    // o banco respondeu de novo: procura fatos que ficaram sem aviso (também cobre falhas que nem chegaram a ser anotadas, ex.: queda do processo)
    if (recovered) await this.reconcile();
    const pending = [...this.recovery.values()].filter((v) => v.state === 'pending').length;
    if (pending) this.scheduleRecovery();
    return { recovered, pending };
  }

  /** Estado da recuperação para o diagnóstico da equipe (tipo, estado, tentativas e classe do erro; nunca ids de pessoas ou entidades). */
  recoveryHealth() {
    const items = [...this.recovery.values()];
    const by = (s: string) => items.filter((i) => i.state === s).length;
    return {
      pending: by('pending'),
      recovered: by('recovered'),
      awaitingReconcile: by('awaiting_reconcile'),
      unrecoverable: by('unrecoverable'),
      items: items.slice(-20).map((i) => ({ type: String(i.input.type).slice(0, 40), state: i.state, attempts: i.attempts, firstAt: i.firstAt, lastAt: i.lastAt, error: i.error })),
    };
  }

  /**
   * Reconciliação (ver reconcile.ts): publica o aviso que faltou para fatos de negócio recentes. Idempotente. Só olha depois da 1ª vez
   * que o motor foi ligado (limite de 48 h) para nunca inundar a equipe com histórico.
   */
  async reconcile(): Promise<{ checked: number; published: number }> {
    this.lastReconcile = Date.now();
    try {
      await this.db.query(`insert into app_settings (name, value) values ('notifications_enabled_at', to_jsonb(now()::text)) on conflict (name) do nothing`);
      const [r] = await this.db.query<{ since: string }>(
        `select to_char(greatest((value #>> '{}')::timestamptz, now() - interval '48 hours') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as since from app_settings where name = 'notifications_enabled_at'`,
      );
      const res = await reconcileEvents(this.db, (i) => this.publish(i), Date.parse(r.since));
      this.reconcileStats.runs++;
      this.reconcileStats.published += res.published;
      this.reconcileStats.lastAt = new Date().toISOString();
      this.reconcileStats.sourceErrors = res.errors;
      // uma fonte com erro não esconde as outras: o erro fica visível por fonte
      this.reconcileStats.lastError = Object.keys(res.errors).length ? `falha em: ${Object.keys(res.errors).join(', ')}` : null;
      // o que a reconciliação publicou deixa de estar "aguardando"
      for (const v of this.recovery.values()) if (v.state === 'awaiting_reconcile' || v.state === 'pending') {
        const [e] = await this.db.query<{ n: number }>('select 1 as n from notification_events where dedupe_key = $1', [v.input.dedupeKey]);
        if (e) v.state = 'recovered';
      }
      if (res.published) console.log(`[notificações] reconciliação publicou ${res.published} aviso(s) que faltavam`);
      return res;
    } catch (e) {
      this.reconcileStats.lastError = sanitizeError(e).slice(0, 160);
      console.warn('[notificações] reconciliação falhou', sanitizeError(e));
      return { checked: 0, published: 0 };
    }
  }

  /**
   * Falha de envio de e-mail: UMA falha isolada não vira notificação. Três ou mais em 30 minutos viram UM aviso P1 (a cada 6 h no máximo).
   */
  async noteEmailFailure(now = Date.now()) {
    this.emailFailures = this.emailFailures.filter((t) => now - t < 30 * 60_000);
    this.emailFailures.push(now);
    // a ocorrência técnica agrupa as falhas (e conta a suspeita abaixo do limiar); o aviso P1 da N1 continua sendo o único produtor
    await this.ops.noteEmailFailures([...this.emailFailures]).catch((e) => console.warn('[operações] e-mail', sanitizeError(e)));
    if (this.emailFailures.length < 3) return;
    await this.publish({ type: 'email_failing', dedupeKey: `email-failing:${Math.floor(now / (6 * 3600_000))}` });
  }

  // ---------- worker ----------

  /**
   * Orientado a EVENTOS: ocioso = nenhuma consulta ao banco. Acorda (1) ao publicar, (2) no horário da próxima retentativa (timer único) e
   * (3) numa rede de segurança lenta (30 min, junto dos outros relógios do banco; a limpeza vai junto), mais a recuperação no boot.
   */
  start() {
    if (this.timer) return;
    this.stopped = false;
    const every = this.opts.tickMs ?? config.notificationEngine.tickMs;
    this.timer = setInterval(() => void this.heartbeat(), every);
    this.timer.unref();
    // recuperação depois de reiniciar: processa o que ficou na fila (e agenda a próxima entrega pendente)
    void this.processBatch().catch(() => {});
    // ...e confere, um pouco depois do boot, se algum fato recente ficou sem aviso (o processo pode ter caído entre os dois passos)
    if (this.opts.autoKick !== false) {
      const t = setTimeout(() => void this.reconcile(), 30_000);
      t.unref();
    }
  }

  private async heartbeat() {
    try {
      await this.processBatch();
      if (Date.now() - this.lastCleanup > 3600_000) {
        this.lastCleanup = Date.now();
        await this.cleanup();
      }
      if (this.opts.autoKick !== false && Date.now() - this.lastReconcile > 3600_000) await this.reconcile();
    } catch (e) {
      console.warn('[notificações] rede de segurança', sanitizeError(e));
    }
  }

  /** Há um timer esperando a próxima entrega? (diagnóstico/testes) */
  get wakeScheduled() {
    return this.wake !== null;
  }

  /** Agenda UM timer para a entrega pendente mais próxima; sem nada pendente, não agenda nada (nenhuma consulta enquanto ocioso). */
  private async schedule() {
    if (this.stopped || this.opts.autoKick === false) return;
    const [r] = await this.db.query<{ secs: number | null }>(
      `select extract(epoch from (min(case when status = 'processing' then locked_until else next_attempt_at end) - now()))::float8 as secs
       from notification_outbox where status in ('queued', 'retry', 'processing')`,
    );
    if (this.wake) clearTimeout(this.wake);
    this.wake = null;
    if (!r || r.secs === null || this.stopped) return;
    // vencido e o último lote não andou: espera 1 s (nunca um laço apertado); senão, até a hora marcada (máx. 24 h)
    const delay = r.secs <= 0 ? (this.lastCount > 0 ? 0 : 1000) : Math.min(r.secs * 1000 + 50, 24 * 3600_000);
    this.wake = setTimeout(() => {
      this.wake = null;
      void this.processBatch().catch(() => {});
    }, delay);
    this.wake.unref();
  }

  /** Para o worker e ESPERA o lote em andamento terminar (encerramento limpo do servidor). */
  async stop() {
    this.stopped = true;
    if (this.recoveryTimer) clearTimeout(this.recoveryTimer);
    this.recoveryTimer = null;
    if (this.timer) clearInterval(this.timer);
    if (this.wake) clearTimeout(this.wake);
    this.timer = this.wake = null;
    await this.running?.catch(() => {});
  }

  /** Acorda o worker logo (sem esperar o próximo intervalo), sem bloquear quem publicou. */
  private kick() {
    if (this.stopped || this.running || this.opts.autoKick === false) return;
    setTimeout(() => void this.processBatch().catch(() => {}), 0).unref();
  }

  /**
   * Processa até `batch` itens vencidos. Seguro com vários workers ao mesmo tempo: cada linha é reservada por um UPDATE com
   * `for update skip locked`; uma linha "em processamento" cuja reserva venceu (servidor caiu no meio) volta a ser elegível.
   */
  processBatch(): Promise<number> {
    if (this.running) return this.running;
    const job = this.runBatch().then(
      (n) => {
        this.lastCount = n;
        return n;
      },
    ).finally(() => {
      this.running = null;
      void this.schedule().catch(() => {});
    });
    this.running = job;
    return job;
  }

  /** reservas perdidas (outro worker assumiu depois que a nossa venceu): quantas vezes um resultado tardio foi descartado */
  leaseLost = 0;

  private async runBatch(): Promise<number> {
    const db = this.db;
    // 1) o que já passou do prazo não é mais entregue
    const expired = await db.query<{ id: string; notification_id: string; channel: string; attempts: number }>(
      `update notification_outbox set status = 'expired', locked_until = null, lease = null
       where expires_at < now() and (status in ('queued', 'retry') or (status = 'processing' and locked_until < now()))
       returning id, notification_id, channel, attempts`,
    );
    for (const e of expired) await this.record(e.id, e.notification_id, e.channel, 'expired', e.attempts, 'prazo vencido');
    // 1b) reserva vencida de quem JÁ gastou todas as tentativas: não reinicia entrega (senão reservas perdidas contornariam o máximo)
    const spent = await db.query<{ id: string; notification_id: string; channel: string; attempts: number }>(
      `select id, notification_id, channel, attempts from notification_outbox where status = 'processing' and locked_until < now() and attempts >= $1::int`,
      [this.maxAttempts],
    );
    for (const x of spent) await this.settleExhausted(x.id, x.notification_id, x.channel, x.attempts, 0, 'tentativas esgotadas (reserva vencida)');
    // 2) reserva um lote: cada linha ganha um TOKEN de reserva (lease); só quem tem o token grava o resultado
    const lease = randomUUID();
    const claimed = await db.query<{ id: string; notification_id: string; user_id: string; channel: 'socket' | 'webpush'; attempts: number; exp: string }>(
      `update notification_outbox o set status = 'processing', attempts = o.attempts + 1, lease = $3::text, locked_until = now() + make_interval(secs => $2::double precision)
       where o.id in (
         select id from notification_outbox
         where (status in ('queued', 'retry') and next_attempt_at <= now()) or (status = 'processing' and locked_until < now() and attempts < $4::int)
         order by next_attempt_at, id limit $1::int for update skip locked
       )
       returning o.id, o.notification_id, o.user_id, o.channel, o.attempts, to_char(o.expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as exp`,
      [this.batch, this.lockSeconds, lease, this.maxAttempts],
    );
    if (!claimed.length) return 0;
    const nids = [...new Set(claimed.map((c) => c.notification_id))];
    const notes = await db.query<{
      id: string;
      user_id: string;
      username: string;
      scope: NotificationScope;
      category: NotificationCategory;
      priority: NotificationPriority;
      title: string;
      body: string;
      target: NotificationTarget;
      group_key: string | null;
      read: boolean;
      created_at: string;
      grouped: boolean;
    }>(
      `select n.id, n.user_id, u.username, n.scope, n.category, n.priority::int as priority, n.title, n.body, n.target, n.group_key, (n.read_at is not null) as read,
              to_char(n.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_at,
              (n.group_key is not null and exists (
                 select 1 from notifications o where o.user_id = n.user_id and o.group_key = n.group_key and o.id <> n.id
                   and o.created_at < n.created_at and o.created_at > n.created_at - make_interval(mins => coalesce(($2::jsonb ->> n.group_key)::int, 0))
              )) as grouped
       from notifications n join users u on u.id = n.user_id where n.id = any($1)`,
      [nids, JSON.stringify(GROUP_WINDOW_MIN)],
    );
    const byId = new Map(notes.map((n) => [n.id, n]));
    const prefs = await db.query<{ user_id: string; category: string; mode: DeliveryMode }>('select user_id, category, mode from notification_preferences where user_id = any($1)', [[...new Set(notes.map((n) => n.user_id))]]);
    const prefOf = new Map(prefs.map((p) => [`${p.user_id}:${p.category}`, p.mode]));
    for (let i = 0; i < claimed.length; i++) {
      const c = claimed[i];
      // encerrando o servidor: devolve o que ainda não começou (sem gastar a tentativa) em vez de segurar a reserva
      if (this.stopped) {
        await this.release(claimed.slice(i), lease);
        break;
      }
      // renova a reserva SÓ deste item, logo antes de processá-lo (um lote lento não vence a reserva dos últimos itens)
      const mine = await db.query<{ expires_at: string }>(
        `update notification_outbox set locked_until = now() + make_interval(secs => $3::double precision)
         where id = $1 and lease = $2 and status = 'processing' returning (expires_at < now()) as expires_at`,
        [c.id, lease, this.lockSeconds],
      );
      if (!mine.length) {
        this.leaseLost++; // outro worker já assumiu este item: não começa outra entrega
        continue;
      }
      if (mine[0].expires_at) {
        await this.finish(c, lease, { result: 'suppressed', detail: 'prazo vencido' }, 'expired');
        continue;
      }
      await this.record(c.id, c.notification_id, c.channel, 'processing', c.attempts);
      const n = byId.get(c.notification_id);
      if (!n) {
        await this.finish(c, lease, { result: 'failed', detail: 'notificação não existe mais' });
        continue;
      }
      const decision = decide({
        scope: n.scope,
        category: n.category,
        priority: n.priority,
        channel: c.channel,
        mode: prefOf.get(`${n.user_id}:${n.category}`) ?? null,
        isAdminNow: this.isAdmin(n.username),
        alreadyRead: n.read,
        // com presença por aparelho a supressão é feita POR INSTALAÇÃO no adaptador (o computador aberto não cala o celular)
        userActive: this.opts.rt?.presence ? false : (this.opts.rt?.isActive(n.user_id) ?? false),
        groupedRecently: n.grouped,
      });
      if (!decision.send) {
        await this.finish(c, lease, { result: 'suppressed', detail: decision.reason });
        continue;
      }
      const ctx: DeliveryContext = { outboxId: c.id, notificationId: n.id, userId: n.user_id, username: n.username, channel: c.channel, attempts: c.attempts, scope: n.scope, category: n.category, priority: n.priority, title: n.title, body: n.body, target: n.target, createdAt: n.created_at, expiresAt: c.exp };
      let res: AdapterResult;
      try {
        const adapter = this.opts.adapters?.[c.channel] ?? (c.channel === 'socket' ? this.socketAdapter : this.webpushAdapter);
        // o transporte não pode passar da reserva (se passar, vira falha temporária; pode ter chegado ao provedor: a duplicidade é inevitável e o cliente deduplica por id)
        const limitMs = this.opts.adapterTimeoutMs ?? Math.max(200, Math.min(this.lockSeconds * 800, 60_000));
        res = await Promise.race([adapter(ctx), new Promise<AdapterResult>((r) => setTimeout(() => r({ result: 'retry', detail: 'tempo esgotado' }), limitMs).unref())]);
      } catch (err) {
        res = { result: 'retry', detail: sanitizeError(err) };
      }
      await this.finish(c, lease, res);
    }
    return claimed.length;
  }

  /** Devolve itens reservados e NÃO processados (a tentativa não conta). */
  private async release(rows: { id: string }[], lease: string) {
    if (!rows.length) return;
    await this.db.query(
      `update notification_outbox set status = case when attempts - 1 > 0 then 'retry' else 'queued' end, attempts = greatest(attempts - 1, 0), lease = null, locked_until = null, next_attempt_at = now()
       where id = any($1) and lease = $2 and status = 'processing'`,
      [rows.map((r) => r.id), lease],
    );
  }

  private async record(outboxId: string, notificationId: string, channel: string, status: string, attempt: number, detail?: string) {
    await this.db.query('insert into notification_deliveries (outbox_id, notification_id, channel, status, attempt, detail) values ($1, $2, $3, $4, $5, $6)', [outboxId, notificationId, channel, status, attempt, detail ? sanitizeError(detail) : null]);
  }

  /** Esgotou as tentativas: com alguma inscrição já aceita fecha como PARCIAL (enviada, mas não a todas); sem nenhuma, falha definitiva. */
  private async settleExhausted(outboxId: string, notificationId: string, channel: string, attempts: number, acceptedSoFar: number, detail: string) {
    let accepted = acceptedSoFar;
    if (!accepted && channel === 'webpush') accepted = (await this.db.query<{ n: number }>("select count(*)::int as n from notification_push_attempts where outbox_id = $1 and status = 'accepted'", [outboxId]))[0].n;
    const partial = accepted > 0;
    await this.db.query(`update notification_outbox set status = $2, outcome = $3, locked_until = null, lease = null, last_error = $4 where id = $1 and status = 'processing'`, [outboxId, partial ? 'sent' : 'failed', partial ? 'partial' : 'none', sanitizeError(detail)]);
    await this.record(outboxId, notificationId, channel, partial ? 'partial' : 'failed', attempts, partial ? `parcial: aceito por ${accepted}; ${detail}` : detail);
  }

  /**
   * Registra o resultado de uma tentativa e move a fila. A atualização é CONDICIONAL ao token de reserva: se outro worker assumiu o item
   * depois que a nossa reserva venceu, o nosso resultado tardio é descartado (não sobrescreve o do novo dono nem entra no histórico).
   */
  private async finish(c: { id: string; notification_id: string; channel: string; attempts: number }, lease: string, res: AdapterResult, forceStatus?: 'expired') {
    const detail = res.detail ? sanitizeError(res.detail) : null;
    const own = (sql: string, ...p: unknown[]) => this.db.query<{ id: string }>(`${sql} where id = $1 and lease = $2 and status = 'processing' returning id`, [c.id, lease, ...p]);
    const lost = () => void this.leaseLost++;
    if (forceStatus === 'expired') {
      if (!(await own("update notification_outbox set status = 'expired', locked_until = null, lease = null")).length) return lost();
      return this.record(c.id, c.notification_id, c.channel, 'expired', c.attempts, 'prazo vencido');
    }
    const done = async (outcome: string, delivery: string) => {
      if (!(await own('update notification_outbox set status = $3, outcome = $4, locked_until = null, lease = null, last_error = null', 'sent', outcome)).length) return lost();
      return this.record(c.id, c.notification_id, c.channel, delivery, c.attempts, detail ?? undefined);
    };
    switch (res.result) {
      case 'accepted':
        return done('total', 'provider_accepted');
      case 'partial':
        return done('partial', 'partial');
      case 'emitted':
        return done('emitted', 'emitted');
      case 'no_client':
      case 'suppressed': {
        const delivery = res.result === 'no_client' ? 'no_client' : 'suppressed';
        if (!(await own("update notification_outbox set status = 'suppressed', outcome = 'none', locked_until = null, lease = null, last_error = $3", detail)).length) return lost();
        return this.record(c.id, c.notification_id, c.channel, delivery, c.attempts, detail ?? undefined);
      }
      case 'retry':
        if (c.attempts < this.maxAttempts) {
          // o provedor pediu para esperar (Retry-After): nunca antes disso; o prazo de entrega continua valendo (vencido = expirada)
          const wait = Math.min(Math.max(backoffMs(c.attempts), res.retryAfterMs ?? 0), 3_600_000);
          if (!(await own("update notification_outbox set status = 'retry', locked_until = null, lease = null, last_error = $3, next_attempt_at = now() + make_interval(secs => $4::double precision / 1000)", detail, wait)).length) return lost();
          return this.record(c.id, c.notification_id, c.channel, 'temp_failed', c.attempts, detail ?? undefined);
        }
        // esgotou: parcial se alguma inscrição já aceitou; senão falha definitiva
        if (!(await this.db.query("select id from notification_outbox where id = $1 and lease = $2 and status = 'processing'", [c.id, lease])).length) return lost();
        return this.settleExhausted(c.id, c.notification_id, c.channel, c.attempts, res.accepted ?? 0, detail ?? 'tentativas esgotadas');
      default:
        if (!(await own("update notification_outbox set status = 'failed', outcome = 'none', locked_until = null, lease = null, last_error = $3", detail)).length) return lost();
        return this.record(c.id, c.notification_id, c.channel, 'failed', c.attempts, detail ?? undefined);
    }
  }

  // ---------- adaptadores ----------

  /**
   * Socket.IO: aviso em tempo real. O que dá para afirmar: "emitido para N clientes conectados" ou "ninguém conectado". Isso NÃO é
   * confirmação de que o cliente mostrou (só o endpoint received prova isso). A persistência já existe; quem estava offline recupera pela API.
   */
  private socketAdapter = async (ctx: DeliveryContext): Promise<AdapterResult> => {
    const clients = this.opts.rt?.connectedCount?.(ctx.userId);
    if (this.testMode) testOutbox.push({ channel: 'socket', userId: ctx.userId, nid: ctx.notificationId, title: ctx.title, body: ctx.body, priority: ctx.priority, target: ctx.target });
    if (clients === 0) return { result: 'no_client', detail: 'nenhum cliente conectado (a notificação fica persistida)' };
    const [{ n }] = await this.db.query<{ n: number }>(
      `select count(*)::int as n from notifications where user_id = $1 and read_at is null and (scope = 'personal' or $2::boolean) and (expires_at is null or expires_at > now())`,
      [ctx.userId, this.isAdmin(ctx.username)],
    );
    const payload: NotificationSocketEvent = { id: ctx.notificationId, scope: ctx.scope, category: ctx.category, priority: ctx.priority, title: ctx.title, body: ctx.body, target: ctx.target, createdAt: ctx.createdAt, unread: n };
    this.opts.rt?.emitUser(ctx.userId, 'notification:new', payload);
    return { result: 'emitted', detail: clients === undefined ? 'emitido (sem contagem de clientes)' : `emitido para ${clients} cliente(s)` };
  };

  /**
   * Web Push existente (mesmas chaves VAPID, mesmas inscrições, mesma limpeza de inscrições mortas), agora POR INSCRIÇÃO:
   *  - as inscrições são lidas de novo a cada tentativa (troca de conta/cancelamento: quem não é mais da conta NÃO recebe retentativas);
   *  - quem já aceitou não é reenviado; só as pendentes (falha temporária) e as novas;
   *  - o resultado é agregado: total, parcial, retentativa ou falha.
   * NÃO usa a supressão por "pessoa ativa em qualquer aparelho" do sendPush: a decisão é de decide(). Só título/descrição genéricos e o id.
   */
  /**
   * Entrega "push" a TODAS as instalações ativas da conta, uma a uma, pelo adaptador do canal de cada uma (N4.1). Mantém os controles
   * por instalação da N1.1 (estado por instalação, sem reenviar o que foi aceito, retentativa só das temporárias, instalação que saiu da
   * conta não recebe). Presença POR APARELHO: P3/P4 não são enviados ao aparelho que está com o app em primeiro plano (ele já mostra);
   * P0–P2 NUNCA são suprimidos por presença (e levam a mesma tag `n:<id>`, que o aparelho usa para não mostrar duas vezes).
   */
  private webpushAdapter = async (ctx: DeliveryContext): Promise<AdapterResult> => {
    type St = 'accepted' | 'temporary' | 'permanent' | 'skipped';
    const devices = await loadDevices(this.db, [ctx.userId]);
    const prior = await this.db.query<{ subscription_id: string; status: St }>('select subscription_id, status from notification_push_attempts where outbox_id = $1', [ctx.outboxId]);
    if (!devices.length && !prior.some((p) => p.status === 'accepted')) return { result: 'suppressed', detail: 'no_device' };
    const done = new Map(prior.map((p) => [p.subscription_id, p.status]));
    const todo = devices.filter((d) => !done.has(d.id) || done.get(d.id) === 'temporary');
    const payload: DeviceMessage = { title: ctx.title, body: ctx.body, tag: `n:${ctx.notificationId}`, kind: 'engine', nid: ctx.notificationId, priority: ctx.priority, expiresAt: ctx.expiresAt };
    const mark = async (id: string, status: St, detail?: string) => {
      await this.db.query(
        `insert into notification_push_attempts (outbox_id, subscription_id, status, attempts, last_error) values ($1, $2, $3, 1, $4)
         on conflict (outbox_id, subscription_id) do update set status = case when notification_push_attempts.status = 'accepted' then 'accepted' else excluded.status end,
           attempts = notification_push_attempts.attempts + 1, last_error = excluded.last_error, updated_at = now()`,
        [ctx.outboxId, id, status, status === 'accepted' ? null : (detail ?? (status === 'temporary' ? 'falha temporária' : 'inscrição encerrada ou recusada'))],
      );
      await this.db.query('update push_subscriptions set last_attempt_at = now(), last_result = $2, last_detail = $3 where id = $1', [id, status, status === 'accepted' ? null : (detail ?? null)]);
    };
    const presence = this.opts.rt?.presence;
    const foreground = (d: { install_id: string | null }) => ctx.priority >= 3 && !!d.install_id && !!presence?.isDeviceForeground(ctx.userId, d.install_id);
    const send = todo.filter((d) => !foreground(d));
    for (const d of todo.filter(foreground)) await mark(d.id, 'skipped', 'foreground');
    let retryAfterMs = 0;
    if (send.length) {
      // caixa de TESTE: nada sai de verdade, EXCETO o FCM real quando o dono o configurou explicitamente (teste real autorizado no laboratório)
      const realFcm = this.testMode && this.adapters.available('fcm');
      const simulatedHere = this.testMode ? send.filter((d) => !(realFcm && d.channel === 'fcm')) : [];
      const real = this.testMode ? send.filter((d) => realFcm && d.channel === 'fcm') : send;
      if (simulatedHere.length) {
        testOutbox.push({ channel: 'webpush', userId: ctx.userId, nid: ctx.notificationId, title: payload.title, body: payload.body, priority: ctx.priority, target: ctx.target, subscriptions: simulatedHere.length });
        for (const d of simulatedHere) await mark(d.id, 'accepted');
      }
      for (const channel of ['webpush', 'fcm', 'electron'] as const) {
        const group = real.filter((d) => d.channel === channel);
        if (!group.length) continue;
        const out = await this.adapters.get(channel).send(this.db, group, payload);
        const byId = new Map(out.map((r) => [r.id, r]));
        for (const d of group) {
          const r = byId.get(d.id) ?? { result: 'permanent' as const, detail: 'sem resultado do adaptador' };
          await mark(d.id, r.result, r.detail);
          if (r.result === 'temporary' && r.retryAfterMs) retryAfterMs = Math.max(retryAfterMs, r.retryAfterMs);
          // credencial encerrada (provedor disse que não existe mais): a instalação passa a "expirada" (o aparelho reinscreve ao abrir)
          if (r.result === 'permanent' && r.detail === 'gone') await this.db.query("update push_subscriptions set state = 'expired', expired_at = now() where id = $1", [d.id]);
        }
      }
    }
    // agrega: aceitas (inclusive as de tentativas anteriores), pendentes que AINDA são da conta, encerradas, e as não tentadas (primeiro plano / canal sem adaptador)
    const now = await this.db.query<{ subscription_id: string; status: St; last_error: string | null }>('select subscription_id, status, last_error from notification_push_attempts where outbox_id = $1', [ctx.outboxId]);
    const owned = new Set(devices.map((s) => s.id));
    let acc = 0;
    let tmp = 0;
    let perm = 0;
    let moved = 0;
    let skipped = 0;
    for (const r of now) {
      if (r.status === 'accepted') acc++;
      else if (r.status === 'skipped') skipped++;
      else if (r.status === 'permanent') perm++;
      else if (owned.has(r.subscription_id)) tmp++;
      else moved++; // falhou temporariamente e depois saiu da conta (troca de conta/revogação): não recebe retentativa
    }
    const total = acc + tmp + perm;
    const extra = `${moved ? `; ${moved} saiu(íram) da conta` : ''}${skipped ? `; ${skipped} não tentada(s)` : ''}`;
    if (tmp > 0) return { result: 'retry', accepted: acc, detail: `parcial: aceito por ${acc} de ${total}; ${tmp} com falha temporária${extra}`, ...(retryAfterMs ? { retryAfterMs } : {}) };
    if (acc === 0) {
      if (perm > 0) return { result: 'failed', detail: `todas as ${perm} inscrição(ões) encerradas ou recusadas${extra}` };
      const why = now.find((r) => r.status === 'skipped')?.last_error;
      return { result: 'suppressed', detail: skipped ? (why === 'foreground' ? 'user_active_on_device' : `não tentada: ${why ?? 'canal sem adaptador'}`) : 'no_device' };
    }
    if (perm > 0) return { result: 'partial', detail: `parcial: aceito por ${acc} de ${total}; ${perm} encerrada(s)${extra}` };
    return { result: 'accepted', detail: `aceito por ${acc} de ${total} inscrição(ões)${extra}` };
  };


  // ---------- limpeza ----------

  /** Remove dados antigos em lotes pequenos (nunca trava o banco). Devolve quantas linhas saíram. */
  async cleanup(): Promise<number> {
    const q = this.db.query.bind(this.db);
    let removed = 0;
    const del = async (sql: string) => (removed += (await q<{ n: number }>(sql)).length);
    await del(`delete from notifications where id in (select id from notifications where expires_at < now() limit 500) returning 1 as n`);
    await del(`delete from notifications where id in (select id from notifications where read_at < now() - interval '90 days' limit 500) returning 1 as n`);
    await del(`delete from notification_outbox where id in (select id from notification_outbox where status not in ('queued', 'retry', 'processing') and created_at < now() - interval '14 days' limit 500) returning 1 as n`);
    await del(`delete from notification_deliveries where id in (select id from notification_deliveries where at < now() - interval '14 days' limit 2000) returning 1 as n`);
    await del(`delete from notification_events where id in (select e.id from notification_events e where e.created_at < now() - interval '180 days' and not exists (select 1 from notifications n where n.event_id = e.id) limit 500) returning 1 as n`);
    removed += await this.ops.cleanup().catch(() => 0);
    // instalações expiradas há mais de 30 dias saem (o aparelho se reinscreve ao abrir o app, se ainda existir)
    removed += (await this.db.query("delete from push_subscriptions where state = 'expired' and expired_at < now() - interval '30 days' returning 1")).length;
    return removed;
  }
}

// ----------------------------------------------------------------------------------------------
// Instância única do servidor (os produtores só chamam notify())
// ----------------------------------------------------------------------------------------------

export function startNotificationEngine(db: Db, rt: RealtimeLike): NotificationEngine | null {
  if (!config.notificationEngine.enabled) {
    setEngine(null);
    return null;
  }
  const engine = new NotificationEngine(db, { rt, simulateFcm: config.fcm.simulated ? 'lab' : false });
  setEngine(engine);
  engine.start();
  console.log(`[notificações] motor ligado${config.notificationEngine.testOutbox ? ' (caixa de TESTE: nada é enviado de verdade)' : ''}`);
  const fcm = engine.fcmHealth();
  // só o estado, nunca o projeto, o caminho da credencial ou tokens
  console.log(`[fcm] ${fcm.available ? 'LIGADO (envio real pelo Firebase)' : fcm.simulated ? 'SIMULADO (laboratório: nada sai para o Google)' : 'desligado'}`);
  return engine;
}
