// Notification Engine (N1), API autenticada: paginação, filtros, leitura individual, isolamento entre contas, revogação,
// preferências, sincronização depois de reconexão, diagnóstico e rotas de teste. Servidor Express em processo, banco PGlite temporário.
// Uso: node --import tsx e2e/notifications-api.ts
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tempDir } from './_tmp.mjs';

process.env.DATA_DIR = tempDir('resenha-notif-api-');
process.env.NODE_ENV = 'test';
const express = (await import('express')).default;
const { createDb } = await import('../server/src/db.ts');
const { NotificationEngine } = await import('../server/src/notifications/engine.ts');
const { notificationRoutes } = await import('../server/src/notifications/routes.ts');
const { HttpError } = await import('../server/src/http.ts');
const { clearTestOutbox } = await import('../server/src/notifications/engine.ts');

let n = 0;
const eq = (a: unknown, b: unknown, m: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`FALHOU: ${m}\n  esperado ${JSON.stringify(b)}\n  veio     ${JSON.stringify(a)}`);
  n++;
};
const ok = (c: unknown, m: string) => eq(!!c, true, m);

const db = await createDb();
const ids: Record<string, string> = {};
for (const u of ['equipe', 'fundador', 'ana', 'bia']) {
  ids[u] = randomUUID();
  await db.query("insert into users (id, username, display_name, password_hash, avatar_color) values ($1, $2, $2, 'x', '#fff')", [ids[u], u]);
}
let staff = ['equipe', 'fundador'];
const emitted: { userId: string; event: string; payload: any }[] = [];
const rt = { emitUser: (userId: string, event: string, payload: unknown) => void emitted.push({ userId, event, payload }), isActive: () => false };
let engine: InstanceType<typeof NotificationEngine> | null = new NotificationEngine(db, { rt, isAdmin: (u) => staff.includes(u), adminUsernames: () => staff, testOutbox: true, autoKick: false, maxAttempts: 3 });
let testEngineNoOutbox = false;

// autenticação simulada: o cabeçalho x-user diz quem é (sem ele: 401, como o requireAuth real)
const auth = async (req: any, _res: any, next: any) => {
  const name = req.headers['x-user'];
  if (!name) return next(new HttpError(401, 'Não autenticado.'));
  const [u] = await db.query<{ id: string; username: string }>('select id, username from users where username = $1', [String(name)]);
  if (!u) return next(new HttpError(401, 'Não autenticado.'));
  req.user = u;
  next();
};
const app = express();
app.use(express.json());
app.use('/api', notificationRoutes({ db, rt, auth, engine: () => (testEngineNoOutbox && engine ? Object.defineProperty(Object.create(engine), 'testMode', { value: false }) : engine) }));
app.use((err: any, _req: any, res: any, _next: any) => res.status(err instanceof HttpError ? err.status : 500).json({ error: err.message }));
const http = createServer(app);
await new Promise<void>((r) => http.listen(0, r));
const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}/api`;
const call = async (who: string | null, method: string, path: string, body?: unknown) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { 'x-user': who } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as any };
};
const settle = async () => {
  let g = 0;
  while ((await engine!.processBatch()) > 0 && g++ < 30);
};

// ---- sem login e com o motor desligado ----
eq((await call(null, 'GET', '/notifications')).status, 401, 'sem login: 401');
eq((await call(null, 'GET', '/notifications/status')).status, 401, 'o status também exige login');
const saved = engine;
engine = null;
eq((await call('equipe', 'GET', '/notifications/status')).body, { enabled: false }, 'motor desligado: /status avisa que está desligado');
for (const [m, p] of [['GET', '/notifications'], ['GET', '/notifications/unread-count'], ['GET', '/notifications/preferences'], ['POST', '/notifications/read'], ['GET', '/notifications/diagnostics'], ['GET', '/notifications/abc'], ['GET', '/notifications/test-outbox'], ['POST', '/notifications/test-event']] as const)
  eq((await call('equipe', m, p, m === 'POST' ? { all: true } : undefined)).status, 404, `motor desligado: ${m} ${p} responde 404`);
engine = saved;
eq((await call('ana', 'GET', '/notifications/status')).body, { enabled: true, staff: false }, 'motor ligado: /status = true (até para usuário comum; staff=false)');

// ---- dados: 30 notificações administrativas, de categorias e prioridades variadas ----
const types = ['support_new', 'report_new', 'signup_new', 'capacity_warning', 'waitlist_new'] as const;
for (let i = 0; i < 30; i++) {
  await engine!.publish({ type: types[i % 5], dedupeKey: `api:${i}`, entityId: `E${i}`, priority: types[i % 5] === 'report_new' && i % 2 === 0 ? 1 : undefined });
  await new Promise((r) => setTimeout(r, 3)); // created_at distintos (a ordenação é por data e id)
}
// uma notificação PESSOAL da equipe (sem tipo no catálogo ainda; a fase N5 cria): para provar que a revogação só corta as administrativas
const pEvent = randomUUID();
await db.query("insert into notification_events (id, type, category, scope, priority, dedupe_key) values ($1, 'test_personal', 'messages', 'personal', 3, 'personal:1')", [pEvent]);
await db.query("insert into notifications (id, event_id, user_id, scope, category, priority, title, body, target) values ($1, $2, $3, 'personal', 'messages', 3, 'Aviso pessoal', 'Texto pessoal.', 'center')", [randomUUID(), pEvent, ids.equipe]);

// ---- paginação, ordenação e contadores ----
const p1 = await call('equipe', 'GET', '/notifications?limit=20');
eq([p1.status, p1.body.items.length, p1.body.unread], [200, 20, 31], 'página 1: 20 itens e 31 não lidas (30 administrativas + 1 pessoal)');
ok(p1.body.nextCursor, 'há próxima página');
const p2 = await call('equipe', 'GET', `/notifications?limit=20&cursor=${p1.body.nextCursor}`);
eq([p2.body.items.length, p2.body.nextCursor], [11, null], 'página 2: os 11 restantes e fim');
const allIds = [...p1.body.items, ...p2.body.items].map((i: any) => i.id);
eq(new Set(allIds).size, 31, 'sem itens repetidos entre as páginas');
const times = [...p1.body.items, ...p2.body.items].map((i: any) => i.createdAt);
eq(times, [...times].sort().reverse(), 'ordem: do mais novo para o mais antigo');
eq(p1.body.items[0].read, false, 'item novo: não lido');
ok(Object.keys(p1.body.items[0]).sort().join() === 'body,category,createdAt,entityId,expiresAt,groupKey,id,priority,read,readAt,scope,target,title', 'o item expõe exatamente o contrato (sem user_id, event_id nem campos internos)');
eq((await call('equipe', 'GET', '/notifications?limit=51')).status, 400, 'limite máximo de paginação (51 recusado)');
eq((await call('equipe', 'GET', '/notifications?limit=0')).status, 400, 'limite mínimo');
eq((await call('equipe', 'GET', '/notifications?cursor=lixo')).status, 400, 'cursor inválido é recusado');
eq((await call('equipe', 'GET', '/notifications?priority=9')).status, 400, 'filtro de prioridade inválido');
// filtros
eq((await call('equipe', 'GET', '/notifications?scope=personal&limit=50')).body.items.length, 1, 'filtro por escopo: só a pessoal');
eq((await call('equipe', 'GET', '/notifications?category=support&limit=50')).body.items.length, 6, 'filtro por categoria');
const prios = await call('equipe', 'GET', '/notifications?priority=1&limit=50');
ok(prios.body.items.length === 3 && prios.body.items.every((i: any) => i.priority === 1), 'filtro por prioridade: denúncias graves = P1');
eq((await call('equipe', 'GET', '/notifications?scope=admin&category=signups&priority=3&limit=50')).body.items.length, 6, 'filtros combinados');
// N2: várias categorias na mesma consulta (filtro no servidor, junto da paginação)
const multi = await call('equipe', 'GET', '/notifications?category=signups,support&limit=50');
eq(multi.body.items.length, 12, 'categorias separadas por vírgula: signups(6) + support(6)');
eq([...new Set(multi.body.items.map((i: any) => i.category))].sort(), ['signups', 'support'], '...e só essas');
eq((await call('equipe', 'GET', '/notifications?category=signups,support&limit=5')).body.hasMore, true, 'multi-categoria pagina normalmente');
eq((await call('equipe', 'GET', "/notifications?category=;drop table x")).status, 400, 'categoria inválida: 400 (nunca vai ao SQL)');
const uc = (await call('equipe', 'GET', '/notifications/unread-count')).body;
eq([uc.unread, uc.byScope], [31, { admin: 30, personal: 1 }], 'contador de não lidas por escopo');
eq([uc.byPriority.admin.reduce((a: number, b: number) => a + b, 0), uc.byPriority.personal.reduce((a: number, b: number) => a + b, 0)], [30, 1], 'N2.1: contagem EXATA por prioridade fecha com o total de cada escopo');
eq(uc.byPriority.admin[1], (await call('equipe', 'GET', '/notifications?scope=admin&priority=1&unread=1&limit=50')).body.items.length, 'e confere com a listagem filtrada (P1)');

// ---- isolamento entre contas ----
const mine = p1.body.items[0].id;
eq((await call('fundador', 'GET', '/notifications?limit=50')).body.items.length, 30, 'outro membro da equipe vê SÓ as dele (30), nunca as da outra conta');
ok(!(await call('fundador', 'GET', '/notifications?limit=50')).body.items.some((i: any) => allIds.includes(i.id)), 'nenhum id da outra conta aparece');
{
  const b = (await call('ana', 'GET', '/notifications?limit=50')).body;
  eq([b.items, b.direction, b.nextCursor, b.nextAfter, b.hasMore, b.unread], [[], 'desc', null, null, false, 0], 'usuário comum: nada (e nem existe o que listar)');
  eq(Buffer.from(b.resumeCursor, 'base64url').toString(), '1970-01-01T00:00:00.000000Z|-', 'sem notificações, retoma do começo');
}
eq((await call('ana', 'GET', '/notifications/unread-count')).body, { unread: 0, byScope: { admin: 0, personal: 0 }, byPriority: { admin: [0, 0, 0, 0, 0], personal: [0, 0, 0, 0, 0] } }, 'usuário comum: contador zerado');
eq((await call('fundador', 'GET', `/notifications/${mine}`)).status, 404, 'notificação de outra conta: 404 (nem confirma que existe)');
eq((await call('ana', 'GET', `/notifications/${mine}`)).status, 404, 'usuário comum consultando notificação administrativa: 404');
eq((await call('fundador', 'POST', `/notifications/${mine}/read`)).status, 404, 'marcar como lida a notificação de terceiros: 404');
eq((await call('fundador', 'POST', '/notifications/read', { ids: [mine, ...allIds.slice(0, 5)] })).body.updated, 0, 'marcar em lote com ids de terceiros: 0 alteradas');
eq((await call('ana', 'POST', '/notifications/read', { all: true })).body.updated, 0, 'usuário comum marcando "tudo": 0');
eq((await call('equipe', 'GET', `/notifications/${mine}`)).body.item.read, false, 'a notificação de terceiros continua intacta (não lida)');
eq((await call('fundador', 'POST', `/notifications/${mine}/received`, { channel: 'socket' })).status, 404, 'confirmação de recebimento por outra conta: 404');
eq((await call('equipe', 'GET', '/notifications/' + 'x'.repeat(80))).status, 404, 'id malformado: 404');

// ---- leitura ----
const r1 = await call('equipe', 'POST', `/notifications/${mine}/read`);
eq(r1.body.unread, 30, 'ler uma: contador cai para 30');
eq((await call('equipe', 'GET', `/notifications/${mine}`)).body.item.read, true, 'a notificação fica lida');
ok((await call('equipe', 'GET', `/notifications/${mine}`)).body.item.readAt, 'com data de leitura');
eq(emitted.filter((e) => e.event === 'notification:read' && e.userId === ids.equipe).length, 1, 'os outros aparelhos da conta recebem a atualização do contador');
eq((await call('equipe', 'POST', `/notifications/${mine}/read`)).body.unread, 30, 'ler de novo é idempotente');
const some = p1.body.items.slice(1, 6).map((i: any) => i.id);
eq((await call('equipe', 'POST', '/notifications/read', { ids: some })).body, { updated: 5, unread: 25 }, 'marcar um conjunto');
eq((await call('equipe', 'POST', '/notifications/read', { all: true, category: 'signups' })).body.updated > 0, true, 'marcar tudo de uma categoria');
eq((await call('equipe', 'GET', '/notifications?unread=1&category=signups&limit=50')).body.items.length, 0, 'filtro de não lidas confere');
eq((await call('equipe', 'POST', '/notifications/read', { ids: [] })).status, 400, 'lista vazia recusada');
eq((await call('equipe', 'POST', '/notifications/read', { ids: Array.from({ length: 101 }, (_, i) => `i${i}`) })).status, 400, 'mais de 100 ids recusado');
eq((await call('equipe', 'POST', '/notifications/read', { all: false })).status, 400, 'corpo inválido recusado');

// ---- sincronização depois de reconexão ----
const seen = (await call('equipe', 'GET', '/notifications?limit=1')).body;
const cursor = seen.resumeCursor;
ok(cursor, 'a 1ª página informa o cursor de retomada');
eq(seen.direction, 'desc', 'modo normal: do mais novo para o mais antigo');
// a retomada tem 5 s de sobreposição (o cliente deduplica por id): o que já foi visto pode voltar, mas nada NOVO
const knownIds = new Set((await call('equipe', 'GET', '/notifications?limit=50')).body.items.map((i: any) => i.id));
// cliente de recuperação: segue as páginas (nextAfter) até hasMore=false, como o contrato manda
const recover = async (who: string, from: string) => {
  const items: any[] = [];
  let cur = from, last: any = null;
  for (let g = 0; g < 20; g++) {
    last = (await call(who, 'GET', `/notifications?after=${cur}&limit=50`)).body;
    items.push(...last.items);
    if (!last.hasMore) break;
    cur = last.nextAfter;
  }
  return { ...last, items };
};
const offline = await recover('equipe', cursor);
eq(offline.direction, 'asc', 'recuperação: ordem crescente');
eq(offline.items.filter((i: any) => !knownIds.has(i.id)).length, 0, 'nada NOVO chegou enquanto estava conectado');
for (let i = 0; i < 3; i++) await engine!.publish({ type: 'support_new', dedupeKey: `offline:${i}`, entityId: `OFF${i}` });
const back = await recover('equipe', cursor);
const fresh = (b: any) => b.items.filter((i: any) => !knownIds.has(i.id) && String(i.entityId).startsWith('OFF'));
eq(fresh(back).length, 3, 'depois de reconectar, o cliente recupera EXATAMENTE as 3 que perdeu (os já vistos são deduplicados por id)');
eq(fresh(back).map((i: any) => i.entityId).sort(), ['OFF0', 'OFF1', 'OFF2'], 'são as certas');
eq(fresh(await recover('fundador', cursor)).length, 3, 'o mesmo cursor, em outra conta, devolve só as dela (3 dela)');
eq((await call('ana', 'GET', `/notifications?after=${cursor}`)).body.items.length, 0, '...e usuário comum nada');

// ---- revogação: tirar a conta da equipe corta o acesso futuro na hora ----
const before = (await call('fundador', 'GET', '/notifications?limit=50')).body.items.length;
ok(before > 0, 'antes da revogação, a conta lê normalmente');
staff = ['equipe']; // fundador deixou a equipe
eq((await call('fundador', 'GET', '/notifications?limit=50')).body.items.length, 0, 'revogado: a lista administrativa some');
eq((await call('fundador', 'GET', '/notifications/unread-count')).body, { unread: 0, byScope: { admin: 0, personal: 0 }, byPriority: { admin: [0, 0, 0, 0, 0], personal: [0, 0, 0, 0, 0] } }, 'revogado: contador zerado');
const adminId = (await db.query<{ id: string }>("select id from notifications where user_id = $1 and scope = 'admin' limit 1", [ids.fundador]))[0].id;
eq((await call('fundador', 'GET', `/notifications/${adminId}`)).status, 404, 'revogado: não abre mais nem uma que já tinha');
eq((await call('fundador', 'POST', `/notifications/${adminId}/read`)).status, 404, 'revogado: não altera estado de leitura');
eq((await call('fundador', 'POST', '/notifications/read', { all: true })).body.updated, 0, 'revogado: "marcar tudo" não toca nas administrativas');
eq((await call('fundador', 'GET', '/notifications/preferences')).body, { preferences: [] }, 'revogado: sem preferências administrativas');
eq((await call('fundador', 'PUT', '/notifications/preferences', { preferences: [{ category: 'support', mode: 'center' }] })).status, 403, 'revogado: não altera preferências');
eq((await call('fundador', 'GET', '/notifications/diagnostics')).status, 404, 'revogado: sem diagnóstico');
eq((await call('fundador', 'GET', '/notifications/test-outbox')).status, 404, 'revogado: sem caixa de teste');
eq((await call('fundador', 'POST', '/notifications/test-event')).status, 404, 'revogado: sem evento de teste');
// a conta pessoal continua: só o administrativo foi cortado
const personalCut = (await call('equipe', 'GET', '/notifications?scope=personal')).body.items.length;
eq(personalCut, 1, 'quem continua na equipe segue vendo a pessoal');
const stillPersonal = await db.query("update notifications set user_id = $1 where scope = 'personal' returning id", [ids.fundador]);
eq((await call('fundador', 'GET', '/notifications')).body.items.length, stillPersonal.length, 'a conta revogada ainda vê as notificações PESSOAIS (a revogação só corta as administrativas)');
staff = ['equipe', 'fundador'];
eq((await call('fundador', 'GET', '/notifications?scope=admin&limit=50')).body.items.length > 0, true, 'reintegrada, volta a ver (a decisão é sempre a de agora)');

// ---- preferências ----
const prefs = (await call('equipe', 'GET', '/notifications/preferences')).body.preferences;
eq(prefs.map((p: any) => p.category), ['security', 'infra', 'reports', 'support', 'apoio', 'signups', 'waitlist', 'stream_health', 'backups', 'daily'], 'as 10 categorias do fundador');
ok(prefs.every((p: any) => p.mode === 'immediate'), 'padrão: tudo imediato');
eq(prefs.find((p: any) => p.category === 'security').allowed, ['immediate'], 'segurança só aceita imediato');
eq(prefs.find((p: any) => p.category === 'infra').allowed, ['immediate'], 'infraestrutura só aceita imediato');
eq(prefs.find((p: any) => p.category === 'support').allowed, ['immediate', 'digest', 'center', 'off'], 'suporte aceita todos os modos');
eq((await call('equipe', 'PUT', '/notifications/preferences', { preferences: [{ category: 'security', mode: 'off' }] })).status, 400, 'segurança não pode ser desligada');
eq((await call('equipe', 'PUT', '/notifications/preferences', { preferences: [{ category: 'infra', mode: 'digest' }] })).status, 400, 'infraestrutura não pode ir para resumo');
eq((await call('equipe', 'PUT', '/notifications/preferences', { preferences: [{ category: 'inventada', mode: 'center' }] })).status, 400, 'categoria inventada recusada');
eq((await call('equipe', 'PUT', '/notifications/preferences', { preferences: [{ category: 'support', mode: 'talvez' }] })).status, 400, 'modo inventado recusado');
eq((await call('equipe', 'PUT', '/notifications/preferences', { preferences: [] })).status, 400, 'lista vazia recusada');
eq((await call('equipe', 'PUT', '/notifications/preferences', { preferences: [{ category: 'support', mode: 'center' }, { category: 'signups', mode: 'digest' }, { category: 'waitlist', mode: 'off' }] })).status, 200, 'atualiza várias categorias');
const prefs2 = Object.fromEntries((await call('equipe', 'GET', '/notifications/preferences')).body.preferences.map((p: any) => [p.category, p.mode]));
eq([prefs2.support, prefs2.signups, prefs2.waitlist, prefs2.reports], ['center', 'digest', 'off', 'immediate'], 'as preferências ficam salvas, só nas categorias mudadas');
const other = Object.fromEntries((await call('fundador', 'GET', '/notifications/preferences')).body.preferences.map((p: any) => [p.category, p.mode]));
eq([other.support, other.signups, other.waitlist], ['immediate', 'immediate', 'immediate'], 'preferências são individuais por administrador');
eq((await call('ana', 'PUT', '/notifications/preferences', { preferences: [{ category: 'support', mode: 'off' }] })).status, 403, 'usuário comum não altera preferências administrativas');
eq((await call('ana', 'GET', '/notifications/preferences')).body, { preferences: [] }, 'usuário comum: sem categorias administrativas');
// a preferência vale na criação: "desligado" em waitlist (P3) não cria
const wl0 = (await call('equipe', 'GET', '/notifications?category=waitlist&limit=50')).body.items.length;
await engine!.publish({ type: 'waitlist_new', dedupeKey: 'pref:wl', entityId: 'W1' });
eq((await call('equipe', 'GET', '/notifications?category=waitlist&limit=50')).body.items.length, wl0, 'categoria desligada: não cria para essa conta');
eq((await call('fundador', 'GET', '/notifications?category=waitlist&limit=50')).body.items.some((i: any) => i.entityId === 'W1'), true, '...mas cria para quem não desligou');

// ---- confirmação do cliente ----
clearTestOutbox();
await engine!.publish({ type: 'support_new', dedupeKey: 'conf:1', entityId: 'CF', recipients: [ids.equipe] });
await settle();
const cfId = (await db.query<{ id: string }>("select id from notifications where entity_id = 'CF'"))[0].id;
eq(await db.query("select 1 from notification_deliveries where notification_id = $1 and status = 'client_confirmed'", [cfId]), [], 'sem confirmação do cliente, não existe "client_confirmed"');
eq((await call('equipe', 'POST', `/notifications/${cfId}/received`, { channel: 'socket' })).status, 200, 'o cliente confirma que mostrou');
eq((await db.query("select 1 from notification_deliveries where notification_id = $1 and status = 'client_confirmed'", [cfId])).length, 1, 'agora existe a confirmação real');
eq((await call('equipe', 'POST', `/notifications/${cfId}/received`, { channel: 'sms' })).status, 400, 'canal inventado recusado');

// ---- diagnóstico e rotas de teste ----
const diag = (await call('equipe', 'GET', '/notifications/diagnostics')).body;
ok(Array.isArray(diag.queue) && typeof diag.oldestDueSeconds === 'number' && Array.isArray(diag.recent) && diag.testMode === true, 'diagnóstico: fila por estado, atraso e falhas recentes');
const diagText = JSON.stringify(diag);
ok(!Object.values(ids).some((id) => diagText.includes(id)) && !allIds.some((id) => diagText.includes(id)), 'o diagnóstico NÃO expõe ids de pessoas nem de notificações');
eq((await call('ana', 'GET', '/notifications/diagnostics')).status, 404, 'usuário comum: diagnóstico 404');
eq((await call('ana', 'GET', '/notifications/test-outbox')).status, 404, 'usuário comum: caixa de teste 404');
eq((await call('ana', 'POST', '/notifications/test-event')).status, 404, 'usuário comum: evento de teste 404');
const fundadorBefore = (await call('fundador', 'GET', '/notifications?limit=50')).body.items.length;
eq((await call('equipe', 'POST', '/notifications/test-event')).body.created, 1, 'a equipe gera um evento de teste');
eq((await call('equipe', 'POST', '/notifications/test-event', { priority: 0, count: 3 })).body.created, 3, 'laboratório: evento de teste com prioridade e quantidade');
eq((await call('equipe', 'POST', '/notifications/test-event', { priority: 9 })).status, 400, 'prioridade de teste inválida');
eq((await call('equipe', 'POST', '/notifications/test-event', { count: 201 })).status, 400, 'quantidade de teste limitada');
eq((await call('fundador', 'GET', '/notifications?limit=50')).body.items.length, fundadorBefore, 'o evento de teste vai SÓ para quem pediu (nada para o resto da equipe)');
await settle();
const tb = (await call('equipe', 'GET', '/notifications/test-outbox')).body.items;
ok(tb.length >= 1 && tb.every((i: any) => ['socket', 'webpush'].includes(i.channel)), 'a caixa de teste mostra o que SERIA enviado');
eq((await call('equipe', 'DELETE', '/notifications/test-outbox')).status, 200, 'a caixa pode ser limpa');
eq((await call('equipe', 'GET', '/notifications/test-outbox')).body.items, [], '...e fica vazia');
testEngineNoOutbox = true; // como em produção: sem caixa de teste
eq((await call('equipe', 'GET', '/notifications/test-outbox')).status, 404, 'sem o modo de teste (produção), a caixa não existe nem para a equipe');
eq((await call('equipe', 'POST', '/notifications/test-event')).status, 404, 'sem o modo de teste, o evento de teste não existe');
testEngineNoOutbox = false;
// destinos: sempre da lista fechada
const targets = (await db.query<{ target: string }>('select distinct target from notifications')).map((r) => r.target);
const { NOTIFICATION_TARGETS } = await import('../shared/notifications.ts');
ok(targets.every((t) => (NOTIFICATION_TARGETS as readonly string[]).includes(t)), `todos os destinos estão na lista fechada (${targets.join(', ')})`);
// limites de taxa existem (leitura): 240/min por conta
let limited = 0;
for (let i = 0; i < 260; i++) if ((await call('bia', 'GET', '/notifications/unread-count')).status === 429) limited++;
ok(limited > 0, 'a consulta é limitada por taxa (429 depois de 240 por minuto)');

console.log(`OK: ${n} verificações da API do Notification Engine`);
http.close();
await db.close();
process.exit(0);
