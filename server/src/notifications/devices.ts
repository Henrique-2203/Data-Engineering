import { randomBytes, randomUUID } from 'node:crypto';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { Db } from '../db.ts';
import { HttpError, parse, wrap } from '../http.ts';
import { limit } from '../security.ts';
import { pushSimulated, recordPushOutbox } from '../push.ts';
import { config } from '../config.ts';
import type { AdapterRegistry, DeviceChannel, DeviceMessage, DevicePlatform, DeviceRow } from './adapters.ts';
import type { NotificationEngine } from './engine.ts';

/**
 * "Seus dispositivos" (N4.1): as PRÓPRIAS instalações da conta. Só o dono lista, renomeia, revoga e pede teste. NUNCA devolve endpoint,
 * token ou chave. Honestidade dos estados: inscrito, permissão reportada pelo aparelho, provedor aceitou e aparelho confirmou são
 * coisas DIFERENTES; "provedor aceitou" não prova que o aviso apareceu na tela.
 */
export type DeliverySummary = 'client_confirmed' | 'provider_accepted' | 'temporary_failure' | 'permanent_failure' | 'expired' | 'permission_denied' | 'subscribed' | 'unknown';

export interface DeviceItem {
  id: string;
  name: string;
  platform: DevicePlatform;
  channel: DeviceChannel;
  /** este é o aparelho que fez a consulta (pelo installId) */
  current: boolean;
  state: 'active' | 'expired';
  /** o canal desta instalação ENTREGA de verdade (adaptador real). Um simulador nunca conta como disponível. */
  channelAvailable: boolean;
  /** dá para pedir o teste desta instalação: real, ou SIMULADO no laboratório (o resultado sai marcado como simulado) */
  testAvailable: boolean;
  /** o canal desta instalação está em modo SIMULADO (laboratório/testes): nada sai para o provedor */
  simulated: boolean;
  permission: 'granted' | 'denied' | 'default' | 'unknown';
  createdAt: string;
  lastSeenAt: string;
  lastAttemptAt: string | null;
  lastResult: 'accepted' | 'temporary' | 'permanent' | 'skipped' | null;
  lastDetail: string | null;
  confirmedAt: string | null;
  /** conectado agora (Socket.IO) e com o app em primeiro plano: só quando o app informa o installId */
  connected: boolean;
  foreground: boolean;
  summary: DeliverySummary;
  /** últimos 7 dias, por resultado (contagens; sem ids de notificação) */
  attempts7d: { accepted: number; temporary: number; permanent: number; skipped: number };
}

const TS = (c: string) => `to_char((${c}) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
const INSTALL = z.string().regex(/^[\w-]{8,64}$/);
/** token de registro do FCM: só o formato (letras, números, `_`, `-` e `:`); nunca sai em API, log ou diagnóstico */
const FCM_TOKEN = z.string().regex(/^[\w:-]{32,4096}$/);
/** associação revogável (instalação x conta x sessão): aleatória, sem relação com o token nem com a conta */
const BIND = z.string().regex(/^[\w-]{16,64}$/);
const newBinding = () => randomBytes(18).toString('base64url');

export function summarize(d: { state: string; permission: string; last_result: string | null; last_attempt_at: string | null; confirmed_at: string | null }): DeliverySummary {
  if (d.state === 'expired') return 'expired';
  if (d.permission === 'denied') return 'permission_denied';
  if (d.confirmed_at && (!d.last_attempt_at || Date.parse(d.confirmed_at) >= Date.parse(d.last_attempt_at) - 5000)) return 'client_confirmed';
  if (d.last_result === 'accepted') return 'provider_accepted';
  if (d.last_result === 'temporary') return 'temporary_failure';
  if (d.last_result === 'permanent') return 'permanent_failure';
  return d.permission === 'granted' ? 'subscribed' : 'unknown';
}

interface Deps {
  db: Db;
  auth: RequestHandler;
  rt?: { emitUser(userId: string, event: string, payload: unknown): void; presence?: { isDeviceConnected(u: string, i: string): boolean; isDeviceForeground(u: string, i: string): boolean } };
  engine: () => NotificationEngine | null;
}

export function deviceRoutes({ db, auth, rt, engine }: Deps): Router {
  const r = Router();
  const eng = () => {
    const e = engine();
    if (!e) throw new HttpError(404, 'Rota não encontrada.');
    return e;
  };
  const registry = (): AdapterRegistry => eng().adapters;
  const changed = (userId: string) => rt?.emitUser(userId, 'devices:changed', {});

  const SELECT = `select d.id, d.install_id, d.name, d.platform, d.channel, d.state, d.permission, ${TS('d.created_at')} as created, ${TS('d.last_seen_at')} as seen,
      ${TS('d.last_attempt_at')} as attempt, d.last_result, d.last_detail, ${TS('d.confirmed_at')} as confirmed, d.session_hash,
      (select json_build_object('accepted', count(*) filter (where a.status = 'accepted'), 'temporary', count(*) filter (where a.status = 'temporary'),
        'permanent', count(*) filter (where a.status = 'permanent'), 'skipped', count(*) filter (where a.status = 'skipped'))
       from notification_push_attempts a where a.subscription_id = d.id and a.updated_at > now() - interval '7 days') as att
    from push_subscriptions d`;
  type Row = { id: string; install_id: string | null; name: string | null; platform: DevicePlatform; channel: DeviceChannel; state: 'active' | 'expired'; permission: DeviceItem['permission']; created: string; seen: string; attempt: string | null; last_result: DeviceItem['lastResult']; last_detail: string | null; confirmed: string | null; session_hash: string | null; att: DeviceItem['attempts7d'] | null };
  /**
   * "Este aparelho" = a MESMA instalação (installId deste app/navegador) E a mesma sessão que está pedindo a lista. Só o installId não
   * basta: ele é informado pelo cliente e poderia coincidir (armazenamento copiado, navegador sem armazenamento). Inscrições antigas sem
   * sessão gravada continuam sendo reconhecidas só pelo installId.
   */
  const present = (row: Row, uid: string, current: string | undefined, session?: string): DeviceItem => {
    const adapter = registry().get(row.channel);
    return {
      id: row.id,
      name: row.name ?? 'Aparelho sem nome',
      platform: row.platform,
      channel: row.channel,
      current: !!current && row.install_id === current && (!row.session_hash || row.session_hash === session),
      state: row.state,
      channelAvailable: adapter.implemented && !adapter.simulated,
      testAvailable: adapter.implemented || adapter.simulated || (row.channel === 'webpush' && pushSimulated()),
      simulated: adapter.simulated || (row.channel === 'webpush' && pushSimulated()),
      permission: row.permission,
      createdAt: row.created,
      lastSeenAt: row.seen,
      lastAttemptAt: row.attempt,
      lastResult: row.last_result,
      lastDetail: row.last_detail,
      confirmedAt: row.confirmed,
      connected: !!row.install_id && !!rt?.presence?.isDeviceConnected(uid, row.install_id),
      foreground: !!row.install_id && !!rt?.presence?.isDeviceForeground(uid, row.install_id),
      summary: summarize({ state: row.state, permission: row.permission, last_result: row.last_result, last_attempt_at: row.attempt, confirmed_at: row.confirmed }),
      attempts7d: { accepted: Number(row.att?.accepted ?? 0), temporary: Number(row.att?.temporary ?? 0), permanent: Number(row.att?.permanent ?? 0), skipped: Number(row.att?.skipped ?? 0) },
    };
  };
  const mine = async (id: string, uid: string) => {
    if (!/^[\w-]{1,64}$/.test(id)) throw new HttpError(404, 'Aparelho não encontrado.');
    const [row] = await db.query<Row>(`${SELECT} where d.id = $1 and d.user_id = $2`, [id, uid]);
    if (!row) throw new HttpError(404, 'Aparelho não encontrado.');
    return row;
  };

  r.get(
    '/devices',
    auth,
    wrap(async (req) => {
      eng();
      limit(`dev-read:${req.user!.id}`, 120, 60_000);
      const { installId } = parse(z.object({ installId: INSTALL.optional() }), req.query);
      const rows = await db.query<Row>(`${SELECT} where d.user_id = $1 order by d.created_at`, [req.user!.id]);
      return { devices: rows.map((x) => present(x, req.user!.id, installId, req.sessionHash)) };
    }),
  );

  r.patch(
    '/devices/:id',
    auth,
    wrap(async (req) => {
      eng();
      limit(`dev-write:${req.user!.id}`, 30, 60_000);
      const { name } = parse(z.object({ name: z.string().trim().min(1, 'Dê um nome.').max(40, 'Nome muito longo (até 40).') }), req.body);
      const row = await mine(String(req.params.id), req.user!.id);
      await db.query('update push_subscriptions set name = $2 where id = $1 and user_id = $3', [row.id, name, req.user!.id]);
      changed(req.user!.id);
      return { ok: true };
    }),
  );

  /** Revoga a instalação: deixa de receber na hora. (O app que a pessoa estiver usando se desinscreve do próprio lado.) */
  r.delete(
    '/devices/:id',
    auth,
    wrap(async (req) => {
      eng();
      limit(`dev-write:${req.user!.id}`, 30, 60_000);
      const row = await mine(String(req.params.id), req.user!.id);
      // FCM: a MESMA sessão não recria a instalação revogada em silêncio (o app reabre e registraria de novo): só com novo login ou
      // com um gesto explícito da pessoa naquele aparelho ("Ativar notificações neste aparelho", reauthorize=true)
      if (row.channel === 'fcm' && row.install_id) {
        await db.query(
          `insert into device_revocations (user_id, install_id, session_hash) select user_id, install_id, session_hash from push_subscriptions where id = $1 and user_id = $2
           on conflict (user_id, install_id) do update set session_hash = excluded.session_hash, revoked_at = now()`,
          [row.id, req.user!.id],
        );
      }
      await db.query('delete from push_subscriptions where id = $1 and user_id = $2', [row.id, req.user!.id]);
      changed(req.user!.id);
      return { ok: true };
    }),
  );

  /** O aparelho informa a permissão de notificação que o sistema deu (granted/denied/default). Só atualiza a PRÓPRIA instalação. */
  r.post(
    '/devices/report',
    auth,
    wrap(async (req) => {
      eng();
      limit(`dev-write:${req.user!.id}`, 30, 60_000);
      const b = parse(z.object({ installId: INSTALL, permission: z.enum(['granted', 'denied', 'default']) }), req.body);
      const r2 = await db.query('update push_subscriptions set permission = $3, last_seen_at = now() where user_id = $1 and install_id = $2 returning id', [req.user!.id, b.installId, b.permission]);
      return { ok: true, updated: r2.length };
    }),
  );

  /** Estado de entrega de UMA instalação (contagens; nunca ids de notificação, endpoint ou chaves). */
  r.get(
    '/devices/:id/delivery',
    auth,
    wrap(async (req) => {
      eng();
      limit(`dev-read:${req.user!.id}`, 120, 60_000);
      const row = await mine(String(req.params.id), req.user!.id);
      return { device: present(row, req.user!.id, undefined) };
    }),
  );

  /**
   * Teste PEDIDO pelo dono para ESTA instalação (nunca para as outras). Limites por conta e por instalação. O resultado diz só o que é
   * verdade: o provedor aceitou ou não; quem prova que apareceu é a confirmação do aparelho (recibo), que chega depois.
   */
  r.post(
    '/devices/:id/test',
    auth,
    wrap(async (req) => {
      const e = eng();
      const uid = req.user!.id;
      // produção: 6 por conta e 3 por aparelho a cada 10 min; laboratório manual (config.labMode, servidor): 60 e 30
      const lab = config.labMode;
      limit(`dev-test:${uid}`, lab ? 60 : 6, 10 * 60_000, 'Muitos testes seguidos. Espere um pouco.');
      const row = await mine(String(req.params.id), uid);
      limit(`dev-test:${uid}:${row.id}`, lab ? 30 : 3, 10 * 60_000, 'Espere um pouco para testar este aparelho de novo.');
      if (row.state !== 'active') throw new HttpError(409, 'Esta inscrição expirou. Abra o Resenha neste aparelho para renová-la.');
      const adapter = e.adapters.get(row.channel);
      if (!adapter.implemented && !adapter.simulated) throw new HttpError(409, 'Este tipo de aparelho ainda não recebe notificações em segundo plano.');
      const [secret] = await db.query<DeviceRow>('select id, user_id, install_id, platform, channel, endpoint, p256dh, auth, name, bind_id from push_subscriptions where id = $1 and user_id = $2', [row.id, uid]);
      const rid = randomUUID();
      const msg: DeviceMessage = { title: 'Resenha: teste de notificação', body: 'Você pediu este teste para este aparelho.', tag: `test:${row.id}`, kind: 'test', did: row.id, rid };
      await db.query('update push_subscriptions set test_rid = $2, test_sent_at = now(), confirmed_at = null where id = $1', [row.id, rid]);
      const simulated = adapter.simulated || (row.channel === 'webpush' && pushSimulated());
      let result: 'accepted' | 'temporary' | 'permanent' | 'skipped';
      let detail: string | undefined;
      if (row.channel === 'webpush' && pushSimulated()) {
        // laboratório/testes: guarda o que SERIA enviado (resultado marcado como simulado); nada sai para o provedor
        recordPushOutbox(uid, { title: msg.title, body: msg.body, tag: msg.tag, kind: 'test', did: row.id, rid });
        result = 'accepted';
        detail = 'simulated';
        await db.query("update push_subscriptions set last_attempt_at = now(), last_result = 'accepted', last_detail = 'simulado' where id = $1", [row.id]);
      } else {
        const [d] = await adapter.send(db, [secret], msg);
        result = d.result;
        detail = d.detail;
        await db.query('update push_subscriptions set last_attempt_at = now(), last_result = $2, last_detail = $3, state = case when $4 then \'expired\' else state end, expired_at = case when $4 then now() else expired_at end where id = $1', [row.id, d.result, d.detail ?? null, d.detail === 'gone']);
      }
      changed(uid);
      return {
        result,
        simulated,
        message:
          result === 'accepted'
            ? simulated
              ? 'Teste SIMULADO (laboratório): nada foi enviado de verdade.'
              : 'O provedor aceitou o envio. Isso ainda não prova que o aviso apareceu: se o aparelho confirmar, o estado muda para "Confirmado pelo aparelho".'
            : result === 'temporary'
              ? 'Falha temporária ao enviar. Tente de novo em instantes.'
              : result === 'skipped'
                ? 'O teste não foi tentado para este tipo de aparelho.'
                : 'O envio foi recusado: a inscrição provavelmente expirou. Abra o Resenha neste aparelho para renová-la.',
      };
    }),
  );

  /** O aparelho confirma que MOSTROU o teste (recibo). Idempotente; só vale com o recibo (rid) do último teste. */
  r.post(
    '/devices/:id/received',
    auth,
    wrap(async (req) => {
      eng();
      limit(`dev-write:${req.user!.id}`, 30, 60_000);
      const { rid } = parse(z.object({ rid: z.string().regex(/^[\w-]{8,64}$/) }), req.body);
      const row = await mine(String(req.params.id), req.user!.id);
      const up = await db.query('update push_subscriptions set confirmed_at = coalesce(confirmed_at, now()), last_seen_at = now() where id = $1 and user_id = $2 and test_rid = $3 returning id', [row.id, req.user!.id, rid]);
      if (up.length) changed(req.user!.id);
      return { ok: true, confirmed: up.length > 0 };
    }),
  );

  // ---------------- Android nativo (FCM, N4.2) ----------------

  /**
   * Registra/renova o token FCM DESTA instalação para a conta e a sessão atuais (a conta vem SEMPRE da sessão). Devolve a associação
   * (`binding`) que o app guarda e compara com a de cada mensagem antes de mostrar.
   *  - mesmo token em outra conta (troca de conta no aparelho): a instalação passa para quem está logado; associação NOVA;
   *  - mesma conta + installId com token novo (renovação/rotação): mesma instalação; associação mantida se a sessão é a mesma;
   *  - repetir o mesmo registro: idempotente (mesma instalação, mesma associação);
   *  - instalação revogada pelo dono nesta MESMA sessão: 409, a não ser que a pessoa autorize de novo (reauthorize=true, gesto explícito);
   *  - registro atrasado (seq menor que o último aceito): 412, nada muda;
   *  - FCM desligado (flag ou credenciais ausentes): {enabled:false} e NADA é gravado.
   */
  r.post(
    '/devices/fcm/register',
    auth,
    wrap(async (req) => {
      const e = eng();
      const uid = req.user!.id;
      limit(`dev-fcm:${uid}`, 30, 60 * 60_000);
      const b = parse(
        z.object({
          installId: INSTALL,
          token: FCM_TOKEN,
          permission: z.enum(['granted', 'denied', 'default']),
          name: z.string().trim().min(1).max(40).optional(),
          appVersion: z.string().regex(/^[\w.+-]{1,32}$/).optional(),
          reauthorize: z.boolean().optional(),
          /** contador crescente do app (por instalação): ordena os registros mesmo que as respostas cheguem fora de ordem */
          seq: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
        }),
        req.body,
      );
      const adapter = e.adapters.get('fcm');
      if (!adapter.implemented && !adapter.simulated) return { ok: false, enabled: false };
      const session = req.sessionHash;
      if (!session) throw new HttpError(401, 'Sessão expirada. Entre novamente.');
      const [revoked] = await db.query<{ n: number }>('select 1 as n from device_revocations where user_id = $1 and install_id = $2 and session_hash = $3', [uid, b.installId, session]);
      if (revoked && !b.reauthorize) throw new HttpError(409, 'As notificações deste aparelho foram desativadas. Ative de novo neste aparelho para voltar a receber.');
      if (revoked) await db.query('delete from device_revocations where user_id = $1 and install_id = $2', [uid, b.installId]);
      // 1) mesmo token: é a mesma instalação do app (a conta pode ter mudado); 2) renovação: mesma conta + installId
      type Found = { id: string; user_id: string; session_hash: string | null; bind_id: string | null; reg_seq: string | null };
      const cols = 'id, user_id, session_hash, bind_id, reg_seq::text as reg_seq';
      let [row] = await db.query<Found>(`select ${cols} from push_subscriptions where endpoint = $1`, [b.token]);
      if (!row) [row] = await db.query<Found>(`select ${cols} from push_subscriptions where user_id = $1 and install_id = $2`, [uid, b.installId]);
      // registro ATRASADO (o app já fez um mais novo, talvez de outra conta): não restaura o vínculo anterior
      if (row?.reg_seq !== null && row?.reg_seq !== undefined && b.seq < Number(row.reg_seq)) throw new HttpError(412, 'Registro antigo ignorado.');
      const keep = !!row && row.user_id === uid && row.session_hash === session && !!row.bind_id;
      const binding = keep ? row.bind_id! : newBinding();
      if (row) {
        // outra linha desta conta com o mesmo installId (ex.: a inscrição Web Push antiga da WebView): sai, um canal por instalação
        await db.query('delete from push_subscriptions where user_id = $1 and install_id = $2 and id <> $3', [uid, b.installId, row.id]);
        await db.query(
          `update push_subscriptions set user_id = $2, endpoint = $3, p256dh = null, auth = null, install_id = $4, platform = 'android', channel = 'fcm',
             permission = $5, name = coalesce($6, case when user_id = $2 then name end, 'Android'), app_version = $7, bind_id = $8, state = 'active', expired_at = null,
             failures = 0, session_hash = $9, reg_seq = $10, last_seen_at = now(), confirmed_at = case when user_id = $2 then confirmed_at end, test_rid = case when user_id = $2 then test_rid end
           where id = $1`,
          [row.id, uid, b.token, b.installId, b.permission, b.name ?? null, b.appVersion ?? null, binding, session, b.seq],
        );
        if (row.user_id !== uid) changed(row.user_id);
        changed(uid);
        return { ok: true, enabled: true, deviceId: row.id, binding };
      }
      const [{ n }] = await db.query<{ n: number }>('select count(*)::int as n from push_subscriptions where user_id = $1', [uid]);
      if (n >= 10) await db.query('delete from push_subscriptions where id = (select id from push_subscriptions where user_id = $1 order by last_seen_at limit 1)', [uid]);
      const id = randomUUID();
      await db.query(
        `insert into push_subscriptions (id, user_id, endpoint, install_id, platform, channel, name, permission, app_version, bind_id, session_hash, reg_seq)
         values ($1, $2, $3, $4, 'android', 'fcm', $5, $6, $7, $8, $9, $10)`,
        [id, uid, b.token, b.installId, b.name ?? 'Android', b.permission, b.appVersion ?? null, binding, session, b.seq],
      );
      changed(uid);
      return { ok: true, enabled: true, deviceId: id, binding };
    }),
  );

  /** O app pergunta ANTES de gerar um token: com o FCM desligado ele nem conversa com o Google. */
  r.get(
    '/devices/fcm/config',
    auth,
    wrap(async (req) => {
      const e = eng();
      limit(`dev-read:${req.user!.id}`, 120, 60_000);
      const a = e.adapters.get('fcm');
      return { enabled: a.implemented || a.simulated };
    }),
  );

  /** O app confere a PRÓPRIA associação (ao abrir/voltar e quando a lista de aparelhos muda): se não vale mais, limpa tudo do aparelho. */
  r.post(
    '/devices/fcm/status',
    auth,
    wrap(async (req) => {
      eng();
      limit(`dev-read:${req.user!.id}`, 120, 60_000);
      const b = parse(z.object({ installId: INSTALL, binding: BIND }), req.body);
      const [row] = await db.query<{ state: string }>("select state from push_subscriptions where user_id = $1 and install_id = $2 and channel = 'fcm' and bind_id = $3 and session_hash = $4", [req.user!.id, b.installId, b.binding, req.sessionHash ?? '']);
      return { bound: !!row, active: row?.state === 'active' };
    }),
  );

  /** Sair / desativar neste aparelho: remove a instalação FCM da PRÓPRIA conta (a sessão apagada também a remove, por FK). */
  r.post(
    '/devices/fcm/unregister',
    auth,
    wrap(async (req) => {
      eng();
      limit(`dev-write:${req.user!.id}`, 30, 60_000);
      const { installId } = parse(z.object({ installId: INSTALL }), req.body);
      const del = await db.query("delete from push_subscriptions where user_id = $1 and install_id = $2 and channel = 'fcm' returning id", [req.user!.id, installId]);
      if (del.length) changed(req.user!.id);
      return { ok: true, removed: del.length };
    }),
  );

  return r;
}
