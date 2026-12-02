// Registrador FCM do CLIENTE (client/src/lib/fcmRegistrar.ts) contra a API REAL de dispositivos (Express + PGlite temporário), com a
// ponte nativa do Android SIMULADA (época, associação e token fictícios). Cobre: registro inicial, repetição, rotação, resposta ATRASADA
// depois de sair, troca de conta no meio do registro, registros concorrentes, revogação remota (limpa e não recria), reautorização,
// sessão expirada e FCM desligado (nem pede token). Uso: node --import tsx e2e/fcm-registrar.mts
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tempDir } from './_tmp.mjs';

process.env.DATA_DIR = tempDir('resenha-fcm-reg-');
process.env.NODE_ENV = 'test';
const express = (await import('express')).default;
const { createDb } = await import('../server/src/db.ts');
const { NotificationEngine } = await import('../server/src/notifications/engine.ts');
const { deviceRoutes } = await import('../server/src/notifications/devices.ts');
const { HttpError } = await import('../server/src/http.ts');
const { SimulatedFcmAdapter } = await import('../server/src/notifications/adapters.ts');
const { createFcmRegistrar } = await import('../client/src/lib/fcmRegistrar.ts');

let n = 0;
const eq = (a: unknown, b: unknown, m: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`FALHOU: ${m}\n  esperado ${JSON.stringify(b)}\n  veio     ${JSON.stringify(a)}`);
  n++;
  console.log(`✓ ${m}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const db = await createDb();
const ids: Record<string, string> = {};
const sessions: Record<string, string> = {};
for (const u of ['ana', 'bia']) {
  ids[u] = randomUUID();
  await db.query("insert into users (id, username, display_name, password_hash, avatar_color) values ($1, $2, $2, 'x', '#fff')", [ids[u], u]);
  sessions[u] = `sess-${u}-${randomUUID().slice(0, 8)}`;
  await db.query("insert into sessions (token_hash, user_id, device) values ($1, $2, 'teste')", [sessions[u], ids[u]]);
}
let fcmOn = true;
const mkEngine = () => {
  const e = new NotificationEngine(db, { isAdmin: () => false, adminUsernames: () => [], testOutbox: false, autoKick: false, fcm: null });
  if (fcmOn) e.adapters.register(new SimulatedFcmAdapter());
  return e;
};
let eng = mkEngine();
const app = express();
app.use(express.json());
const auth = async (req: any, _res: any, next: any) => {
  const sess = String(req.headers['x-session'] ?? '');
  const [s] = await db.query<{ user_id: string }>('select user_id from sessions where token_hash = $1', [sess]);
  if (!s) return next(new HttpError(401, 'Sessão expirada. Entre novamente.'));
  req.user = (await db.query<any>('select id, username from users where id = $1', [s.user_id]))[0];
  req.sessionHash = sess;
  next();
};
app.use('/api', deviceRoutes({ db, auth: auth as any, rt: { emitUser() {} }, engine: () => eng }));
app.use((e: any, _req: any, res: any, _next: any) => res.status(e instanceof HttpError ? e.status : 500).json({ error: e.message }));
const http = createServer(app);
await new Promise<void>((r) => http.listen(0, r));
const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}/api`;

// ---------- "aparelho" simulado: sessão do WebView, ponte nativa e eventos ----------
let who: string | null = 'ana';
/** atraso artificial da PRÓXIMA resposta de registro (simula rede lenta) */
let holdRegister: Promise<void> | null = null;
const request = async (method: string, path: string, body?: unknown, sessionAtSend = who ? sessions[who] : '') => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-session': sessionAtSend ?? '' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = (await res.json().catch(() => ({}))) as any;
  if (!res.ok) throw Object.assign(new Error(data.error ?? `Erro ${res.status}`), { status: res.status });
  return data;
};
const events = new EventTarget();
const nat = { epoch: 0, seq: 0, binding: null as string | null, token: `tok-ficticio-${'a'.repeat(40)}`, available: true, permission: 'granted', tokenRequests: 0, clears: 0 };
const fire = (name: string, detail: unknown) => setTimeout(() => events.dispatchEvent(Object.assign(new Event(name), { detail })), 1);
const bridge = {
  fcmAvailable: () => nat.available,
  notificationPermission: () => nat.permission,
  requestNotificationPermission() {},
  fcmEpoch: () => nat.epoch,
  fcmNextSeq: () => ++nat.seq,
  fcmRequestToken(id: number) {
    nat.tokenRequests++;
    fire('resenha:fcm-token', { id, token: nat.token });
  },
  fcmGetBinding(id: number) {
    fire('resenha:fcm-binding', { id, binding: nat.binding });
  },
  fcmSetBinding(b: string, epoch: number) {
    if (epoch !== nat.epoch) return false;
    nat.binding = b;
    return true;
  },
  fcmClear() {
    nat.binding = null;
    nat.epoch++;
    nat.clears++;
  },
};
const reg = createFcmRegistrar({
  bridge,
  get: (p) => request('GET', p),
  post: async (p, body) => {
    const sess = who ? sessions[who] : '';
    if (p === '/devices/fcm/register' && holdRegister) {
      const h = holdRegister;
      holdRegister = null;
      const r = request('POST', p, body, sess); // sai AGORA com a sessão de agora...
      await h; // ...mas a resposta só "chega" depois
      return r;
    }
    return request('POST', p, body, sess);
  },
  installId: () => 'install-celular-0001',
  account: () => (who ? ids[who] : null),
  listen: (event, fn) => {
    const h = (e: Event) => fn((e as Event & { detail: unknown }).detail);
    events.addEventListener(event, h);
    return () => events.removeEventListener(event, h);
  },
  appVersion: '1.1.0-lab',
  timeoutMs: 2000,
});
const owner = async () => (await db.query<{ user_id: string; bind_id: string }>("select user_id, bind_id from push_subscriptions where install_id = 'install-celular-0001'"))[0];

// 1. registro inicial e repetição
eq(await reg.sync(), 'registered', 'login da ana: registra o token e guarda a associação');
const b1 = nat.binding;
eq([(await owner()).user_id, (await owner()).bind_id === b1], [ids.ana, true], 'a instalação é da ana, com a associação que o aparelho guardou');
eq(await reg.sync(), 'registered', 'abrir o app de novo: repete o registro');
eq(nat.binding, b1, '...sem trocar a associação (idempotente)');

// 2. rotação do token
nat.token = `tok-ficticio-${'b'.repeat(40)}`;
eq(await reg.sync(), 'registered', 'token renovado pelo Firebase: registra o novo');
eq([(await db.query("select 1 from push_subscriptions where install_id = 'install-celular-0001'")).length, nat.binding], [1, b1], '...mesma instalação e associação');

// 3. resposta ATRASADA depois de sair
let release!: () => void;
holdRegister = new Promise<void>((r) => (release = r));
const pending = reg.sync();
await sleep(80);
reg.logout(); // a ana sai enquanto o registro ainda não respondeu
who = null;
release();
eq(await pending, 'stale', 'a resposta atrasada chegou depois do logout: IGNORADA');
eq(nat.binding, null, '...e NÃO restaurou a associação da ana no aparelho');

// 4. troca de conta com registro em andamento
who = 'ana';
await reg.sync();
holdRegister = new Promise<void>((r) => (release = r));
const pendingAna = reg.sync();
await sleep(80);
reg.logout();
who = 'bia';
const biaReg = reg.sync();
release();
eq(await pendingAna, 'stale', 'registro da ana em andamento quando a bia entrou: ignorado');
eq(await biaReg, 'registered', 'a bia registra normalmente');
eq([(await owner()).user_id, (await owner()).bind_id === nat.binding], [ids.bia, true], 'o aparelho fica com a bia e a associação dela (nada da ana volta)');

// 5. dois registros concorrentes: vale o mais novo
const [s1, s2] = await Promise.all([reg.sync(), reg.sync()]);
eq([s1, s2], ['stale', 'registered'], 'dois registros seguidos: o mais antigo é descartado, o mais novo vale');

// 6. revogação remota (feita em outro aparelho): limpa e NÃO recria em silêncio
const devId = (await db.query<{ id: string }>("select id from push_subscriptions where install_id = 'install-celular-0001'"))[0].id;
await request('DELETE', `/devices/${devId}`, undefined, sessions.bia);
eq(await reg.verify(), 'revoked', 'ao voltar para o app, confere a associação: revogada');
eq(nat.binding, null, '...limpa a associação e os avisos do aparelho');
eq(await reg.sync(), 'revoked', 'abrir o app de novo NÃO recria a inscrição revogada');
eq((await db.query("select 1 from push_subscriptions where install_id = 'install-celular-0001'")).length, 0, '...nada foi gravado');
eq(await reg.sync({ reauthorize: true }), 'registered', '"Ativar notificações neste aparelho" (gesto explícito): volta a receber');

// 7. sessão expirada
await db.query('delete from sessions where token_hash = $1', [sessions.bia]);
eq(await reg.verify(), 'idle', 'sessão expirada: a conferência falha com 401 e o aparelho limpa tudo');
eq(nat.binding, null, '...sem associação, nenhum aviso atrasado aparece');
sessions.bia = `sess-bia-${randomUUID().slice(0, 8)}`;
await db.query("insert into sessions (token_hash, user_id, device) values ($1, $2, 'teste')", [sessions.bia, ids.bia]);

// 8. FCM desligado no servidor / app sem Firebase
fcmOn = false;
eng = mkEngine();
const before = nat.tokenRequests;
eq(await reg.sync(), 'disabled', 'FCM desligado no servidor: estado "desligado"');
eq(nat.tokenRequests, before, '...e o app NEM pede o token (não conversa com o Google)');
nat.available = false;
eq(await reg.sync(), 'unavailable', 'APK sem Firebase configurado: nada acontece');

http.close();
await db.close();
console.log(`\nOK: ${n} verificações do registrador FCM do cliente`);
process.exit(0);
