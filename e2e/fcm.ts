// Android nativo com FCM (N4.2), SEM Firebase real: adaptador HTTP v1 contra um servidor HTTP LOCAL que imita a API, token OAuth FICTÍCIO,
// tokens de aparelho fictícios e banco temporário (PGlite). Cobre: requisição HTTP v1, sucesso, token encerrado, token inválido, payload
// inválido sem revogar, autenticação, limite com Retry-After, indisponível, expiração, entrega parcial, registro/renovação/repetição,
// troca de conta, logout/sessão expirada, revogação sem recriação silenciosa, registro atrasado, reinstalação, flag desligada e ausência
// de segredos em respostas e logs. Uso: node --import tsx e2e/fcm.ts
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tempDir } from './_tmp.mjs';

process.env.DATA_DIR = tempDir('resenha-fcm-');
process.env.NODE_ENV = 'test';
process.env.PUSH_TEST_OUTBOX = '1';
// nenhuma credencial real: garante que nada do ambiente liga o FCM de verdade
delete process.env.FCM_ENABLED;
delete process.env.GOOGLE_APPLICATION_CREDENTIALS;

// tudo que for para o console fica guardado para conferir que não vazou token
const logged: string[] = [];
for (const k of ['log', 'warn', 'error', 'info'] as const) {
  const orig = console[k].bind(console);
  console[k] = (...a: unknown[]) => {
    logged.push(a.map(String).join(' '));
    orig(...a);
  };
}

const express = (await import('express')).default;
const { createDb } = await import('../server/src/db.ts');
const { NotificationEngine } = await import('../server/src/notifications/engine.ts');
const { deviceRoutes } = await import('../server/src/notifications/devices.ts');
const { registerPushRoutes } = await import('../server/src/push.ts');
const { HttpError } = await import('../server/src/http.ts');
const { FcmAdapter, classifyFcm, parseRetryAfter, buildFcmData, fcmReady } = await import('../server/src/notifications/fcm.ts');

let n = 0;
const eq = (a: unknown, b: unknown, m: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`FALHOU: ${m}\n  esperado ${JSON.stringify(b)}\n  veio     ${JSON.stringify(a)}`);
  n++;
  console.log(`✓ ${m}`);
};
const ok = (c: unknown, m: string) => eq(!!c, true, m);

// ================= 0. funções puras =================
eq(classifyFcm(200, '{"name":"projects/p/messages/1"}'), { result: 'accepted' }, 'HTTP 200: provedor aceitou');
eq(classifyFcm(404, JSON.stringify({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } })), { result: 'permanent', kind: 'gone' }, 'UNREGISTERED: token encerrado (gone)');
eq(classifyFcm(400, JSON.stringify({ error: { status: 'INVALID_ARGUMENT', details: [{ errorCode: 'INVALID_ARGUMENT' }] } })), { result: 'permanent', kind: 'invalid_payload' }, 'INVALID_ARGUMENT sem apontar o token: payload inválido (NÃO culpa a inscrição)');
eq(classifyFcm(400, JSON.stringify({ error: { status: 'INVALID_ARGUMENT', details: [{ errorCode: 'INVALID_ARGUMENT' }, { '@type': 'type.googleapis.com/google.rpc.BadRequest', fieldViolations: [{ field: 'message.token' }] }] } })), { result: 'permanent', kind: 'token_invalid' }, 'INVALID_ARGUMENT apontando message.token: token inválido');
eq(classifyFcm(401, '{}'), { result: 'temporary', kind: 'auth' }, '401: falha de autenticação (temporária, não é culpa do aparelho)');
eq(classifyFcm(403, JSON.stringify({ error: { status: 'PERMISSION_DENIED' } })), { result: 'temporary', kind: 'auth' }, '403 sem permissão (papel IAM): autenticação');
eq(classifyFcm(403, JSON.stringify({ error: { details: [{ errorCode: 'SENDER_ID_MISMATCH' }] } })), { result: 'permanent', kind: 'sender_mismatch' }, 'SENDER_ID_MISMATCH: recusa de configuração (não expira o aparelho)');
eq(classifyFcm(429, JSON.stringify({ error: { status: 'RESOURCE_EXHAUSTED', details: [{ errorCode: 'QUOTA_EXCEEDED' }] } })), { result: 'temporary', kind: 'rate_limited' }, '429/QUOTA_EXCEEDED: limite de requisições');
eq([classifyFcm(503, '').kind, classifyFcm(500, 'html').kind], ['unavailable', 'unavailable'], '5xx (mesmo sem JSON): indisponível, temporária');
eq([parseRetryAfter('120'), parseRetryAfter('0'), parseRetryAfter('99999'), parseRetryAfter(new Date(Date.now() + 30_000).toUTCString())! > 20_000, parseRetryAfter('lixo'), parseRetryAfter(null)], [120_000, 1000, 3_600_000, true, undefined, undefined], 'Retry-After: segundos ou data, limitado a [1 s, 1 h]');
eq(buildFcmData({ title: 't', body: 'b', tag: 'n:x', kind: 'engine', nid: 'https://mal.example/x' }, 'bind-aaaaaaaaaaaaaaaa', 1), null, 'id que não é do formato fechado (ex.: URL) não vira mensagem');
eq(Object.keys(buildFcmData({ title: 't', body: 'b', tag: 'n:x', kind: 'engine', nid: 'abc', priority: 1 }, 'bind-aaaaaaaaaaaaaaaa', 1)!).sort(), ['bind', 'body', 'exp', 'kind', 'nid', 'prio', 'tag', 'title', 'v'], 'mensagem tem SÓ os campos do contrato (sem URL, nome, assunto)');

// ================= servidor HTTP local que imita o FCM HTTP v1 =================
const PROJECT = 'resenha-lab-teste';
const FAKE_OAUTH = 'oauth-ficticio-NAO-E-REAL-0000000000000000';
type Req = { path: string; auth: string; body: any };
const seen: Req[] = [];
// roteiro por token: o que o "provedor" responde
const script = new Map<string, () => { status: number; body?: unknown; headers?: Record<string, string> }>();
const fcmHttp = createServer(async (req: IncomingMessage, res) => {
  let raw = '';
  for await (const c of req) raw += c;
  const body = JSON.parse(raw || '{}');
  seen.push({ path: req.url ?? '', auth: String(req.headers.authorization ?? ''), body });
  const tok = body?.message?.token as string;
  const r = script.get(tok)?.() ?? { status: 200, body: { name: `projects/${PROJECT}/messages/${randomUUID()}` } };
  res.writeHead(r.status, { 'content-type': 'application/json', ...(r.headers ?? {}) });
  res.end(JSON.stringify(r.body ?? {}));
});
await new Promise<void>((r) => fcmHttp.listen(0, '127.0.0.1', r));
const fcmBase = `http://127.0.0.1:${(fcmHttp.address() as AddressInfo).port}`;
let authCalls = 0;
let invalidated = 0;
let authFails = false;
const fakeAuth = {
  token: async () => {
    authCalls++;
    if (authFails) throw new Error('credencial ausente');
    return FAKE_OAUTH;
  },
  invalidate: () => void invalidated++,
};
const fcm = new FcmAdapter({ projectId: PROJECT, auth: fakeAuth, baseUrl: fcmBase, timeoutMs: 1500 });
const err = (status: number, errorCode: string, st: string, extra: object[] = []) => ({ status, body: { error: { code: status, status: st, details: [{ '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode }, ...extra] } } });

// ================= banco, contas, API =================
const db = await createDb();
const mk = async (u: string) => {
  const id = randomUUID();
  await db.query("insert into users (id, username, display_name, password_hash, avatar_color) values ($1, $2, $2, 'x', '#fff')", [id, u]);
  return id;
};
const ids = { ana: await mk('ana'), bia: await mk('bia') };
const sessions: Record<string, string> = {};
const newSession = async (user: keyof typeof ids) => {
  const h = `sess-${user}-${randomUUID().slice(0, 8)}`;
  await db.query("insert into sessions (token_hash, user_id, device) values ($1, $2, 'teste')", [h, ids[user]]);
  sessions[user] = h;
  return h;
};
await newSession('ana');
await newSession('bia');
const staff = ['ana', 'bia'];
const fg = new Set<string>();
const emitted: { to: string; ev: string }[] = [];
const rt: any = {
  emitUser: (to: string, ev: string) => emitted.push({ to, ev }),
  isActive: () => false,
  presence: { isDeviceForeground: (_u: string, i: string) => fg.has(i), isDeviceConnected: () => false },
};
let fcmFor: any = fcm;
const mkEngine = () => new NotificationEngine(db, { isAdmin: (u) => staff.includes(u), adminUsernames: () => staff, testOutbox: false, autoKick: false, maxAttempts: 4, rt, fcm: fcmFor, adapters: { socket: async () => ({ result: 'emitted' as const }) } });
let eng: InstanceType<typeof NotificationEngine> | null = mkEngine();
let engineOn = true;

const app = express();
app.use(express.json());
const r = express.Router();
const auth = async (req: any, _res: any, next: any) => {
  const name = req.headers['x-user'];
  if (!name) return next(new HttpError(401, 'Não autenticado.'));
  const sess = req.headers['x-session'] ? String(req.headers['x-session']) : sessions[String(name)];
  const [s] = await db.query<{ user_id: string }>('select user_id from sessions where token_hash = $1', [sess]);
  if (!s) return next(new HttpError(401, 'Sessão expirada. Entre novamente.'));
  const [u] = await db.query<{ id: string; username: string }>('select id, username from users where id = $1', [s.user_id]);
  req.user = u;
  req.sessionHash = sess;
  next();
};
registerPushRoutes(r, db, auth as any);
r.use(deviceRoutes({ db, auth: auth as any, rt, engine: () => (engineOn ? eng : null) }));
app.use('/api', r);
app.use((e: any, _req: any, res: any, _next: any) => res.status(e instanceof HttpError ? e.status : 500).json({ error: e.message }));
const http = createServer(app);
await new Promise<void>((res) => http.listen(0, res));
const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}/api`;
const wire: string[] = [];
const call = async (who: string | null, method: string, path: string, body?: unknown, session?: string) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { 'x-user': who } : {}), ...(session ? { 'x-session': session } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  wire.push(text);
  return { status: res.status, body: (text ? JSON.parse(text) : {}) as any };
};
let seq = 1;
const tok = (x: string) => `fcm-token-ficticio-${x}-${'z'.repeat(40)}`;
const reg = (who: string, installId: string, token: string, extra: object = {}, session?: string) => call(who, 'POST', '/devices/fcm/register', { installId, token, permission: 'granted', seq: seq++, appVersion: '1.1.0-lab', ...extra }, session);
const list = async (who: string) => (await call(who, 'GET', '/devices')).body.devices as any[];
const status = (who: string, installId: string, binding: string, session?: string) => call(who, 'POST', '/devices/fcm/status', { installId, binding }, session);
const drain = async () => {
  for (let g = 0; g < 8; g++) {
    await db.query("update notification_outbox set next_attempt_at = now() - interval '1 second' where status = 'retry'");
    if ((await eng!.processBatch()) === 0) break;
  }
};
const nidOf = async (key: string) => (await db.query<{ id: string }>('select n.id from notifications n join notification_events e on e.id = n.event_id where e.dedupe_key = $1', [key]))[0]?.id;
const row = async (id: string) => (await db.query<any>('select state, failures, user_id, bind_id, endpoint, channel, platform from push_subscriptions where id = $1', [id]))[0];

// ================= 1. registro inicial, repetição, renovação (rotação do token) =================
const IA = 'install-android-ana-1';
eq((await call('ana', 'GET', '/devices/fcm/config')).body.enabled, true, 'FCM ligado: o app pode gerar o token');
const r1 = await reg('ana', IA, tok('a1'));
eq([r1.status, r1.body.enabled, typeof r1.body.binding], [200, true, 'string'], 'registro inicial: instalação criada e associação devolvida');
const devA = r1.body.deviceId as string;
const bindA = r1.body.binding as string;
const la = (await list('ana')).find((d) => d.id === devA);
eq([la.platform, la.channel, la.state, la.permission, la.channelAvailable], ['android', 'fcm', 'active', 'granted', true], '"Seus dispositivos": Android FCM, ativo, permissão concedida, canal disponível');
const r2 = await reg('ana', IA, tok('a1'));
eq([r2.body.deviceId, r2.body.binding, (await list('ana')).length], [devA, bindA, 1], 'repetir o MESMO registro: idempotente (mesma instalação, mesma associação, sem duplicar)');
const r3 = await reg('ana', IA, tok('a2'));
eq([r3.body.deviceId, r3.body.binding, (await row(devA)).endpoint], [devA, bindA, tok('a2')], 'rotação do token (onNewToken): mesma instalação e associação; o token antigo deixa de ser usado');
eq((await reg('ana', IA, 'curto', {})).status, 400, 'token fora do formato: 400');
eq((await call('ana', 'POST', '/devices/fcm/register', { installId: IA, token: tok('x'), permission: 'granted' })).status, 400, 'sem o contador de ordem (seq): 400');
// a WebView já tinha Web Push com o mesmo installId: vira UM canal por instalação (evita aviso duplicado no mesmo aparelho)
await call('ana', 'POST', '/push/subscribe', { endpoint: 'https://fcm.googleapis.com/fcm/send/wv-ana', keys: { p256dh: 'p'.repeat(30), auth: 'a'.repeat(12) }, installId: 'install-android-ana-2', platform: 'android', permission: 'granted' });
const r4 = await reg('ana', 'install-android-ana-2', tok('a3'));
const ana2 = (await list('ana')).filter((d) => d.id === r4.body.deviceId);
eq([ana2.length, ana2[0].channel, (await list('ana')).filter((d) => d.channel === 'webpush').length], [1, 'fcm', 0], 'Web Push antigo da WebView na mesma instalação: substituído pelo FCM (sem aviso duplicado)');
await call('ana', 'DELETE', `/devices/${r4.body.deviceId}`);

// ================= 2. requisição HTTP v1, sucesso, conteúdo genérico =================
seen.length = 0;
await eng!.publish({ type: 'support_new', dedupeKey: 'fcm:ok', recipients: [ids.ana] });
await drain();
const nidOk = await nidOf('fcm:ok');
eq(seen.length, 1, 'um envio para a instalação Android');
const m = seen[0];
eq(m.path, `/v1/projects/${PROJECT}/messages:send`, 'endpoint HTTP v1: /v1/projects/<projeto>/messages:send');
eq(m.auth, `Bearer ${FAKE_OAUTH}`, 'Authorization: Bearer <token OAuth> (fictício no teste)');
eq([m.body.message.token, 'notification' in m.body.message, m.body.message.android.priority], [tok('a2'), false, 'NORMAL'], 'mensagem SÓ DE DADOS (o app monta a notificação); P2 com prioridade NORMAL');
eq([m.body.message.data.nid, m.body.message.data.bind, m.body.message.data.kind, m.body.message.data.prio], [nidOk, bindA, 'engine', '2'], 'dados: id da notificação, associação atual, tipo e prioridade');
ok(/^\d+s$/.test(m.body.message.android.ttl) && Number(m.body.message.android.ttl.slice(0, -1)) <= 12 * 3600, `ttl = tempo restante do prazo de entrega (${m.body.message.android.ttl})`);
ok(Object.values(m.body.message.data).every((v) => typeof v === 'string'), 'todos os valores de dados são strings (exigência do FCM)');
ok(!/ana|bia|@|http/i.test(JSON.stringify(m.body.message.data)), 'sem nome, e-mail ou URL no payload');
eq((await db.query<any>("select outcome from notification_outbox where notification_id = $1 and channel = 'webpush'", [nidOk]))[0].outcome, 'total', 'resultado: provedor aceitou (total)');
eq((await list('ana'))[0].summary, 'provider_accepted', '"provedor aceitou" (≠ aparelho confirmou)');
seen.length = 0;
await eng!.publish({ type: 'test_event', dedupeKey: 'fcm:p1', recipients: [ids.ana], priority: 1 });
await drain();
eq(seen[0]?.body.message.android.priority, 'HIGH', 'P1 (urgente): prioridade ALTA');

// ================= 3. entrega parcial, Retry-After, token encerrado, retentativa independente =================
await db.query('delete from push_subscriptions');
const dOk = (await reg('ana', 'install-p-ok-1', tok('ok'))).body.deviceId;
const dTmp = (await reg('ana', 'install-p-tmp-1', tok('tmp'))).body.deviceId;
const dGone = (await reg('ana', 'install-p-gone-1', tok('gone'))).body.deviceId;
script.set(tok('tmp'), () => ({ status: 503, body: { error: { status: 'UNAVAILABLE' } }, headers: { 'retry-after': '120' } }));
script.set(tok('gone'), () => err(404, 'UNREGISTERED', 'NOT_FOUND'));
seen.length = 0;
await eng!.publish({ type: 'support_new', dedupeKey: 'fcm:parc', recipients: [ids.ana] });
await eng!.processBatch();
const nidP = await nidOf('fcm:parc');
const ob = (await db.query<any>("select status, extract(epoch from (next_attempt_at - now()))::float8 as wait from notification_outbox where notification_id = $1 and channel = 'webpush'", [nidP]))[0];
eq(ob.status, 'retry', 'uma aceita + uma temporária: a fila NÃO fecha como enviada');
ok(ob.wait >= 115, `Retry-After: 120 respeitado (próxima tentativa em ${Math.round(ob.wait)} s, nunca antes)`);
eq([(await row(dGone)).state, (await row(dOk)).state], ['expired', 'active'], 'UNREGISTERED: só aquela instalação expira');
seen.length = 0;
script.set(tok('tmp'), () => ({ status: 200, body: {} }));
await drain();
eq(seen.map((s) => s.body.message.token), [tok('tmp')], 'retentativa só da temporária (a aceita não é reenviada; a encerrada não é tentada)');
eq((await db.query<any>("select outcome from notification_outbox where notification_id = $1 and channel = 'webpush'", [nidP]))[0].outcome, 'partial', 'resultado agregado: ENTREGA PARCIAL');

// ================= 4. payload inválido não revoga; token inválido só depois de 3; autenticação; limite =================
await db.query('delete from push_subscriptions');
const dPay = (await reg('ana', 'install-pay-0001', tok('pay'))).body.deviceId;
script.set(tok('pay'), () => err(400, 'INVALID_ARGUMENT', 'INVALID_ARGUMENT'));
await eng!.publish({ type: 'support_new', dedupeKey: 'fcm:pay1', recipients: [ids.ana] });
await eng!.publish({ type: 'support_new', dedupeKey: 'fcm:pay2', recipients: [ids.ana] });
await eng!.publish({ type: 'support_new', dedupeKey: 'fcm:pay3', recipients: [ids.ana] });
await drain();
eq([(await row(dPay)).state, (await row(dPay)).failures], ['active', 0], 'INVALID_ARGUMENT (payload) 3 vezes: a inscrição VÁLIDA continua ativa e sem falhas contadas');
eq((await db.query<any>("select status from notification_outbox where notification_id = $1 and channel = 'webpush'", [await nidOf('fcm:pay1')]))[0].status, 'failed', '...e aquele envio falha de vez (repetir o mesmo payload não adianta)');
script.set(tok('pay'), () => err(400, 'INVALID_ARGUMENT', 'INVALID_ARGUMENT', [{ '@type': 'type.googleapis.com/google.rpc.BadRequest', fieldViolations: [{ field: 'message.token' }] }]));
for (const k of ['t1', 't2']) await eng!.publish({ type: 'support_new', dedupeKey: `fcm:${k}`, recipients: [ids.ana] });
await drain();
eq([(await row(dPay)).state, (await row(dPay)).failures], ['active', 2], 'token apontado como inválido 2 vezes: ainda ativa (pode ser erro passageiro)');
await eng!.publish({ type: 'support_new', dedupeKey: 'fcm:t3', recipients: [ids.ana] });
await drain();
eq((await row(dPay)).state, 'expired', '3ª recusa seguida do token: a instalação expira');
script.clear();
// autenticação
await db.query('delete from push_subscriptions');
const dAu1 = (await reg('ana', 'install-au-00001', tok('au1'))).body.deviceId;
await reg('ana', 'install-au-00002', tok('au2'));
script.set(tok('au1'), () => ({ status: 401, body: { error: { status: 'UNAUTHENTICATED' } } }));
script.set(tok('au2'), () => ({ status: 401, body: { error: { status: 'UNAUTHENTICATED' } } }));
seen.length = 0;
invalidated = 0;
await eng!.publish({ type: 'support_new', dedupeKey: 'fcm:auth', recipients: [ids.ana] });
await eng!.processBatch();
eq([seen.length, invalidated, (await row(dAu1)).state], [1, 1, 'active'], 'falha de autenticação: para o lote na 1ª recusa, descarta o token OAuth e NÃO culpa o aparelho');
eq((await db.query<any>("select status from notification_outbox where notification_id = $1 and channel = 'webpush'", [await nidOf('fcm:auth')]))[0].status, 'retry', '...e a entrega volta para a fila (temporária)');
// sem credencial (provedor de token falha): nenhuma chamada de envio
authFails = true;
seen.length = 0;
await db.query("update notification_outbox set next_attempt_at = now() - interval '1 second' where status = 'retry'");
await eng!.processBatch();
eq(seen.length, 0, 'sem credencial válida: ZERO chamadas de envio ao provedor');
authFails = false;
script.clear();
await drain();
// limite (429) com Retry-After
await db.query('delete from push_subscriptions');
await reg('ana', 'install-rl-00001', tok('rl'));
script.set(tok('rl'), () => ({ ...err(429, 'QUOTA_EXCEEDED', 'RESOURCE_EXHAUSTED'), headers: { 'retry-after': '300' } }));
await eng!.publish({ type: 'support_new', dedupeKey: 'fcm:rl', recipients: [ids.ana] });
await eng!.processBatch();
const rl = (await db.query<any>("select o.status, extract(epoch from (o.next_attempt_at - now()))::float8 as wait, a.last_error from notification_outbox o join notification_push_attempts a on a.outbox_id = o.id where o.notification_id = $1 and o.channel = 'webpush'", [await nidOf('fcm:rl')]))[0];
ok(rl.status === 'retry' && rl.wait >= 295 && rl.last_error === 'rate_limited', `limite de requisições: temporária, espera o Retry-After (${Math.round(rl.wait)} s)`);
// rede caída / tempo esgotado
script.clear();
await db.query('delete from push_subscriptions');
const dNet = (await reg('ana', 'install-net-0001', tok('net'))).body.deviceId;
const netAdapter = new FcmAdapter({ projectId: PROJECT, auth: fakeAuth, transport: async () => Promise.reject(Object.assign(new Error('ECONNRESET'), { name: 'TypeError' })) });
eq((await netAdapter.send(db, [{ ...(await db.query<any>('select * from push_subscriptions where id = $1', [dNet]))[0] }], { title: 't', body: 'b', tag: 'n:1', kind: 'engine', nid: 'x1' }))[0], { id: dNet, result: 'temporary', detail: 'network' }, 'erro de rede: temporária');
// expiração: prazo de entrega vencido não chama o provedor
seen.length = 0;
eq((await fcm.send(db, [(await db.query<any>('select * from push_subscriptions where id = $1', [dNet]))[0]], { title: 't', body: 'b', tag: 'n:1', kind: 'engine', nid: 'x1', expiresAt: new Date(Date.now() - 1000).toISOString() }))[0].result, 'skipped', 'prazo de entrega vencido: não envia');
eq(seen.length, 0, '...nenhuma chamada');

// ================= 5. troca de conta, associação, mensagem atrasada, registro atrasado =================
await db.query('delete from push_subscriptions');
const IS = 'install-shared-0001';
const ra = await reg('ana', IS, tok('shared'));
const bindAna = ra.body.binding;
const staleSeq = seq++; // registro da ana que vai chegar ATRASADO
const rb = await reg('bia', IS, tok('shared'));
eq([rb.body.deviceId, rb.body.binding !== bindAna], [ra.body.deviceId, true], 'troca de conta no aparelho: a mesma instalação passa para a bia com associação NOVA');
eq([(await list('ana')).length, (await list('bia')).length], [0, 1], 'a conta anterior perde o aparelho');
eq((await status('ana', IS, bindAna)).body.bound, false, 'a associação da conta anterior não vale mais (o app descarta avisos dela)');
eq((await status('bia', IS, rb.body.binding)).body.bound, true, 'a associação atual vale');
const late = await call('ana', 'POST', '/devices/fcm/register', { installId: IS, token: tok('shared'), permission: 'granted', seq: staleSeq });
eq([late.status, (await row(ra.body.deviceId)).user_id], [412, ids.bia], 'registro ATRASADO da conta anterior (sessão ainda válida): recusado, NÃO restaura o vínculo anterior');
seen.length = 0;
await eng!.publish({ type: 'support_new', dedupeKey: 'fcm:sw', recipients: [ids.ana] });
await drain();
eq(seen.length, 0, 'a conta anterior não envia mais nada para o aparelho');
seen.length = 0;
await eng!.publish({ type: 'support_new', dedupeKey: 'fcm:sw-b', recipients: [ids.bia] });
await drain();
eq(seen[0]?.body.message.data.bind, rb.body.binding, 'a conta atual recebe, com a associação atual');

// ================= 6. logout / sessão expirada / reinstalação =================
const sB = sessions.bia;
await db.query('delete from sessions where token_hash = $1', [sB]);
eq(await db.query<any>('select 1 from push_subscriptions where id = $1', [rb.body.deviceId]).then((x) => x.length), 0, 'sair / sessão expirada: a instalação FCM some junto (FK da sessão)');
eq((await status('bia', IS, rb.body.binding)).status, 401, 'com a sessão encerrada, a consulta da associação falha (o app limpa tudo)');
await newSession('bia');
const rb2 = await reg('bia', IS, tok('shared'));
ok(rb2.body.binding !== rb.body.binding, 'novo login: nova associação (os avisos da sessão anterior são descartados)');
const rein = await reg('bia', 'install-reinstalado-1', tok('reinst'));
eq([(await list('bia')).length, rein.body.deviceId !== rb2.body.deviceId], [2, true], 'reinstalação (installId e token novos): outra instalação');
script.set(tok('shared'), () => err(404, 'UNREGISTERED', 'NOT_FOUND'));
await eng!.publish({ type: 'support_new', dedupeKey: 'fcm:rein', recipients: [ids.bia] });
await drain();
eq((await row(rb2.body.deviceId)).state, 'expired', '...e a antiga expira quando o provedor diz que o token não existe mais');
script.clear();

// ================= 7. revogação remota sem recriação silenciosa =================
await db.query('delete from push_subscriptions');
const IR = 'install-revoke-001';
const rv = await reg('ana', IR, tok('rev'));
eq((await call('bia', 'DELETE', `/devices/${rv.body.deviceId}`)).status, 404, 'revogar instalação de outra conta: 404');
eq((await call('ana', 'DELETE', `/devices/${rv.body.deviceId}`)).status, 200, 'o dono revoga');
eq((await status('ana', IR, rv.body.binding)).body.bound, false, 'associação revogada (o app limpa as notificações ao conferir)');
const again = await reg('ana', IR, tok('rev'));
eq(again.status, 409, 'o app reabre na MESMA sessão: NÃO recria a inscrição revogada em silêncio');
eq((await list('ana')).length, 0, '...nada foi gravado');
const reauth = await reg('ana', IR, tok('rev'), { reauthorize: true });
eq([reauth.status, reauth.body.binding !== rv.body.binding], [200, true], 'gesto explícito da pessoa no aparelho (reauthorize): volta, com associação nova');
await call('ana', 'DELETE', `/devices/${reauth.body.deviceId}`);
await newSession('ana');
eq((await reg('ana', IR, tok('rev'))).status, 200, 'novo login (nova sessão) também é autorização nova');

// ================= 8. teste de instalação pelo dono (canal real com transporte local) =================
const dT = (await list('ana'))[0].id;
seen.length = 0;
const t = await call('ana', 'POST', `/devices/${dT}/test`, {});
eq([t.status, t.body.result, t.body.simulated], [200, 'accepted', false], 'teste pedido pelo dono: executado pelo adaptador FCM (aqui contra o servidor local)');
eq([seen[0].body.message.data.kind, !!seen[0].body.message.data.rid, seen[0].body.message.data.did, seen[0].body.message.android.priority], ['test', true, dT, 'HIGH'], 'teste leva recibo (did/rid) e prioridade alta (a pessoa está esperando)');
eq((await call('bia', 'POST', `/devices/${dT}/test`, {})).status, 404, 'outra conta não testa o aparelho alheio');
const rid = seen[0].body.message.data.rid;
eq((await call('ana', 'POST', `/devices/${dT}/received`, { rid })).body.confirmed, true, 'recibo do aparelho: "confirmado pelo aparelho"');
eq((await list('ana'))[0].summary, 'client_confirmed', 'estado honesto: confirmado só com o recibo');

// ================= 9. resposta do suporte (aviso direto, sem fila) =================
seen.length = 0;
fg.add(IR);
eq(await eng!.deliverDirectFcm(ids.ana, { title: 'Suporte do Resenha respondeu', body: 'Você tem uma resposta nova no seu chamado.', tag: 'support:abc', kind: 'support', sid: 'abc', priority: 2 }), 0, 'resposta do suporte com o app em primeiro plano NESTE aparelho: não duplica (o Socket.IO já mostrou)');
fg.clear();
eq(await eng!.deliverDirectFcm(ids.ana, { title: 'Suporte do Resenha respondeu', body: 'Você tem uma resposta nova no seu chamado.', tag: 'support:abc', kind: 'support', sid: 'abc', priority: 2 }), 1, 'resposta do suporte: aviso FCM com o id do chamado');
eq([seen[0].body.message.data.sid, seen[0].body.message.data.kind, 'nid' in seen[0].body.message.data], ['abc', 'support', false], '...só o id do chamado (sid), sem assunto nem texto');

// ================= 10. FCM desligado (flag) / sem credenciais / motor desligado =================
eq(fcmReady({ enabled: false, projectId: PROJECT, credentialsFile: '/tmp/x.json' }), false, 'flag FCM desligada: o FCM real não é ligado');
eq(fcmReady({ enabled: true, projectId: PROJECT, credentialsFile: null }), false, 'sem GOOGLE_APPLICATION_CREDENTIALS: não é ligado');
eq(fcmReady({ enabled: true, projectId: PROJECT, credentialsFile: '/nao/existe/conta.json' }), false, 'arquivo de credenciais inexistente: não é ligado');
eq(fcmReady({ enabled: true, projectId: null, credentialsFile: '/tmp' }), false, 'sem FCM_PROJECT_ID: não é ligado');
fcmFor = null;
eng = mkEngine(); // padrão do servidor sem as variáveis: canal fcm "não implementado"
seen.length = 0;
const off = await reg('ana', 'install-off-00001', tok('off'));
eq((await call('ana', 'GET', '/devices/fcm/config')).body.enabled, false, 'FCM desligado: o app é avisado ANTES de gerar token (não fala com o Google)');
eq([off.status, off.body.enabled, (await db.query<any>("select 1 from push_subscriptions where install_id = 'install-off-00001'")).length], [200, false, 0], 'FCM desligado: o registro responde enabled:false e NADA é gravado');
await eng.publish({ type: 'support_new', dedupeKey: 'fcm:off', recipients: [ids.ana] });
await drain();
eq(seen.length, 0, 'FCM desligado: ZERO chamadas de envio, mesmo com instalação Android já gravada');
eq((await db.query<any>("select a.status, a.last_error from notification_push_attempts a join notification_outbox o on o.id = a.outbox_id where o.notification_id = $1", [await nidOf('fcm:off')]))[0], { status: 'skipped', last_error: 'channel_not_implemented' }, '...registrado como "não tentado" (nunca como aceito)');
eq(await eng.deliverDirectFcm(ids.ana, { title: 'x', body: 'y', tag: 'support:z', kind: 'support', sid: 'z' }), 0, 'aviso direto com o FCM desligado: não envia');
eq(eng.fcmHealth().available, false, 'diagnóstico: FCM indisponível');
engineOn = false;
eq([(await reg('ana', IR, tok('rev'))).status, (await call('ana', 'POST', '/devices/fcm/status', { installId: IR, binding: 'x'.repeat(20) })).status], [404, 404], 'motor desligado: rotas FCM respondem 404');
engineOn = true;

// ================= 11. sem segredos em respostas e logs =================
const allWire = wire.join('\n');
ok(!/fcm-token-ficticio|oauth-ficticio/.test(allWire), 'nenhuma resposta da API contém token de aparelho ou OAuth');
const leaked = logged.filter((l) => !l.startsWith('✓') && /fcm-token-ficticio|oauth-ficticio|Bearer /.test(l));
if (leaked.length) console.error('vazou:', leaked.length, 'linha(s)');
ok(!leaked.length, 'nenhum log contém token de aparelho, OAuth ou cabeçalho de autorização');
ok(JSON.stringify(fcm.stats).length < 600 && !/token-ficticio/.test(JSON.stringify(fcm.stats)), 'diagnóstico do adaptador: só contagens por classe');

http.close();
fcmHttp.close();
await db.close();
console.log(`\nOK: ${n} verificações do FCM (N4.2), tudo simulado localmente`);
process.exit(0);
