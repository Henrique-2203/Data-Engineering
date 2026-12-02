// Dispositivos e entrega multiplataforma (N4.1): identidade de instalação, ciclo de vida (login, sair, troca de conta, renovação, revogação,
// expiração, sessão), adaptadores por canal (Web Push, FCM SIMULADO, não implementados), presença por aparelho, entrega parcial, teste
// autorizado, limites e ausência de segredos. API real em processo (Express + PGlite temporário). Uso: node --import tsx e2e/devices.ts
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tempDir } from './_tmp.mjs';

process.env.DATA_DIR = tempDir('resenha-devices-');
process.env.NODE_ENV = 'test';
process.env.PUSH_TEST_OUTBOX = '1';
const express = (await import('express')).default;
const { createDb } = await import('../server/src/db.ts');
const { NotificationEngine } = await import('../server/src/notifications/engine.ts');
const { deviceRoutes } = await import('../server/src/notifications/devices.ts');
const { registerPushRoutes } = await import('../server/src/push.ts');
const { HttpError } = await import('../server/src/http.ts');

let n = 0;
const eq = (a: unknown, b: unknown, m: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`FALHOU: ${m}\n  esperado ${JSON.stringify(b)}\n  veio     ${JSON.stringify(a)}`);
  n++;
  console.log(`✓ ${m}`);
};
const ok = (c: unknown, m: string) => eq(!!c, true, m);

const db = await createDb();
const mk = async (u: string) => {
  const id = randomUUID();
  await db.query("insert into users (id, username, display_name, password_hash, avatar_color) values ($1, $2, $2, 'x', '#fff')", [id, u]);
  return id;
};
const ids = { ana: await mk('ana'), bia: await mk('bia'), caio: await mk('caio') };
const sessions: Record<string, string> = {};
const newSession = async (user: keyof typeof ids, label = user) => {
  const h = `sess-${label}-${randomUUID().slice(0, 8)}`;
  await db.query("insert into sessions (token_hash, user_id, device) values ($1, $2, 'teste')", [h, ids[user]]);
  sessions[label] = h;
  return h;
};
await newSession('ana');
await newSession('bia');
await newSession('caio');
let staff = ['ana'];

// presença controlada pelo teste: (installId -> primeiro plano?)
const fg = new Set<string>();
const conn = new Set<string>();
const emitted: { to: string; ev: string }[] = [];
const rt: any = {
  emitUser: (to: string, ev: string) => emitted.push({ to, ev }),
  isActive: () => fg.size > 0,
  presence: { isDeviceForeground: (_u: string, i: string) => fg.has(i), isDeviceConnected: (_u: string, i: string) => conn.has(i) },
};
const sentLog: { subs: string[]; tag: string; nid?: string; priority?: number }[] = [];
let plan: Record<string, 'accepted' | 'temporary' | 'permanent'> = {};
const pushSender: any = async (_db: unknown, subs: { id: string }[], msg: any) => {
  sentLog.push({ subs: subs.map((s) => s.id), tag: msg.tag, nid: msg.nid, priority: msg.priority });
  const results = subs.map((s) => ({ id: s.id, result: plan[s.id] ?? ('accepted' as const) }));
  const c = (r: string) => results.filter((x) => x.result === r).length;
  return { total: subs.length, accepted: c('accepted'), temporary: c('temporary'), permanent: c('permanent'), results };
};
const mkEngine = () => new NotificationEngine(db, { isAdmin: (u) => staff.includes(u), adminUsernames: () => staff, testOutbox: false, autoKick: false, maxAttempts: 3, rt, pushSender, simulateFcm: true, adapters: { socket: async () => ({ result: 'emitted' as const }) } });
let eng: InstanceType<typeof NotificationEngine> | null = mkEngine();
let engineOn = true;

const app = express();
app.use(express.json());
const r = express.Router();
const auth = async (req: any, _res: any, next: any) => {
  const name = req.headers['x-user'];
  if (!name) return next(new HttpError(401, 'Não autenticado.'));
  const [u] = await db.query<{ id: string; username: string }>('select id, username from users where username = $1', [String(name)]);
  req.user = u;
  req.sessionHash = req.headers['x-session'] ? String(req.headers['x-session']) : sessions[String(name)];
  next();
};
registerPushRoutes(r, db, auth as any);
r.use(deviceRoutes({ db, auth: auth as any, rt, engine: () => (engineOn ? eng : null) }));
app.use('/api', r);
app.use((err: any, _req: any, res: any, _next: any) => res.status(err instanceof HttpError ? err.status : 500).json({ error: err.message }));
const http = createServer(app);
await new Promise<void>((res) => http.listen(0, res));
const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}/api`;
const call = async (who: string | null, method: string, path: string, body?: unknown, session?: string) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { 'x-user': who } : {}), ...(session ? { 'x-session': session } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as any };
};
const cnt = async (sql: string, p: unknown[] = []) => (await db.query<{ n: number }>(`select count(*)::int as n from ${sql}`, p))[0].n;
const ep = (x: string) => `https://fcm.googleapis.com/fcm/send/${x}`;
const keys = { p256dh: 'p'.repeat(30), auth: 'a'.repeat(12) };
const sub = (who: string, x: string, extra: object = {}, session?: string) => call(who, 'POST', '/push/subscribe', { endpoint: ep(x), keys, ...extra }, session);
const list = async (who: string, installId?: string) => (await call(who, 'GET', `/devices${installId ? `?installId=${installId}` : ''}`)).body.devices as any[];
const drain = async () => {
  for (let g = 0; g < 8; g++) {
    await db.query("update notification_outbox set next_attempt_at = now() - interval '1 second' where status = 'retry'");
    if ((await eng!.processBatch()) === 0) break;
  }
};
const publish = (type: 'signup_new' | 'support_new', key: string, to = ids.ana) => eng!.publish({ type, dedupeKey: key, recipients: [to] });
const uncoalesce = () => db.query("update notifications set created_at = created_at - interval '3 hours' where group_key is not null");
const nidOf = async (key: string) => (await db.query<{ id: string }>('select n.id from notifications n join notification_events e on e.id = n.event_id where e.dedupe_key = $1', [key]))[0]?.id;

// ============ 1. dois dispositivos da mesma conta; identidade sem hardware; sem segredos ============
const A = 'install-ana-aaaaaaaa';
const B = 'install-ana-bbbbbbbb';
let r1 = await sub('ana', 'wp-a', { installId: A, name: 'Celular da Ana', platform: 'web', permission: 'granted' });
await sub('ana', 'wp-b', { installId: B, platform: 'web', permission: 'granted' });
let devs = await list('ana', A);
eq([devs.length, devs.map((d) => d.current)], [2, [true, false]], 'dois dispositivos da mesma conta, com o aparelho atual identificado pelo installId');
eq([devs[0].name, devs[0].platform, devs[0].channel, devs[0].state, devs[0].permission], ['Celular da Ana', 'web', 'webpush', 'active', 'granted'], 'nome, plataforma, canal, estado e permissão reportada');
ok(devs[1].name && devs[1].name.length <= 40, 'sem nome informado: nome padrão derivado do navegador (sem identificador de hardware)');
const wire1 = JSON.stringify(devs) + JSON.stringify(r1.body);
ok(!/fcm\.googleapis|wp-a|wp-b|p256dh|"auth"|endpoint|token/i.test(wire1), 'a listagem NÃO expõe endpoint, chaves nem tokens');
ok(Object.keys(devs[0]).every((k) => !['endpoint', 'p256dh', 'auth', 'session_hash', 'sessionHash'].includes(k)), 'nem campos de credencial ou de sessão');
eq((await call('ana', 'POST', '/push/subscribe', { endpoint: ep('x'), keys, installId: 'curto' })).status, 400, 'installId inválido: 400');
eq((await call(null, 'GET', '/devices')).status, 401, 'sem login: 401');

// ============ 2. renomear, renovação de inscrição, compatibilidade com inscrições antigas ============
const idA = devs[0].id;
eq((await call('ana', 'PATCH', `/devices/${idA}`, { name: 'Pixel da Ana' })).status, 200, 'o dono renomeia');
eq([(await call('bia', 'PATCH', `/devices/${idA}`, { name: 'roubado' })).status, (await call('ana', 'PATCH', `/devices/${idA}`, { name: '' })).status, (await call('ana', 'PATCH', `/devices/${idA}`, { name: 'x'.repeat(41) })).status], [404, 400, 400], 'outra conta: 404; nome vazio ou grande: 400');
const renew = await sub('ana', 'wp-a-novo', { installId: A, permission: 'granted' });
devs = await list('ana', A);
eq([devs.length, renew.body.deviceId, devs[0].name], [2, idA, 'Pixel da Ana'], 'renovação (endpoint novo, mesmo installId): MESMA instalação, nome preservado, sem duplicar');
await db.query("insert into push_subscriptions (id, user_id, endpoint, p256dh, auth) values ('legado-1', $1, $2, 'p', 'a')", [ids.ana, ep('legado')]);
const old = (await list('ana')).find((d) => d.id === 'legado-1');
eq([old.platform, old.channel, old.permission, old.state, old.summary], ['web', 'webpush', 'unknown', 'active', 'unknown'], 'inscrição ANTIGA (sem installId): continua válida e aparece como web/webpush, estado desconhecido');
const k1 = (await call('ana', 'GET', '/push/key')).body.key;
eq((await call('bia', 'GET', '/push/key')).body.key, k1, 'a chave VAPID não foi rotacionada (inscrições existentes continuam valendo)');

// ============ 3. troca de conta no mesmo aparelho ============
const sw = await sub('bia', 'wp-b', { installId: 'install-bia-cccccccc', permission: 'granted' });
eq([(await list('ana')).some((d) => d.id === sw.body.deviceId), (await list('bia')).some((d) => d.id === sw.body.deviceId)], [false, true], 'troca de conta: a instalação passa para quem está logado agora (a conta anterior perde)');
sentLog.length = 0;
await publish('signup_new', 'sw:1');
await drain();
ok(!sentLog.flatMap((s) => s.subs).includes(sw.body.deviceId), 'a conta anterior NÃO recebe mais nada naquele aparelho');
// reutilizar o installId de OUTRA conta não toma a instalação dela
await sub('caio', 'wp-caio', { installId: A, permission: 'granted' }, undefined);
devs = await list('ana');
ok(devs.some((d) => d.id === idA), 'installId igual em outra conta NÃO transfere a instalação (só endpoint igual transfere)');
eq((await list('caio')).length, 1, '...e cria uma instalação separada para a outra conta');
await call('caio', 'DELETE', `/devices/${(await list('caio'))[0].id}`);

// ============ 4. sessão encerrada (sair, trocar senha, expirar) apaga a instalação ============
const sBia = await newSession('bia', 'bia2');
const lg = await sub('bia', 'wp-bia-2', { installId: 'install-bia-dddddddd' }, sBia);
eq(await cnt('push_subscriptions where id = $1', [lg.body.deviceId]), 1, '(pré-condição) instalação ligada à sessão');
await db.query('delete from sessions where token_hash = $1', [sBia]);
eq(await cnt('push_subscriptions where id = $1', [lg.body.deviceId]), 0, 'sair/expirar/trocar senha (sessão apagada): a instalação some junto, em qualquer caminho');
await call('bia', 'POST', '/push/unsubscribe', { installId: 'install-bia-cccccccc' });
eq((await list('bia')).length, 0, 'unsubscribe pelo installId remove a PRÓPRIA instalação');

// ============ 5. revogação ============
const idB = (await sub('ana', 'wp-rev', { installId: B, permission: 'granted' })).body.deviceId;
eq((await call('bia', 'DELETE', `/devices/${idB}`)).status, 404, 'revogar a instalação de outra conta: 404');
eq((await call('ana', 'DELETE', `/devices/${idB}`)).status, 200, 'o dono revoga');
sentLog.length = 0;
await publish('signup_new', 'rv:1');
await drain();
ok(!sentLog.flatMap((s) => s.subs).includes(idB), 'instalação revogada não recebe mais');

// ============ 6. entrega parcial entre canais; retentativas só do que falhou ============
await db.query('delete from push_subscriptions');
await sub('ana', 'p1', { installId: 'install-p1-pppppppp', permission: 'granted' });
await sub('ana', 'p2', { installId: 'install-p2-pppppppp', permission: 'granted' });
const [W1, W2] = (await list('ana')).map((d) => d.id);
await db.query("insert into push_subscriptions (id, user_id, endpoint, platform, channel, name, permission) values ('F-ok', $1, 'sim-ok-1', 'android', 'fcm', 'Android (simulado)', 'granted'), ('F-tmp', $1, 'sim-temp-1', 'android', 'fcm', 'Android 2 (simulado)', 'granted'), ('F-gone', $1, 'sim-gone-1', 'android', 'fcm', 'Android 3 (simulado)', 'granted')", [ids.ana]);
plan = { [W2]: 'temporary' };
sentLog.length = 0;
await publish('support_new', 'parc:1');
await drain();
const nid = await nidOf('parc:1');
const att = Object.fromEntries((await db.query<{ subscription_id: string; status: string; attempts: number }>('select a.subscription_id, a.status, a.attempts from notification_push_attempts a join notification_outbox o on o.id = a.outbox_id where o.notification_id = $1 and o.channel = \'webpush\'', [nid])).map((a) => [a.subscription_id, a.status]));
eq(att['F-ok'], 'accepted', 'FCM simulado (sim-ok) aceito: o adaptador SIMULADO executa e registra, sem rede');
eq(att['F-gone'], 'permanent', 'sim-gone: falha permanente');
eq((await db.query<any>("select state from push_subscriptions where id = 'F-gone'"))[0].state, 'expired', 'credencial encerrada (gone): a instalação vira "expirada"');
eq(att[W1], 'accepted', 'Web Push aceito');
eq(sentLog.flatMap((s) => s.subs).filter((x) => x === W1).length, 1, 'a instalação que ACEITOU não é reenviada nas retentativas');
ok(sentLog.flatMap((s) => s.subs).filter((x) => x === W2).length >= 2, 'a que falhou temporariamente é reenviada (retentativa independente)');
eq(att[W2], 'temporary', 'e segue pendente (até esgotar as tentativas)');
const fin = (await db.query<any>("select status, outcome from notification_outbox where notification_id = $1 and channel = 'webpush'", [nid]))[0];
eq(fin.outcome, 'partial', 'resultado agregado: ENTREGA PARCIAL (nunca "enviado" inteiro)');
eq(eng!.fcmSimulator!.sent.every((s) => s.message.tag === `n:${nid}` && s.message.nid === nid), true, 'o id estável da notificação vai em todos os canais (tag e nid)');
eq(eng!.adapters.available('fcm'), false, 'FCM simulado NÃO conta como canal disponível ao usuário');

// canal sem adaptador real nunca afirma sucesso
await db.query('delete from push_subscriptions');
await db.query("insert into push_subscriptions (id, user_id, endpoint, platform, channel, name, permission) values ('E1', $1, 'qualquer-coisa', 'windows', 'electron', 'Windows', 'granted')", [ids.ana]);
await publish('support_new', 'nonimpl:1');
await drain();
const ni = (await db.query<any>("select o.outcome, o.status, a.status as att from notification_outbox o left join notification_push_attempts a on a.outbox_id = o.id where o.notification_id = $1 and o.channel = 'webpush'", [await nidOf('nonimpl:1')]))[0];
eq([ni.att, ni.outcome === 'total'], ['skipped', false], 'canal NÃO implementado (electron): "não tentado", nunca aceito');

// ============ 7. presença POR APARELHO e deduplicação ============
await db.query('delete from push_subscriptions');
plan = {};
const PC = 'install-pc-pppppppp';
const PH = 'install-ph-pppppppp';
await sub('ana', 'pc', { installId: PC, permission: 'granted' });
await sub('ana', 'phone', { installId: PH, permission: 'granted' });
await db.query("insert into push_subscriptions (id, user_id, endpoint, p256dh, auth, name) values ('legado-2', $1, $2, 'p', 'a', 'legado')", [ids.ana, ep('legado-2')]);
const [dPC, dPH] = (await list('ana')).filter((d) => d.id !== 'legado-2').map((d) => d.id);
fg.add(PC);
conn.add(PC);
sentLog.length = 0;
await uncoalesce();
await publish('signup_new', 'pres:p3');
await drain();
const toP3 = sentLog.flatMap((s) => s.subs).sort();
eq(toP3, [dPH, 'legado-2'].sort(), 'P3: o computador com o app aberto NÃO recebe (já mostra), mas o celular e a inscrição antiga RECEBEM (atividade no computador não cala o celular)');
eq((await db.query<any>('select a.status from notification_push_attempts a join notification_outbox o on o.id = a.outbox_id where a.subscription_id = $1 and o.notification_id = $2', [dPC, await nidOf('pres:p3')]))[0].status, 'skipped', 'o aparelho em primeiro plano fica registrado como "não tentado" (não como sucesso)');
sentLog.length = 0;
await publish('support_new', 'pres:p2');
await drain();
eq(sentLog.flatMap((s) => s.subs).sort(), [dPC, dPH, 'legado-2'].sort(), 'P2 (importante): NUNCA suprimido por presença, vai para todos');
const p2id = await nidOf('pres:p2');
ok(sentLog.every((s) => s.tag === `n:${p2id}` && s.nid === p2id), 'mesma tag e id estável: o aparelho substitui em vez de mostrar duas vezes (sem prometer exactly-once)');
fg.clear();
conn.clear();
sentLog.length = 0;
await uncoalesce();
await publish('signup_new', 'pres:none');
await drain();
eq(sentLog.flatMap((s) => s.subs).length, 3, 'nenhum aparelho em primeiro plano: todos recebem o P3');

// ============ 8. permissões administrativas ============
await call('ana', 'GET', '/devices');
sentLog.length = 0;
staff = []; // a equipe perdeu o privilégio ANTES da entrega
await publish('support_new', 'adm:rev');
await drain();
eq(sentLog.length, 0, 'privilégio revogado: nada é enviado a nenhuma instalação (conferido na entrega)');
staff = ['ana'];
await sub('bia', 'wp-bia-3', { installId: 'install-bia-eeeeeeee', permission: 'granted' });
await eng!.publish({ type: 'support_new', dedupeKey: 'adm:bia', recipients: [ids.bia] });
await drain();
eq(sentLog.filter((s) => s.subs.some((x) => x.length)).length, 0, 'conta comum (não é da equipe) não recebe notificação administrativa nas suas instalações');
await call('bia', 'DELETE', `/devices/${(await list('bia'))[0].id}`);

// ============ 9. estados honestos (inscrito / permissão / provedor aceitou / confirmou / falhas / expirado) ============
await db.query('delete from push_subscriptions');
await sub('ana', 'st', { installId: 'install-st-ssssssss', permission: 'granted' });
const idS = (await list('ana'))[0].id;
eq((await list('ana'))[0].summary, 'subscribed', 'inscrito, permissão concedida, sem tentativa: "inscrito"');
await call('ana', 'POST', '/devices/report', { installId: 'install-st-ssssssss', permission: 'denied' });
eq((await list('ana'))[0].summary, 'permission_denied', 'permissão negada reportada pelo aparelho');
eq((await call('bia', 'POST', '/devices/report', { installId: 'install-st-ssssssss', permission: 'granted' })).body.updated, 0, 'outra conta não altera a permissão da instalação alheia');
await call('ana', 'POST', '/devices/report', { installId: 'install-st-ssssssss', permission: 'granted' });
await publish('support_new', 'st:1');
await drain();
eq((await list('ana'))[0].summary, 'provider_accepted', 'depois da entrega: "provedor aceitou" (≠ confirmado pelo aparelho)');
plan = { [idS]: 'temporary' };
await publish('support_new', 'st:2');
await drain();
eq((await list('ana'))[0].summary, 'temporary_failure', 'falha temporária');
plan = { [idS]: 'permanent' };
await publish('support_new', 'st:3');
await drain();
eq((await list('ana'))[0].summary, 'permanent_failure', 'falha permanente');
plan = {};
await db.query("update push_subscriptions set state = 'expired', expired_at = now() where id = $1", [idS]);
eq((await list('ana'))[0].summary, 'expired', 'inscrição expirada');
sentLog.length = 0;
await publish('support_new', 'st:4');
await drain();
eq(sentLog.length, 0, 'expirada: não recebe');
await sub('ana', 'st-novo', { installId: 'install-st-ssssssss', permission: 'granted' });
const re = (await list('ana'))[0];
eq([re.id, re.state], [idS, 'active'], 'o aparelho se reinscreve ao abrir o app: a MESMA instalação volta a ativa');

// ============ 10. teste de notificação: só o dono, só esta instalação, limites, recibo honesto ============
const outbox0 = (await (await fetch(base + '/push/test-outbox').catch(() => ({ json: async () => ({ items: [] }) }))).json()).items?.length ?? 0;
const t1 = await call('ana', 'POST', `/devices/${idS}/test`, {});
eq([t1.status, t1.body.result, t1.body.simulated], [200, 'accepted', true], 'o dono pede o teste: resultado marcado como SIMULADO no laboratório');
ok(/SIMULADO/.test(t1.body.message) && !/apareceu\b.*confirmado/i.test(t1.body.message), 'a mensagem diz que é simulado (nunca promete que apareceu)');
eq((await list('ana'))[0].summary, 'provider_accepted', 'após o teste: "provedor aceitou", ainda NÃO "confirmado"');
const rid = (await db.query<any>('select test_rid from push_subscriptions where id = $1', [idS]))[0].test_rid;
eq([(await call('bia', 'POST', `/devices/${idS}/test`, {})).status, (await call('bia', 'POST', `/devices/${idS}/received`, { rid })).status], [404, 404], 'outra conta: nem testa nem confirma a instalação alheia');
eq((await call('ana', 'POST', `/devices/${idS}/received`, { rid: 'recibo-errado-123' })).body.confirmed, false, 'recibo errado não confirma');
eq((await call('ana', 'POST', `/devices/${idS}/received`, { rid })).body.confirmed, true, 'o aparelho confirma com o recibo do teste');
eq((await call('ana', 'POST', `/devices/${idS}/received`, { rid })).status, 200, 'confirmar de novo é idempotente');
eq((await list('ana'))[0].summary, 'client_confirmed', 'agora sim: "confirmado pelo aparelho"');
ok(emitted.some((e) => e.ev === 'devices:changed' && e.to === ids.ana), 'a tela é avisada em tempo real (devices:changed), sem polling');
eq((await call('ana', 'POST', '/devices/nao-existe/test', {})).status, 404, 'instalação inexistente: 404');
await db.query("update push_subscriptions set state = 'expired' where id = $1", [idS]);
eq((await call('ana', 'POST', `/devices/${idS}/test`, {})).status, 409, 'expirada: o teste explica que é preciso renovar (409)');
await db.query("update push_subscriptions set state = 'active' where id = $1", [idS]);
await db.query("insert into push_subscriptions (id, user_id, endpoint, platform, channel, name) values ('EL', $1, 'x-electron', 'windows', 'electron', 'Windows')", [ids.ana]);
eq((await call('ana', 'POST', '/devices/EL/test', {})).status, 409, 'canal não implementado: o teste recusa (409), sem fingir entrega');
await db.query("insert into push_subscriptions (id, user_id, endpoint, platform, channel, name, permission) values ('FS', $1, 'sim-ok-9', 'android', 'fcm', 'Android sim', 'granted')", [ids.ana]);
const tf = await call('ana', 'POST', '/devices/FS/test', {});
eq([tf.status, tf.body.result, tf.body.simulated], [200, 'accepted', true], 'FCM simulado: teste executado pelo simulador e marcado como simulado');
// limite por instalação e por conta
const lim = [];
for (let i = 0; i < 4; i++) lim.push((await call('ana', 'POST', '/devices/FS/test', {})).status);
ok(lim.includes(429), `limite por instalação (3 em 10 min): ${lim}`);
for (let i = 0; i < 8; i++) await call('ana', 'POST', `/devices/${idS}/test`, {});
eq((await call('ana', 'POST', `/devices/${idS}/test`, {})).status, 429, 'limite por conta (6 em 10 min)');
const wireT = JSON.stringify(t1.body) + JSON.stringify(await list('ana')) + JSON.stringify((await call('ana', 'GET', `/devices/${idS}/delivery`)).body);
ok(!/fcm\.googleapis|sim-ok|p256dh|"auth"|endpoint|token/i.test(wireT), 'teste, listagem e estado de entrega: sem segredos');
eq((await call('ana', 'GET', `/devices/${idS}/delivery`)).body.device.attempts7d.accepted >= 1, true, 'estado de entrega traz contagens por resultado (sem ids de notificação)');

// ============ 11. feature flag desligada ============
engineOn = false;
eq([(await call('ana', 'GET', '/devices')).status, (await call('ana', 'POST', `/devices/${idS}/test`, {})).status, (await call('ana', 'DELETE', `/devices/${idS}`)).status], [404, 404, 404], 'motor desligado: as rotas de dispositivos respondem 404');
eq((await sub('ana', 'compat-off', { installId: 'install-off-oooooooo', permission: 'granted' })).status, 200, '...mas /push/subscribe (Web Push existente) continua funcionando');
eq((await call('ana', 'POST', '/push/subscribe', { endpoint: ep('antigo'), keys })).status, 200, 'e um cliente ANTIGO (só endpoint e chaves) também');
engineOn = true;

http.close();
await db.close();
console.log(`\nOK: ${n} verificações dos dispositivos e da entrega multiplataforma`);
process.exit(0);
