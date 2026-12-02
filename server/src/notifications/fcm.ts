import { existsSync } from 'node:fs';
import type { Db } from '../db.ts';
import { config } from '../config.ts';
import type { DeviceAdapter, DeviceDelivery, DeviceMessage, DeviceRow } from './adapters.ts';

/**
 * Adaptador REAL do Firebase Cloud Messaging, API HTTP v1 (N4.2). Entrega instalação por instalação e devolve o resultado de CADA uma
 * (contrato da N4.1), sem afirmar sucesso que o provedor não deu.
 *
 * - Mensagem só de DADOS (sem bloco `notification`): o app monta a notificação com canal, associação e deep link próprios, e pode
 *   descartar avisos de uma conta/associação antiga. O texto é o genérico do catálogo; nada de assunto, nomes, valores ou tokens.
 * - Autenticação SUBSTITUÍVEL (`FcmAuth`): em produção, Application Default Credentials pela biblioteca oficial do Google; nos testes, um
 *   token OAuth fictício. O transporte HTTP também é substituível (servidor local nos testes).
 * - Classificação dos erros (o que o provedor realmente disse):
 *     aceito · token encerrado (UNREGISTERED/404 ⇒ "gone": a instalação expira) · token inválido (INVALID_ARGUMENT apontando o campo
 *     `message.token`; só expira depois de 3 seguidas) · payload inválido (INVALID_ARGUMENT sem apontar o token: NÃO mexe na inscrição) ·
 *     autenticação (401/403: temporária, nunca culpa a inscrição) · limite (429/QUOTA_EXCEEDED: temporária, respeita Retry-After) ·
 *     indisponível (5xx/rede/tempo: temporária, respeita Retry-After).
 * - Nunca registra token, cabeçalho de autorização, payload ou chave em log, detalhe ou diagnóstico.
 */

export interface FcmAuth {
  /** devolve um access token OAuth 2.0 válido (escopo firebase.messaging) */
  token(): Promise<string>;
  /** o provedor recusou o token: descarta o que estiver em cache */
  invalidate?(): void;
}

export interface FcmResponseLike {
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}
export type FcmTransport = (url: string, init: { method: 'POST'; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<FcmResponseLike>;

export type FcmFailureKind = 'gone' | 'token_invalid' | 'invalid_payload' | 'sender_mismatch' | 'auth' | 'rate_limited' | 'unavailable' | 'network' | 'timeout' | 'rejected' | 'no_binding' | 'expired';

export interface FcmOptions {
  projectId: string;
  auth: FcmAuth;
  transport?: FcmTransport;
  /** só testes (servidor local). Produção: https://fcm.googleapis.com */
  baseUrl?: string;
  timeoutMs?: number;
  concurrency?: number;
  now?: () => number;
}

const ID = /^[\w-]{1,64}$/;
const MAX_TTL_S = 28 * 24 * 3600;
const DEFAULT_TTL_S = 6 * 3600;
/** limite de dados do FCM é 4096 bytes; folga para o envelope */
const MAX_DATA_BYTES = 3500;

/** Retry-After em segundos ou data HTTP; limitado a [1 s, 1 h]. */
export function parseRetryAfter(v: string | null, now = Date.now()): number | undefined {
  if (!v) return undefined;
  const s = v.trim();
  let ms: number;
  if (/^\d+$/.test(s)) ms = Number(s) * 1000;
  else {
    const t = Date.parse(s);
    if (Number.isNaN(t)) return undefined;
    ms = t - now;
  }
  return Math.min(Math.max(ms, 1000), 3_600_000);
}

/**
 * Monta os DADOS da mensagem (todos strings, como o FCM exige). Ids só no formato fechado; textos cortados. Devolve null se algo não
 * couber no contrato (o envio vira "payload inválido" sem tocar na rede).
 */
export function buildFcmData(msg: DeviceMessage, bind: string, expMs: number): Record<string, string> | null {
  const data: Record<string, string> = {
    v: '1',
    kind: msg.kind,
    title: msg.title.slice(0, 120),
    body: msg.body.slice(0, 240),
    tag: msg.tag.slice(0, 80),
    prio: String(msg.priority ?? 2),
    bind,
    exp: String(expMs),
  };
  for (const k of ['nid', 'sid', 'did', 'rid'] as const) {
    const v = msg[k];
    if (v === undefined) continue;
    if (!ID.test(v)) return null;
    data[k] = v;
  }
  if (!ID.test(bind) || !/^[\w:.-]{1,80}$/.test(data.tag)) return null;
  if (Buffer.byteLength(JSON.stringify(data)) > MAX_DATA_BYTES) return null;
  return data;
}

interface FcmErrorBody {
  error?: { code?: number; status?: string; details?: { '@type'?: string; errorCode?: string; fieldViolations?: { field?: string }[] }[] };
}

/** Classifica a resposta do provedor. Exportada para teste. */
export function classifyFcm(status: number, bodyText: string): { result: DeviceDelivery['result']; kind?: FcmFailureKind } {
  if (status >= 200 && status < 300) return { result: 'accepted' };
  let body: FcmErrorBody = {};
  try {
    body = JSON.parse(bodyText) as FcmErrorBody;
  } catch {
    /* corpo não-JSON (proxy, página de erro): decide pelo status */
  }
  const details = body.error?.details ?? [];
  const code = details.find((d) => d.errorCode)?.errorCode ?? '';
  const st = body.error?.status ?? '';
  const tokenField = details.some((d) => d.fieldViolations?.some((f) => f.field === 'message.token'));
  if (code === 'UNREGISTERED' || (status === 404 && (st === 'NOT_FOUND' || !st))) return { result: 'permanent', kind: 'gone' };
  if (code === 'SENDER_ID_MISMATCH') return { result: 'permanent', kind: 'sender_mismatch' };
  if (status === 401 || st === 'UNAUTHENTICATED' || code === 'THIRD_PARTY_AUTH_ERROR' || status === 403 || st === 'PERMISSION_DENIED') return { result: 'temporary', kind: 'auth' };
  if (status === 429 || code === 'QUOTA_EXCEEDED' || st === 'RESOURCE_EXHAUSTED') return { result: 'temporary', kind: 'rate_limited' };
  if (status >= 500 || code === 'UNAVAILABLE' || code === 'INTERNAL') return { result: 'temporary', kind: 'unavailable' };
  // INVALID_ARGUMENT pode ser o PAYLOAD (erro nosso): só culpa o token quando o provedor aponta o campo do token
  if (status === 400 || code === 'INVALID_ARGUMENT' || st === 'INVALID_ARGUMENT') return { result: 'permanent', kind: tokenField ? 'token_invalid' : 'invalid_payload' };
  return { result: 'permanent', kind: 'rejected' };
}

export class FcmAdapter implements DeviceAdapter {
  readonly channel = 'fcm' as const;
  readonly implemented = true;
  readonly simulated = false;
  /** contagens para diagnóstico (sem tokens, ids nem payloads) */
  readonly stats: Record<'requests' | 'accepted' | FcmFailureKind, number> & { lastFailureAt: string | null; lastFailure: FcmFailureKind | null } = {
    requests: 0,
    accepted: 0,
    gone: 0,
    token_invalid: 0,
    invalid_payload: 0,
    sender_mismatch: 0,
    auth: 0,
    rate_limited: 0,
    unavailable: 0,
    network: 0,
    timeout: 0,
    rejected: 0,
    no_binding: 0,
    expired: 0,
    lastFailureAt: null,
    lastFailure: null,
  };
  private readonly transport: FcmTransport;
  private readonly url: string;
  private readonly now: () => number;
  private lastWarn = 0;

  constructor(private readonly o: FcmOptions) {
    if (!/^[a-z][a-z0-9-]{4,62}$/.test(o.projectId)) throw new Error('FCM: id de projeto inválido');
    this.transport = o.transport ?? ((url, init) => fetch(url, init));
    this.url = `${o.baseUrl ?? 'https://fcm.googleapis.com'}/v1/projects/${o.projectId}/messages:send`;
    this.now = o.now ?? Date.now;
  }

  private fail(kind: FcmFailureKind) {
    this.stats[kind]++;
    this.stats.lastFailure = kind;
    this.stats.lastFailureAt = new Date(this.now()).toISOString();
    // só a CLASSE do problema, no máximo 1 aviso por minuto (nunca token, payload ou resposta crua)
    if ((kind === 'auth' || kind === 'sender_mismatch' || kind === 'invalid_payload') && this.now() - this.lastWarn > 60_000) {
      this.lastWarn = this.now();
      console.warn(`[fcm] envio recusado: ${kind}`);
    }
  }

  async send(db: Db, devices: DeviceRow[], msg: DeviceMessage): Promise<DeviceDelivery[]> {
    const now = this.now();
    const expMs = msg.expiresAt ? Date.parse(msg.expiresAt) : now + DEFAULT_TTL_S * 1000;
    const ttl = Math.min(Math.floor((expMs - now) / 1000), MAX_TTL_S);
    if (ttl <= 0) {
      this.fail('expired');
      return devices.map((d) => ({ id: d.id, result: 'skipped' as const, detail: 'expired' }));
    }
    // prioridade ALTA só para o que é urgente e feito para aparecer já (P0/P1 e o teste pedido pelo dono); o resto vai normal
    const high = msg.kind === 'test' || (msg.priority ?? 2) <= 1;
    let token: string;
    try {
      token = await this.o.auth.token();
      if (!token) throw new Error('sem token');
    } catch {
      // sem credencial válida: NENHUMA chamada de envio; temporária (não é culpa das inscrições)
      this.fail('auth');
      return devices.map((d) => ({ id: d.id, result: 'temporary' as const, detail: 'auth' }));
    }
    const out: DeviceDelivery[] = [];
    let authBroken = false;
    const one = async (d: DeviceRow): Promise<DeviceDelivery> => {
      if (authBroken) return { id: d.id, result: 'temporary', detail: 'auth' };
      if (!d.bind_id) {
        this.fail('no_binding');
        return { id: d.id, result: 'skipped', detail: 'no_binding' };
      }
      const data = buildFcmData(msg, d.bind_id, expMs);
      if (!data) {
        this.fail('invalid_payload');
        return { id: d.id, result: 'permanent', detail: 'invalid_payload' };
      }
      const body = JSON.stringify({ message: { token: d.endpoint, data, android: { priority: high ? 'HIGH' : 'NORMAL', ttl: `${ttl}s` } } });
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), this.o.timeoutMs ?? 10_000);
      timer.unref?.();
      this.stats.requests++;
      let res: FcmResponseLike;
      let text = '';
      try {
        res = await this.transport(this.url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json; charset=utf-8' }, body, signal: ctl.signal });
        text = await res.text().catch(() => '');
      } catch (e) {
        const kind: FcmFailureKind = (e as { name?: string })?.name === 'AbortError' ? 'timeout' : 'network';
        this.fail(kind);
        return { id: d.id, result: 'temporary', detail: kind };
      } finally {
        clearTimeout(timer);
      }
      const c = classifyFcm(res.status, text);
      if (c.result === 'accepted') {
        this.stats.accepted++;
        await db.query("update push_subscriptions set failures = 0, last_used_at = now() where id = $1 and channel = 'fcm'", [d.id]);
        return { id: d.id, result: 'accepted' };
      }
      const kind = c.kind!;
      this.fail(kind);
      if (kind === 'auth') {
        authBroken = true; // não insiste com a mesma credencial nas próximas instalações deste lote
        this.o.auth.invalidate?.();
      }
      if (kind === 'token_invalid') {
        // token apontado como inválido: conta; só expira depois de 3 seguidas (uma recusa isolada pode ser erro nosso)
        const [r] = await db.query<{ failures: number }>("update push_subscriptions set failures = failures + 1 where id = $1 and channel = 'fcm' returning failures", [d.id]);
        if ((r?.failures ?? 0) >= 3) return { id: d.id, result: 'permanent', detail: 'gone' };
      }
      const retryAfterMs = c.result === 'temporary' ? (parseRetryAfter(res.headers.get('retry-after'), this.now()) ?? (kind === 'rate_limited' ? 60_000 : undefined)) : undefined;
      return { id: d.id, result: c.result, detail: kind, ...(retryAfterMs ? { retryAfterMs } : {}) };
    };
    // a 1ª sozinha (se a credencial for recusada, as outras nem saem); depois concorrência limitada (sem rajada contra o provedor)
    const queue = devices.slice();
    const first = queue.shift();
    if (first) out.push(await one(first));
    const workers = Array.from({ length: Math.min(this.o.concurrency ?? 4, queue.length) }, async () => {
      for (let d = queue.shift(); d; d = queue.shift()) out.push(await one(d));
    });
    await Promise.all(workers);
    return out;
  }
}

/**
 * Autenticação de produção: Application Default Credentials pela biblioteca OFICIAL do Google (google-auth-library), escopo do FCM.
 * O arquivo da conta de serviço é lido SÓ pela biblioteca (GOOGLE_APPLICATION_CREDENTIALS); este código nunca abre nem registra a chave.
 * A biblioteca é carregada sob demanda: com o FCM desligado ela nem é importada.
 */
export function googleAdcAuth(): FcmAuth {
  // GoogleAuth guarda o token em cache e o renova sozinho antes de vencer
  type Client = { getAccessToken(): Promise<string | null | undefined> };
  let client: Promise<Client> | null = null;
  const make = () => import('google-auth-library').then(({ GoogleAuth }) => new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/firebase.messaging'] }) as Client);
  return {
    async token() {
      client ??= make();
      try {
        const t = await (await client).getAccessToken();
        if (!t) throw new Error('sem token');
        return t;
      } catch (e) {
        client = null;
        throw e;
      }
    },
    invalidate() {
      client = null;
    },
  };
}

/** O FCM real pode ser ligado? (flag + id do projeto + arquivo de credenciais existente; o CONTEÚDO não é lido aqui) */
export function fcmReady(c = config.fcm): boolean {
  return c.enabled && !!c.projectId && !!c.credentialsFile && existsSync(c.credentialsFile);
}
