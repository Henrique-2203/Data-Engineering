import { randomUUID } from 'node:crypto';
import type { Db } from '../db.ts';
import {
  OCCURRENCE_KINDS,
  type Detector,
  type DetectorState,
  type Occurrence,
  type OccurrenceAction,
  type OccurrenceDetail,
  type OccurrenceEvent,
  type OccurrenceKind,
  type OccurrenceState,
  type OpsOverview,
} from '../../../shared/ops.ts';

/**
 * Central de operações (N3). Regras (docs/NOTIFICATION-ENGINE.md §15):
 *  - OCORRÊNCIA = problema ativo; NOTIFICAÇÃO = aviso histórico. Ler uma notificação não reconhece nem resolve uma ocorrência.
 *  - Chamados, denúncias e apoios: a RESOLUÇÃO é da entidade real (não existe um segundo "resolvido"): quando a entidade deixa de estar
 *    aberta, a ocorrência vira "resolvida (entidade)". Aqui só ficam acompanhamento (reconhecer, assumir) e histórico.
 *  - Incidentes técnicos (e-mail, backup, limites do plano) agrupam as falhas por serviço e tipo (chave determinística) numa ocorrência;
 *    cada evidência (id de backup, hora da falha, dia do limite) conta UMA vez (idempotente).
 *  - Recorrência: depois de resolvida, uma nova falha em até 24 h REABRE a mesma ocorrência; depois disso abre OUTRA. Chamado/denúncia/apoio
 *    que voltam a ficar abertos reabrem a ocorrência da própria entidade.
 *  - P0 só com evidência objetiva (ver `detectBackup` e `detectCapacity`); denúncia e chamado nunca são P0; erro isolado nunca é crítico.
 *  - Uma fonte indisponível NUNCA conta como "tudo bem" nem "recuperou": ela aparece como indisponível na cobertura e não resolve nada.
 *  - Sem timers: tudo acontece sob demanda (quando a equipe abre a central) e por evento (falha de e-mail).
 */
export interface OpsSources {
  /** uso de cada limite do plano (fração de 0 a 1+); null = indisponível neste ambiente */
  capacity?: () => Promise<{ key: string; pct: number }[] | null>;
  email?: () => { configured: boolean; lastOkAt: string | null; lastError: { at: string } | null } | null;
  /** falhas recentes de e-mail ainda abaixo do limiar (suspeita) */
  emailSuspected?: () => number;
  backupConfigured?: () => boolean;
  /** aviso P0 (uma vez por geração da ocorrência: o dedupeKey leva o contador de reaberturas) */
  publishCritical?: (occurrenceId: string, generation: number) => Promise<void>;
}

export class OpsError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

class Unavailable extends Error {}

const HOUR = 3600_000;
export const REOPEN_WINDOW_MS = 24 * HOUR;
const SAFE = (e: unknown) => String((e as Error)?.message ?? e).replace(/https?:\/\/\S+/g, '[url]').replace(/[A-Za-z0-9_-]{24,}/g, '[id]').slice(0, 160);
const iso = (col: string) => `to_char((${col}) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const ms = (col: string) => `(extract(epoch from ${col}) * 1000)::float8`;

const COLS = `o.id, o.kind, o.service, o.category, o.priority::int as priority, o.state, o.confidence, o.entity_id as "entityId",
  ${iso('o.first_at')} as "firstAt", ${iso('o.last_at')} as "lastAt", o.count, o.reopen_count as "reopenCount",
  ${iso('o.ack_at')} as "ackAt", ua.username as "ackBy", ug.username as assignee, ${iso('o.investigating_at')} as "investigatingAt",
  ${iso('o.resolved_at')} as "resolvedAt", ur.username as "resolvedBy", o.resolved_source as "resolvedSource", o.resolution_reason as "resolutionReason"`;
const JOINS = `from ops_occurrences o left join users ua on ua.id = o.ack_by left join users ug on ug.id = o.assignee left join users ur on ur.id = o.resolved_by`;

interface OpenSpec {
  key: string;
  kind: OccurrenceKind;
  priority: 0 | 1 | 2 | 3 | 4;
  entityId?: string | null;
  /** quando o problema começou (entidades: criação do chamado/denúncia) */
  firstAtMs?: number;
  /** ocorrências relacionadas já conhecidas ao abrir (1 para entidades) */
  count?: number;
  /** null = reabre a de sempre (entidades); número = só reabre se foi resolvida há menos que isso */
  reopenWindowMs: number | null;
  confidence?: 'detected' | 'suspected';
}

export class OpsService {
  sources: OpsSources = {};
  /** intervalo mínimo entre conferências sob demanda (os testes zeram) */
  minRefreshMs = 15_000;
  /** avisa os aparelhos da equipe (Socket.IO) que algo mudou: sem polling */
  onChange: (() => void) | null = null;
  private running: Promise<Detector[]> | null = null;
  private lastRun = 0;
  private lastCoverage: Detector[] = [];

  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
  ) {}

  private q<T = Record<string, unknown>>(sql: string, p: unknown[] = []) {
    return this.db.query<T>(sql, p);
  }

  // ---------- escrita básica (idempotente) ----------

  private async event(occurrenceId: string, action: OccurrenceAction, actor: string | null, from: OccurrenceState | null, to: OccurrenceState | null, reason: string | null, evidence: string | null = null, atMs?: number) {
    const r = await this.q<{ id: string }>(
      `insert into ops_occurrence_events (occurrence_id, at, actor, action, from_state, to_state, reason, evidence)
       values ($1, coalesce(to_timestamp($2::float8 / 1000.0), now()), $3, $4, $5, $6, $7, $8)
       on conflict (occurrence_id, evidence) where evidence is not null do nothing returning id`,
      [occurrenceId, atMs ?? null, actor, action, from, to, reason, evidence],
    );
    return r.length > 0;
  }

  private async critical(id: string) {
    try {
      const [o] = await this.q<{ g: number }>('select reopen_count as g from ops_occurrences where id = $1', [id]);
      await this.sources.publishCritical?.(id, o?.g ?? 0);
    } catch (e) {
      console.warn('[operações] não foi possível avisar o P0', SAFE(e));
    }
  }

  /**
   * Abre (ou reabre, ou só devolve) a ocorrência ATIVA da chave. Concorrência: o índice único parcial garante uma ativa por chave;
   * quem perde a corrida relê a vencedora.
   */
  async open(spec: OpenSpec): Promise<{ id: string; created: boolean; reopened: boolean }> {
    const info = OCCURRENCE_KINDS[spec.kind];
    for (let attempt = 0; attempt < 4; attempt++) {
      const [act] = await this.q<{ id: string; priority: number }>(`select id, priority::int as priority from ops_occurrences where key = $1 and state <> 'resolved'`, [spec.key]);
      if (act) {
        if (spec.priority < act.priority) {
          const up = await this.q('update ops_occurrences set priority = $2, updated_at = now() where id = $1 and priority > $2 returning id', [act.id, spec.priority]);
          if (up.length) {
            await this.event(act.id, 'escalated', null, null, null, `prioridade P${act.priority} → P${spec.priority}`);
            if (spec.priority === 0) await this.critical(act.id);
          }
        }
        return { id: act.id, created: false, reopened: false };
      }
      const [last] = await this.q<{ id: string; at: number | null }>(`select id, ${ms('resolved_at')} as at from ops_occurrences where key = $1 and state = 'resolved' order by resolved_at desc nulls last limit 1`, [spec.key]);
      if (last && (spec.reopenWindowMs === null || (last.at !== null && this.now() - last.at < spec.reopenWindowMs))) {
        const re = await this.q<{ id: string }>(
          `update ops_occurrences set state = 'pending', resolved_at = null, resolved_by = null, resolved_source = null, resolution_reason = null,
             ack_at = null, ack_by = null, assignee = null, investigating_at = null, reopen_count = reopen_count + 1, priority = $2, last_at = now(), updated_at = now()
           where id = $1 and state = 'resolved' returning id`,
          [last.id, spec.priority],
        );
        if (re.length) {
          await this.event(last.id, 'reopened', null, 'resolved', 'pending', 'o problema voltou');
          if (spec.priority === 0) await this.critical(last.id);
          return { id: last.id, created: false, reopened: true };
        }
        continue; // outro processo reabriu primeiro
      }
      const id = randomUUID();
      const ins = await this.q<{ id: string }>(
        `insert into ops_occurrences (id, key, kind, service, category, priority, entity_id, confidence, count, first_at, last_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, coalesce(to_timestamp($10::float8 / 1000.0), now()), coalesce(to_timestamp($10::float8 / 1000.0), now()))
         on conflict (key) where state <> 'resolved' do nothing returning id`,
        [id, spec.key, spec.kind, info.service, info.category, spec.priority, spec.entityId ?? null, spec.confidence ?? 'detected', spec.count ?? 0, spec.firstAtMs ?? null],
      );
      if (ins.length) {
        await this.event(id, 'opened', null, null, 'pending', null);
        if (spec.priority === 0) await this.critical(id);
        return { id, created: true, reopened: false };
      }
    }
    throw new Error('não foi possível abrir a ocorrência (concorrência)');
  }

  /** Conta UMA falha (evidência única por ocorrência): repetir a mesma evidência não soma de novo. */
  async addEvidence(id: string, evidence: string, atMs: number) {
    if (!(await this.event(id, 'failure', null, null, null, null, evidence, atMs))) return false;
    await this.q(`update ops_occurrences set count = count + 1, last_at = greatest(last_at, to_timestamp($2::float8 / 1000.0)), updated_at = now() where id = $1`, [id, atMs]);
    return true;
  }

  /** Resolve por entidade (já não está aberta) ou por recuperação comprovada; nunca por "ler". */
  private async resolveWhere(kind: OccurrenceKind[], cond: string, source: 'entity' | 'recovery', reason: string, params: unknown[] = []) {
    const rows = await this.q<{ id: string }>(
      `with r as (
         update ops_occurrences o set state = 'resolved', resolved_at = now(), resolved_source = $1, resolution_reason = $2, updated_at = now()
         where o.kind = any($3) and o.state <> 'resolved' and ${cond} returning o.id
       ), ev as (
         insert into ops_occurrence_events (occurrence_id, action, from_state, to_state, reason)
         select id, $4, null, 'resolved', $2 from r returning 1
       )
       select id from r`,
      [source, reason, kind, source === 'recovery' ? 'recovered' : 'resolved', ...params],
    );
    if (rows.length) this.onChange?.();
    return rows.length;
  }

  // ---------- detectores ----------

  private async detectReports(): Promise<DetectorState> {
    const open = await this.q<{ id: string; reason: string; at: number }>(`select id, reason, ${ms('created_at')} as at from reports where status = 'open' order by created_at limit 500`);
    for (const r of open) await this.open({ key: `report:${r.id}`, kind: 'report', priority: r.reason === 'minors' || r.reason === 'selfharm' ? 1 : 2, entityId: r.id, firstAtMs: r.at, count: 1, reopenWindowMs: null });
    await this.resolveWhere(['report'], `not exists (select 1 from reports r where r.id = o.entity_id and r.status = 'open')`, 'entity', 'A denúncia foi resolvida ou descartada na fila.');
    return open.length ? 'detected' : 'ok';
  }

  private async detectSupport(): Promise<DetectorState> {
    const open = await this.q<{ id: string; at: number }>(`select id, ${ms('created_at')} as at from support_tickets where status = 'open' order by created_at limit 500`);
    for (const t of open) await this.open({ key: `support:${t.id}`, kind: 'support', priority: 2, entityId: t.id, firstAtMs: t.at, count: 1, reopenWindowMs: null });
    // "respondido" NÃO é "resolvido": o chamado sai da fila da EQUIPE (aguarda a pessoa), mas continua consultável no Suporte; o encerramento
    // efetivo (a pessoa confirmou, ou a equipe encerrou) é distinguível pelo motivo registrado. Nova mensagem da pessoa = a ocorrência reabre.
    await this.resolveWhere(['support'], `exists (select 1 from support_tickets t where t.id = o.entity_id and t.status = 'closed')`, 'entity', 'Chamado encerrado (resolução efetiva).');
    await this.resolveWhere(['support'], `exists (select 1 from support_tickets t where t.id = o.entity_id and t.status = 'answered')`, 'entity', 'A equipe respondeu: aguardando a pessoa (ainda não está encerrado).');
    await this.resolveWhere(['support'], `not exists (select 1 from support_tickets t where t.id = o.entity_id and t.status = 'open')`, 'entity', 'O chamado deixou de estar aberto.');
    return open.length ? 'detected' : 'ok';
  }

  private async detectApoio(): Promise<DetectorState> {
    const pend = await this.q<{ uid: string; k: string; at: number }>(
      `select user_id as uid, (extract(epoch from claimed_at) * 1000000)::bigint::text as k, ${ms('claimed_at')} as at from supporters where status = 'pending' and claimed_at is not null order by claimed_at limit 500`,
    );
    for (const s of pend) await this.open({ key: `apoio:${s.uid}:${s.k}`, kind: 'apoio', priority: 2, entityId: s.uid, firstAtMs: s.at, count: 1, reopenWindowMs: null });
    await this.resolveWhere(
      ['apoio'],
      `not exists (select 1 from supporters s where s.user_id = o.entity_id and s.status = 'pending' and o.key = 'apoio:' || s.user_id || ':' || (extract(epoch from s.claimed_at) * 1000000)::bigint)`,
      'entity',
      'O apoio foi confirmado ou descartado no painel de apoios.',
    );
    return pend.length ? 'detected' : 'ok';
  }

  /**
   * Backup. P1 = o backup mais recente falhou. P0 (objetivo e conservador) = nenhum backup bem-sucedido nas últimas 48 h E pelo menos
   * 2 falhas nesse período (um erro isolado nunca é crítico). Recuperação comprovada = um backup concluído e conferido depois.
   */
  private async detectBackup(): Promise<DetectorState> {
    if (!this.sources.backupConfigured?.()) throw new Unavailable('Backups desligados neste ambiente (chave de backup não configurada).');
    const rows = await this.q<{ id: string; ok: boolean | null; at: number }>(`select id, ok, ${ms('started_at')} as at from backups where finished_at is not null order by started_at desc limit 30`);
    if (!rows.length) return 'ok';
    const latest = rows[0];
    if (latest.ok === false) {
      const t = this.now();
      const lastOk = rows.find((r) => r.ok === true);
      const failed48 = rows.filter((r) => r.ok === false && t - r.at <= 48 * HOUR).length;
      const stale = !lastOk || t - lastOk.at > 48 * HOUR;
      const { id } = await this.open({ key: 'backup:failed', kind: 'backup', priority: stale && failed48 >= 2 ? 0 : 1, reopenWindowMs: REOPEN_WINDOW_MS });
      for (const r of rows) if (r.ok === false && t - r.at <= 7 * 24 * HOUR) await this.addEvidence(id, `backup:${r.id}`, r.at);
      return 'detected';
    }
    await this.resolveWhere(['backup'], `o.key = 'backup:failed'`, 'recovery', `Backup ${latest.id} concluído e conferido.`);
    return 'ok';
  }

  /** E-mail: abre quando o motor registra o limiar (3 falhas em 30 min); recupera com envio bem-sucedido DEPOIS da última falha. */
  private async detectEmail(): Promise<DetectorState> {
    const e = this.sources.email?.() ?? null;
    if (!e || !e.configured) throw new Unavailable('E-mail não configurado neste ambiente.');
    const [act] = await this.q<{ last: number }>(`select ${ms('last_at')} as last from ops_occurrences where key = 'email:failing' and state <> 'resolved'`);
    if (act) {
      const okAt = e.lastOkAt ? Date.parse(e.lastOkAt) : 0;
      if (okAt > act.last && !e.lastError) {
        await this.resolveWhere(['email'], `o.key = 'email:failing'`, 'recovery', 'Um envio de e-mail foi bem-sucedido depois da última falha.');
        return 'ok';
      }
      return 'detected';
    }
    return (this.sources.emailSuspected?.() ?? 0) > 0 ? 'suspected' : 'ok';
  }

  /** Chamado pelo motor a cada falha definitiva de e-mail (junto do aviso P1 da N1: não duplica o produtor). */
  async noteEmailFailures(times: number[]) {
    if (times.length >= 3) {
      const { id } = await this.open({ key: 'email:failing', kind: 'email', priority: 1, reopenWindowMs: REOPEN_WINDOW_MS });
      for (const t of times) await this.addEvidence(id, `email:${t}`, t);
      this.onChange?.();
    } else if (times.length) {
      const [act] = await this.q<{ id: string }>(`select id from ops_occurrences where key = 'email:failing' and state <> 'resolved'`);
      if (act) {
        await this.addEvidence(act.id, `email:${times[times.length - 1]}`, times[times.length - 1]);
        this.onChange?.();
      }
    }
  }

  /** Limites do plano. Banco de dados: P2 a partir de 80%, P1 a 90% e P0 a 95% (com o banco cheio, nada novo é gravado). */
  private async detectCapacity(): Promise<DetectorState> {
    const list = await this.sources.capacity?.();
    if (!list) throw new Unavailable('Leitura de capacidade indisponível neste ambiente (banco embutido ou sem acesso).');
    const day = new Date(this.now()).toISOString().slice(0, 10);
    let detected = false;
    for (const l of list) {
      if (l.pct < 0.8) continue;
      detected = true;
      const db = l.key === 'database';
      const priority = db ? (l.pct >= 0.95 ? 0 : l.pct >= 0.9 ? 1 : 2) : l.key === 'files' && l.pct >= 0.95 ? 1 : 2;
      const { id } = await this.open({ key: `capacity:${l.key}`, kind: db ? 'storage' : 'capacity', priority, reopenWindowMs: REOPEN_WINDOW_MS });
      await this.addEvidence(id, `cap:${l.key}:${day}`, this.now());
    }
    // recuperação comprovada: o limite está medido e abaixo de 75% (histerese de 5 pontos contra oscilação)
    const active = await this.q<{ key: string }>(`select key from ops_occurrences where kind in ('capacity', 'storage') and state <> 'resolved'`);
    for (const a of active) {
      const l = list.find((x) => `capacity:${x.key}` === a.key);
      if (l && l.pct < 0.75) await this.resolveWhere(['capacity', 'storage'], `o.key = $5`, 'recovery', `O limite voltou para ${Math.round(l.pct * 100)}% do plano.`, [a.key]);
    }
    return detected ? 'detected' : 'ok';
  }

  /**
   * Confere as fontes (sob demanda, no máximo a cada 15 s, uma execução por vez) e devolve a COBERTURA. Fonte que falha vira
   * "indisponível" e NÃO resolve nem recupera nada.
   */
  async refresh(force = false): Promise<Detector[]> {
    if (this.running) return this.running;
    if (!force && this.now() - this.lastRun < this.minRefreshMs && this.lastCoverage.length) return this.lastCoverage;
    this.running = (async () => {
      const run = async (id: string, label: string, critical: boolean, fn: () => Promise<DetectorState>, detail?: (s: DetectorState) => string | null): Promise<Detector> => {
        try {
          const state = await fn();
          return { id, label, state, detail: detail?.(state) ?? null, critical };
        } catch (e) {
          return { id, label, state: 'unavailable', detail: e instanceof Unavailable ? e.message : `Falha ao consultar: ${SAFE(e)}`, critical };
        }
      };
      const cov = [
        await run('reports', 'Denúncias', false, () => this.detectReports()),
        await run('support', 'Suporte', false, () => this.detectSupport()),
        await run('apoio', 'Apoios', false, () => this.detectApoio()),
        await run('backup', 'Backups', true, () => this.detectBackup()),
        await run('email', 'E-mail', false, () => this.detectEmail(), (s) => (s === 'suspected' ? `${this.sources.emailSuspected?.() ?? 0} falha(s) recente(s), abaixo do limite de 3 em 30 minutos: ainda não é uma ocorrência.` : null)),
        await run('capacity', 'Limites do plano e banco de dados', true, () => this.detectCapacity()),
        {
          id: 'stream_health',
          label: 'Saúde das transmissões',
          state: 'unavailable' as const,
          detail: 'As métricas de saúde são somadas por dia, sem janela curta nem contagem de sessões distintas: não dão evidência confiável para alertar (nenhum alerta de FPS por uma única amostra ou sessão).',
          critical: true,
        },
        { id: 'security', label: 'Incidentes de segurança', state: 'unavailable' as const, detail: 'Ainda não existe uma fonte confiável de eventos de segurança para monitorar.', critical: true },
        { id: 'server', label: 'Servidor fora do ar', state: 'unavailable' as const, detail: 'A queda total do próprio servidor exige monitoramento externo (fora do escopo).', critical: true },
      ];
      this.lastCoverage = cov;
      this.lastRun = this.now();
      return cov;
    })().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  // ---------- leitura ----------

  async overview(state: 'open' | 'resolved' = 'open', fresh = false): Promise<OpsOverview> {
    const coverage = await this.refresh(fresh);
    const items = await this.q<Occurrence>(
      state === 'open'
        ? `select ${COLS} ${JOINS} where o.state <> 'resolved' order by o.priority, case o.state when 'pending' then 0 when 'acknowledged' then 1 else 2 end, o.last_at desc limit 200`
        : `select ${COLS} ${JOINS} where o.state = 'resolved' and o.resolved_at > now() - interval '30 days' order by o.resolved_at desc limit 50`,
    );
    const [{ total }] = await this.q<{ total: number }>(state === 'open' ? `select count(*)::int as total from ops_occurrences where state <> 'resolved'` : `select count(*)::int as total from ops_occurrences where state = 'resolved' and resolved_at > now() - interval '30 days'`);
    const rows = await this.q<{ priority: number; state: string; n: number }>(`select priority::int as priority, state, count(*)::int as n from ops_occurrences where state <> 'resolved' group by priority, state`);
    const open: OpsOverview['counts']['open'] = [0, 0, 0, 0, 0];
    const by = { pending: 0, acknowledged: 0, investigating: 0 };
    for (const r of rows) {
      open[r.priority] += r.n;
      by[r.state as keyof typeof by] += r.n;
    }
    return { items, total, limited: total > items.length, counts: { open, ...by }, coverage, criticalCoverageComplete: coverage.filter((d) => d.critical).every((d) => d.state !== 'unavailable'), generatedAt: new Date(this.now()).toISOString() };
  }

  async get(id: string): Promise<OccurrenceDetail | null> {
    const [o] = await this.q<Occurrence>(`select ${COLS} ${JOINS} where o.id = $1`, [id]);
    if (!o) return null;
    const history = await this.q<OccurrenceEvent>(
      `select ${iso('e.at')} as at, e.action, u.username as actor, e.from_state as "fromState", e.to_state as "toState", e.reason
       from ops_occurrence_events e left join users u on u.id = e.actor where e.occurrence_id = $1 and e.action <> 'failure' order by e.at desc, e.id desc limit 50`,
      [id],
    );
    return { ...o, history };
  }

  // ---------- ações (a permissão é checada nas rotas; aqui as regras de estado) ----------

  async act(id: string, actorId: string, action: 'acknowledge' | 'investigate' | 'release' | 'resolve', reason?: string): Promise<OccurrenceDetail> {
    const [cur] = await this.q<{ state: OccurrenceState; kind: OccurrenceKind; assignee: string | null }>('select state, kind, assignee from ops_occurrences where id = $1', [id]);
    if (!cur) throw new OpsError(404, 'Ocorrência não encontrada.');
    const done = async () => (await this.get(id))!;
    if (cur.state === 'resolved') throw new OpsError(409, 'Esta ocorrência já está resolvida.');
    if (action === 'acknowledge') {
      if (cur.state !== 'pending') return done(); // idempotente: já reconhecida
      const r = await this.q('update ops_occurrences set state = \'acknowledged\', ack_at = now(), ack_by = $2, updated_at = now() where id = $1 and state = \'pending\' returning id', [id, actorId]);
      if (r.length) await this.event(id, 'acknowledged', actorId, 'pending', 'acknowledged', reason ?? null);
    } else if (action === 'investigate') {
      if (cur.state === 'investigating' && cur.assignee === actorId) return done();
      const r = await this.q(
        `update ops_occurrences set state = 'investigating', assignee = $2, investigating_at = now(), ack_at = coalesce(ack_at, now()), ack_by = coalesce(ack_by, $2), updated_at = now()
         where id = $1 and state <> 'resolved' and (state <> 'investigating' or assignee is distinct from $2) returning id`,
        [id, actorId],
      );
      if (r.length) await this.event(id, 'investigating', actorId, cur.state, 'investigating', reason ?? null);
    } else if (action === 'release') {
      if (cur.state !== 'investigating') return done();
      if (cur.assignee !== actorId) throw new OpsError(409, 'Só quem assumiu a investigação pode devolvê-la (outra pessoa pode assumir).');
      const r = await this.q(`update ops_occurrences set state = 'acknowledged', assignee = null, investigating_at = null, updated_at = now() where id = $1 and state = 'investigating' and assignee = $2 returning id`, [id, actorId]);
      if (r.length) await this.event(id, 'released', actorId, 'investigating', 'acknowledged', reason ?? null);
    } else {
      if (OCCURRENCE_KINDS[cur.kind].source === 'entity') throw new OpsError(409, 'Esta ocorrência é resolvida pelo fluxo real (denúncia, chamado ou apoio): ela se resolve sozinha quando a entidade deixa de estar aberta.');
      const why = (reason ?? '').trim();
      if (why.length < 3) throw new OpsError(400, 'Diga o motivo da resolução (mín. 3 caracteres).');
      const r = await this.q(`update ops_occurrences set state = 'resolved', resolved_at = now(), resolved_by = $2, resolved_source = 'manual', resolution_reason = $3, updated_at = now() where id = $1 and state <> 'resolved' returning id`, [id, actorId, why.slice(0, 200)]);
      if (r.length) await this.event(id, 'resolved', actorId, cur.state, 'resolved', why.slice(0, 200));
    }
    this.onChange?.();
    return done();
  }

  /** Limpeza em lote pequeno: ocorrências resolvidas há mais de 90 dias (o histórico sai junto). */
  async cleanup(): Promise<number> {
    const r = await this.q(`delete from ops_occurrences where id in (select id from ops_occurrences where state = 'resolved' and resolved_at < now() - interval '90 days' limit 500) returning 1`);
    return r.length;
  }
}
