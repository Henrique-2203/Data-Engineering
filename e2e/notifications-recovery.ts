// N4.2.1: confiabilidade das notificações e do laboratório. API real em processo (Express + PGlite temporário), FCM com transporte LOCAL e
// OAuth fictício (nada sai para o Google). Cobre: chamado → publicação → central → fila → adaptador FCM; resposta da pessoa; falha
// TEMPORÁRIA de publicação (o chamado é criado mesmo assim) seguida de recuperação sem duplicar; falha persistente identificada como
// "aguardando reconciliação" ou "irrecuperável"; denúncia, cadastro e apoio; preferências; leitura (uma, todas, entre aparelhos, contagem);
// dois aparelhos e "Este aparelho" por instalação + sessão; modo simulado (teste possível, nunca "disponível"); limites de laboratório x
// produção; reinício do servidor; pastas do banco embutido apagadas por fora (diagnóstico e capacidade "indisponível").
// Uso: node --import tsx e2e/notifications-recovery.ts
import { randomUUID } from 'node:crypto';
import { rmdirSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { tempDir } from './_tmp.mjs';

process.env.DATA_DIR = tempDir('resenha-recovery-');
process.env.NODE_ENV = 'test';
process.env.PLATFORM_ADMINS = 'equipe';
process.env.PUSH_TEST_OUTBOX = '1';
delete process.env.RESENHA_LAB;
delete process.env.DATABASE_URL;
const express = (await import('express')).default;
const { createDb, dbStorageFault } = await import('../server/src/db.ts');
const { config } = await import('../server/src/config.ts');
const { NotificationEngine } = await import('../server/src/notifications/engine.ts');
const { setEngine } = await import('../server/src/notifications/hub.ts');
const { FcmAdapter } = await import('../server/src/notifications/fcm.ts');
const { deviceRoutes } = await import('../server/src/notifications/devices.ts');
const { notificationRoutes } = await import('../server/src/notifications/routes.ts');
const { registerSupportRoutes } = await import('../server/src/support.ts');
const { registerPushRoutes } = await import('../server/src/push.ts');
const { storageUsage } = await import('../server/src/access.ts');
const { HttpError } = await import('../server/src/http.ts');

let n = 0;
const eq = (a: unknown, b: unknown, m: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`FALHOU: ${m}\n  esperado ${JSON.stringify(b)}\n  veio     ${JSON.stringify(a)}`);
  n++;
  console.log(`✓ ${m}`);
};
const ok = (c: unknown, m: string) => eq(!!c, true, m);

// ---------- banco com falhas INJETADAS só na publicação (simula o banco falhando por instantes) ----------
const real = await createDb();
let failPublish = 0; // quantas publicações seguidas falham
let failForever = false;
const db = {
  ...real,
  query: async (sql: string, params?: unknown[]) => {
    if (/insert into notification_events/.test(sql) && (failForever || failPublish > 0)) {
      if (!failForever) failPublish--;
      throw Object.assign(new Error('could not create directory "base/5": File exists'), { code: '58P02' });
    }
    return real.query(sql, params);
  },
} as typeof real;

const mk = async (u: string) => {
  const id = randomUUID();
  await db.query("insert into users (id, username, display_name, password_hash, avatar_color) values ($1, $2, $2, 'x', '#fff')", [id, u]);
  return id;
};
const ids = { equipe: await mk('equipe'), ana: await mk('ana'), bia: await mk('bia') };
const sessions: Record<string, string> = {};
const newSession = async (label: string, user: keyof typeof ids) => {
  const h = `sess-${label}-${randomUUID().slice(0, 8)}`;
  await db.query("insert into sessions (token_hash, user_id, device) values ($1, $2, 'teste')", [h, ids[user]]);
  sessions[label] = h;
  return h;
};
await newSession('equipe-celular', 'equipe');
await newSession('equipe-pc', 'equipe');
await newSession('ana', 'ana');
await newSession('bia', 'bia');

// FCM com transporte LOCAL (em memória): grava o que "sairia" e responde 200
const sent: { token: string; data: Record<string, string> }[] = [];
const fcm = new FcmAdapter({
  projectId: 'resenha-lab-teste',
  auth: { token: async () => 'oauth-ficticio' },
  transport: async (_url, init) => {
    const b = JSON.parse(init.body);
    sent.push({ token: b.message.token, data: b.message.data });
    return { status: 200, headers: { get: () => null }, text: async () => '{}' };
  },
});
const rt: any = { emitUser() {}, isActive: () => false, presence: { isDeviceConnected: () => false, isDeviceForeground: () => false } };
let eng = new NotificationEngine(db, { isAdmin: (u) => u === 'equipe', adminUsernames: () => ['equipe'], testOutbox: false, autoKick: false, rt, fcm });
eng.recoveryDelaysMs = [5, 5, 5, 5];
eng.ops.minRefreshMs = 0;
setEngine(eng);

const app = express();
app.use(express.json());
const r = express.Router();
const auth = async (req: any, _res: any, next: any) => {
  const sess = String(req.headers['x-session'] ?? '');
  const [s] = await db.query<{ user_id: string }>('select user_id from sessions where token_hash = $1', [sess]);
  if (!s) return next(new HttpError(401, 'Sessão expirada.'));
  req.user = (await db.query<any>('select id, username from users where id = $1', [s.user_id]))[0];
  req.sessionHash = sess;
  next();
};
registerSupportRoutes(r, db, rt, auth as any);
registerPushRoutes(r, db, auth as any);
r.use(deviceRoutes({ db, auth: auth as any, rt, engine: () => eng }));
r.use(notificationRoutes({ db, auth: auth as any, rt, engine: () => eng } as any));
app.use('/api', r);
app.use((e: any, _req: any, res: any, _next: any) => res.status(e instanceof HttpError ? e.status : 500).json({ error: e.message }));
const http = createServer(app);
await new Promise<void>((res) => http.listen(0, res));
const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}/api`;
const call = async (session: string, method: string, p: string, body?: unknown) => {
  const res = await fetch(base + p, { method, headers: { 'content-type': 'application/json', 'x-session': sessions[session] }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as any };
};
const drain = async () => {
  for (let g = 0; g < 8; g++) {
    await db.query("update notification_outbox set next_attempt_at = now() - interval '1 second' where status = 'retry'");
    if ((await eng.processBatch()) === 0) break;
  }
};
const countKey = async (key: string) => (await db.query<{ n: number }>('select count(*)::int as n from notifications n join notification_events e on e.id = n.event_id where e.dedupe_key = $1', [key]))[0].n;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ============ 1. dois aparelhos da equipe: celular (FCM) e computador (Web Push) ============
const PHONE = 'install-equipe-celular';
const PC = 'install-equipe-computador';
const regPhone = await call('equipe-celular', 'POST', '/devices/fcm/register', { installId: PHONE, token: `tok-ficticio-celular-${'c'.repeat(30)}`, permission: 'granted', seq: 1 });
eq(regPhone.status, 200, 'celular da equipe registrado no FCM');
await call('equipe-pc', 'POST', '/push/subscribe', { endpoint: 'https://fcm.googleapis.com/fcm/send/pc-equipe', keys: { p256dh: 'p'.repeat(30), auth: 'a'.repeat(12) }, installId: PC, permission: 'granted' });
const cur = async (session: string, installId: string) => ((await call(session, 'GET', `/devices?installId=${installId}`)).body.devices as any[]).filter((d) => d.current).map((d) => d.channel);
eq(await cur('equipe-celular', PHONE), ['fcm'], 'no app Android: "Este aparelho" = o celular');
eq(await cur('equipe-pc', PC), ['webpush'], 'no navegador do computador: "Este aparelho" = o computador (não o celular)');
eq(await cur('equipe-pc', PHONE), [], 'installId do celular informado por OUTRA sessão (computador): não marca o celular como "Este aparelho"');

// ============ 2. chamado → publicação → Founder Center → fila → adaptador FCM ============
const t1 = await call('ana', 'POST', '/support', { category: 'bug', subject: 'Exemplo', message: 'Texto de exemplo.' });
const T1 = t1.body.ticket.id as string;
eq(t1.status, 200, 'a pessoa abre um chamado');
const list1 = await call('equipe-pc', 'GET', '/notifications?limit=10&scope=admin');
const n1 = list1.body.items.find((x: any) => x.category === 'support');
ok(n1, 'o aviso aparece na central da equipe (Founder Center)');
sent.length = 0;
await drain();
eq([sent.length, sent[0]?.data.nid, sent[0]?.data.bind], [1, n1.id, regPhone.body.binding], 'fila → adaptador FCM: o celular recebe o aviso com o id e a associação atual');
// resposta da pessoa no MESMO chamado (depois da equipe responder)
await call('equipe-pc', 'POST', `/support/${T1}/messages`, { message: 'Resposta da equipe.' });
await call('ana', 'POST', `/support/${T1}/messages`, { message: 'Ainda acontece.' });
const replies = (await db.query<{ n: number }>("select count(*)::int as n from notification_events where type = 'support_user_reply'"))[0].n;
eq(replies, 1, 'nova resposta da pessoa no chamado existente: um aviso "Nova resposta"');

// ============ 3. falha TEMPORÁRIA de publicação → recuperação sem duplicar ============
failPublish = 1;
const t2 = await call('ana', 'POST', '/support', { category: 'bug', subject: 'Outro', message: 'Texto de exemplo 2.' });
const T2 = t2.body.ticket.id as string;
eq([t2.status, !!T2], [200, true], 'a publicação falhou, mas o chamado foi criado SEM erro para a pessoa');
eq(await countKey(`support-new:${T2}`), 0, '(reprodução) sem a recuperação, o aviso desse chamado não existiria');
let diag = (await call('equipe-pc', 'GET', '/notifications/diagnostics')).body.health;
eq([diag.publishFailures >= 1, diag.publishRecovery.pending], [true, 1], 'diagnóstico: a falha aparece e está PENDENTE de recuperação');
await sleep(30);
await eng.retryFailedPublishes();
eq(await countKey(`support-new:${T2}`), 1, 'recuperado: o aviso do chamado nasce (com a mesma chave do produtor)');
await eng.retryFailedPublishes();
await eng.reconcile();
eq(await countKey(`support-new:${T2}`), 1, 'tentar de novo + reconciliar: continua UM aviso (idempotente, sem duplicar)');
diag = (await call('equipe-pc', 'GET', '/notifications/diagnostics')).body.health;
eq([diag.publishRecovery.pending, diag.publishRecovery.recovered >= 1], [0, true], 'diagnóstico: "recuperado"');
ok(!JSON.stringify(diag.publishRecovery).includes(T2), 'o diagnóstico não mostra ids do chamado nem de pessoas');
await eng.ops.refresh(true);
const occ = (await db.query<{ entity_id: string }>("select entity_id from ops_occurrences where key = $1", [`support:${T2}`]))[0];
eq(occ?.entity_id, T2, 'a ocorrência operacional continua ligada ao chamado REAL (não ao aviso)');
sent.length = 0;
await drain();
ok(sent.some((s) => s.data.nid), 'o aviso recuperado segue pela fila até o adaptador FCM');

// ============ 4. denúncia, cadastro e apoio pendente: mesma recuperação ============
failPublish = 3;
await eng.publish({ type: 'report_new', dedupeKey: 'report-new:r-teste-1', entityType: 'report', entityId: 'r-teste-1' });
await eng.publish({ type: 'signup_new', dedupeKey: 'signup-new:u-teste-1', entityType: 'user', entityId: 'u-teste-1' });
await eng.publish({ type: 'apoio_pending', dedupeKey: 'apoio-pending:u-teste-1:1', entityType: 'supporter', entityId: 'u-teste-1' });
eq([await countKey('report-new:r-teste-1'), await countKey('signup-new:u-teste-1'), await countKey('apoio-pending:u-teste-1:1')], [0, 0, 0], 'denúncia, cadastro e apoio: a publicação falhou nos três');
await sleep(20);
await eng.retryFailedPublishes();
eq([await countKey('report-new:r-teste-1'), await countKey('signup-new:u-teste-1'), await countKey('apoio-pending:u-teste-1:1')], [1, 1, 1], '...e os três foram recuperados, um aviso cada');

// ============ 5. falha PERSISTENTE: identificada no diagnóstico ============
failForever = true;
await eng.publish({ type: 'email_failing', dedupeKey: 'email-failing:teste', recipients: [ids.equipe] });
await eng.publish({ type: 'support_new', dedupeKey: 'support-new:t-persistente', entityType: 'support_ticket', entityId: 't-persistente' });
for (let i = 0; i < 5; i++) {
  await sleep(10);
  await eng.retryFailedPublishes();
}
diag = (await call('equipe-pc', 'GET', '/notifications/diagnostics')).body.health;
const st = Object.fromEntries(diag.publishRecovery.items.map((i: any) => [i.type, i.state]));
eq([st.email_failing, st.support_new], ['unrecoverable', 'awaiting_reconcile'], 'depois das tentativas: "irrecuperável" (fato só em memória) x "aguardando reconciliação" (fato no banco)');
eq([diag.publishRecovery.unrecoverable >= 1, diag.publishRecovery.awaitingReconcile >= 1], [true, true], 'contagens visíveis no diagnóstico');
failForever = false;

// ============ 6. reinício do servidor: fato no banco sem aviso é publicado pela reconciliação ============
failPublish = 1;
const t3 = await call('ana', 'POST', '/support', { category: 'bug', subject: 'Antes de cair', message: 'Texto de exemplo 3.' });
const T3 = t3.body.ticket.id as string;
await eng.stop(); // o servidor "cai" antes de qualquer nova tentativa
eng = new NotificationEngine(db, { isAdmin: (u) => u === 'equipe', adminUsernames: () => ['equipe'], testOutbox: false, autoKick: false, rt, fcm });
setEngine(eng);
eq(await countKey(`support-new:${T3}`), 0, '(pré-condição) o processo caiu com o aviso faltando');
await eng.reconcile();
eq(await countKey(`support-new:${T3}`), 1, 'reinício: a reconciliação do boot publica o aviso que faltou');
await eng.reconcile();
eq(await countKey(`support-new:${T3}`), 1, '...uma vez só');

// ============ 7. preferências ============
await drain(); // esvazia o que ficou das seções anteriores
await call('equipe-pc', 'PUT', '/notifications/preferences', { preferences: [{ category: 'support', mode: 'center' }] });
sent.length = 0;
await call('bia', 'POST', '/support', { category: 'bug', subject: 'Com preferência', message: 'Texto de exemplo 4.' });
await drain();
eq(sent.length, 0, 'preferência "só na central" para Suporte: nada vai para o celular');
const inCenter = (await call('equipe-pc', 'GET', '/notifications?limit=50&scope=admin')).body.items.filter((x: any) => x.category === 'support').length;
ok(inCenter >= 4, 'mas o aviso continua na central');
await call('equipe-pc', 'PUT', '/notifications/preferences', { preferences: [{ category: 'support', mode: 'immediate' }] });

// ============ 8. leitura: uma, todas, entre aparelhos, contagem depois de reconectar ============
const page = (await call('equipe-pc', 'GET', '/notifications?limit=50&scope=admin')).body;
const before = (await call('equipe-pc', 'GET', '/notifications/unread-count')).body.byScope.admin;
const readCursor = page.readCursor;
const first = page.items[0].id;
eq((await call('equipe-pc', 'POST', `/notifications/${first}/read`)).status, 200, 'marcar UMA como lida (no computador)');
eq((await call('equipe-celular', 'GET', '/notifications/unread-count')).body.byScope.admin, before - 1, 'no celular (outra sessão) a contagem já desceu 1');
const changes = (await call('equipe-celular', 'GET', `/notifications/read-changes?since=${encodeURIComponent(readCursor ?? '')}`)).body;
ok((changes.items ?? changes.ids ?? []).some((x: any) => (x.id ?? x) === first), 'sincronização de leitura entre aparelhos (read-changes)');
eq((await call('equipe-pc', 'POST', '/notifications/read', { all: true, scope: 'admin' })).status, 200, 'marcar TODAS como lidas');
eq((await call('equipe-celular', 'GET', '/notifications/unread-count')).body.byScope.admin, 0, 'contagem depois de "reconectar": zero não lidas');

// ============ 9. modo simulado x real ============
const engSim = new NotificationEngine(db, { isAdmin: (u) => u === 'equipe', adminUsernames: () => ['equipe'], testOutbox: true, autoKick: false, rt, fcm: null, simulateFcm: 'lab' });
const engProd = new NotificationEngine(db, { isAdmin: (u) => u === 'equipe', adminUsernames: () => ['equipe'], testOutbox: false, autoKick: false, rt, fcm: null });
const devFor = async (e: InstanceType<typeof NotificationEngine>) => {
  const prev = eng;
  eng = e;
  const d = ((await call('equipe-celular', 'GET', `/devices?installId=${PHONE}`)).body.devices as any[]).find((x) => x.channel === 'fcm');
  return { d, prev };
};
let { d: simDev, prev } = await devFor(engSim);
eq([simDev.channelAvailable, simDev.testAvailable, simDev.simulated], [false, true, true], 'laboratório simulado: teste PERMITIDO, marcado como simulado, e nunca "entrega disponível"');
sent.length = 0;
const simTest = await call('equipe-celular', 'POST', `/devices/${simDev.id}/test`, {});
eq([simTest.status, simTest.body.simulated, /SIMULADO/.test(simTest.body.message), sent.length], [200, true, true, 0], 'teste simulado: resultado SIMULADO e ZERO chamadas ao provedor');
({ d: simDev } = await devFor(engProd));
eq([simDev.channelAvailable, simDev.testAvailable, simDev.simulated], [false, false, false], 'sem FCM real nem simulação (produção sem credenciais): nem disponível nem testável');
({ d: simDev } = await devFor(prev));
eq([simDev.channelAvailable, simDev.testAvailable, simDev.simulated], [true, true, false], 'FCM real configurado: disponível e testável, não simulado');

// ============ 10. limites de teste: produção x laboratório ============
const testOnce = async (q = '') => (await call('equipe-celular', 'POST', `/devices/${simDev.id}/test${q}`, { lab: true, limit: 999 })).status;
config.labMode = false;
const prodRuns: number[] = [];
for (let i = 0; i < 4; i++) prodRuns.push(await testOnce('?lab=1'));
// o teste simulado da seção 9 já contou 1 para este aparelho: 1 + 2 = 3 no total, o 4º é recusado
eq([prodRuns.filter((s) => s === 200).length, prodRuns[2], prodRuns[3]], [2, 429, 429], 'produção: 3 testes por aparelho em 10 min (parâmetros do cliente como lab=1 não mudam nada)');
config.labMode = true;
// janela nova para medir o limite do laboratório sozinho
const { clearLimit } = await import('../server/src/security.ts');
clearLimit(`dev-test:${ids.equipe}`);
clearLimit(`dev-test:${ids.equipe}:${simDev.id}`);
const labRuns: number[] = [];
for (let i = 0; i < 30; i++) labRuns.push(await testOnce());
eq(labRuns.every((s) => s === 200), true, 'laboratório (servidor com RESENHA_LAB=1): 30 testes por aparelho em 10 min');
eq(await testOnce(), 429, '...o 31º é recusado (o limite do laboratório também existe)');
config.labMode = false;

// ============ 11. pastas do banco embutido apagadas POR FORA (o que aconteceu no Windows) ============
const okSize = await storageUsage(real);
ok(typeof okSize.databaseBytes === 'number' && okSize.databaseBytes > 0, 'banco saudável: o tamanho é medido');
rmdirSync(path.join(process.env.DATA_DIR!, 'pg_tblspc'));
const broken = await storageUsage(real);
eq(broken.databaseBytes, null, 'sem a pasta interna pg_tblspc: tamanho "indisponível" (null), nunca 0');
const fault = dbStorageFault();
eq([fault?.code, fault?.missing], ['58P01', ['pg_tblspc']], 'o dano do armazenamento fica registrado (código e pasta que sumiu)');
diag = (await call('equipe-pc', 'GET', '/notifications/diagnostics')).body.health;
eq(diag.storage?.code, '58P01', 'e aparece no diagnóstico da equipe');
const cap = (await import('../server/src/capacity.ts')).capacityUsage({ ...(await (await import('../server/src/capacity.ts')).capacity(real, { liveCounts: () => ({ online: 0, inVoice: 0, calls: 0, streaming: 0 }) } as any)), embeddedDb: false });
ok(!cap?.some((c) => c.key === 'database'), 'capacidade: o banco indisponível não vira alerta falso de limite');

http.close();
await eng.stop();
await real.close().catch(() => {});
console.log(`\nOK: ${n} verificações de recuperação e confiabilidade (N4.2.1)`);
process.exit(0);
