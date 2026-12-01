// Notification Engine (N1.1): problemas apontados pela revisão independente (entrega parcial, reserva da fila, sincronização).
// Cada cenário diz se o problema foi REPRODUZIDO (✗) ou está corrigido (✓). Falha se algum falhar.
// Uso: node --import tsx e2e/notifications-reliability.ts
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tempDir } from './_tmp.mjs';

process.env.DATA_DIR = tempDir('resenha-notif-rel-');
process.env.NODE_ENV = 'test';
const express = (await import('express')).default;
const { createDb } = await import('../server/src/db.ts');
const { NotificationEngine, clearTestOutbox } = await import('../server/src/notifications/engine.ts');
const { notificationRoutes } = await import('../server/src/notifications/routes.ts');
const { HttpError } = await import('../server/src/http.ts');

let n = 0;
const eq = (a: unknown, b: unknown, m: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}\n      esperado ${JSON.stringify(b)}\n      veio     ${JSON.stringify(a)}`);
  n++;
};
const ok = (c: unknown, m: string) => eq(!!c, true, m);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const failed: string[] = [];
const scenario = async (name: string, fn: () => Promise<void>) => {
  try {
    await fn();
    console.log(`✓ ${name}`);
  } catch (err) {
    failed.push(name);
    console.log(`✗ REPRODUZIDO/FALHOU: ${name}\n    ${(err as Error).message.replace(/\n/g, '\n    ')}`);
  }
};

const db = await createDb();
const mkUser = async (u: string) => {
  const id = randomUUID();
  await db.query("insert into users (id, username, display_name, password_hash, avatar_color) values ($1, $2, $2, 'x', '#fff')", [id, u]);
  return id;
};
const admin = await mkUser('equipe');
const admin2 = await mkUser('fundador');
let staff = ['equipe', 'fundador'];
const count = async (sql: string, p: unknown[] = []) => (await db.query<{ n: number }>(`select count(*)::int as n from ${sql}`, p))[0].n;
const wipe = async () => {
  await db.query('delete from notification_events');
  await db.query('delete from notification_deliveries');
  await db.query('delete from push_subscriptions');
  try {
    await db.query('delete from notification_push_attempts');
  } catch {
    /* tabela ainda não existe (antes da correção) */
  }
  clearTestOutbox();
  staff = ['equipe', 'fundador'];
};
const mk = (o: Record<string, unknown> = {}) => new NotificationEngine(db, { isAdmin: (u) => staff.includes(u), adminUsernames: () => staff, testOutbox: false, maxAttempts: 4, autoKick: false, batch: 5, ...o });
const addSub = (id: string, user = admin) => db.query("insert into push_subscriptions (id, user_id, endpoint, p256dh, auth) values ($1, $2, $3, 'p', 'a')", [id, user, `https://fcm.googleapis.com/fcm/send/${id}`]);
const quick = { socket: async () => ({ result: 'accepted' as const }), webpush: async () => ({ result: 'accepted' as const }) };
const drain = async (e: InstanceType<typeof NotificationEngine>) => {
  let g = 0;
  while ((await e.processBatch()) > 0 && g++ < 30);
};
const makeSender = (plan: Record<string, 'accepted' | 'temporary' | 'permanent'>, log: string[][] = []) => async (_db: unknown, subs: { id: string }[]) => {
  log.push(subs.map((s) => s.id));
  const results = subs.map((s) => ({ id: s.id, result: plan[s.id] ?? ('accepted' as const) }));
  const c = (r: string) => results.filter((x) => x.result === r).length;
  return { total: subs.length, accepted: c('accepted'), temporary: c('temporary'), permanent: c('permanent'), results };
};
/** cria N notificações de uma vez (mesmo created_at, como um lote real) e devolve os ids */
const bulk = async (prefix: string, total: number, user = admin) =>
  (
    await db.query<{ id: string }>(
      `with ev as (
         insert into notification_events (id, type, category, scope, priority, dedupe_key)
         select $1 || 'ev-' || g, 't', 'support', 'admin', 2, $1 || 'ev-' || g from generate_series(1, $3::int) g returning id
       )
       insert into notifications (id, event_id, user_id, scope, category, priority, title, body, target, entity_id)
       select 'n-' || id, id, $2, 'admin', 'support', 2, 'T', 'B', 'admin:support', id from ev returning id`,
      [prefix, user, total],
    )
  ).map((r) => r.id);
const dueNow = (sql = '') => db.query(`update notification_outbox set next_attempt_at = now() - interval '1 second' where status = 'retry' ${sql}`);

// ============================================================================================
// P0-1: entrega parcial para vários dispositivos
// ============================================================================================
await scenario('P0-1 uma inscrição aceita + uma com falha temporária: a fila NÃO fecha como enviada e só a pendente é reenviada', async () => {
  await wipe();
  await addSub('sub-ok');
  await addSub('sub-temp');
  const log: string[][] = [];
  const plan: Record<string, 'accepted' | 'temporary' | 'permanent'> = { 'sub-temp': 'temporary' };
  const e = mk({ pushSender: makeSender(plan, log), maxAttempts: 4 });
  await e.publish({ type: 'support_new', dedupeKey: 'p:1', entityId: 'P1', recipients: [admin] });
  await e.processBatch();
  let wp = (await db.query<any>("select status, attempts from notification_outbox where channel = 'webpush'"))[0];
  eq(wp.status, 'retry', 'com uma inscrição pendente a fila vai para retry (antes: marcada como enviada)');
  eq(log, [['sub-ok', 'sub-temp']], 'primeira rodada: as duas inscrições');
  plan['sub-temp'] = 'accepted'; // o provedor se recupera
  await dueNow();
  await e.processBatch();
  wp = (await db.query<any>("select status, attempts, outcome from notification_outbox where channel = 'webpush'"))[0];
  eq(log[1], ['sub-temp'], 'retentativa: SÓ a inscrição pendente (a aceita não é reenviada)');
  eq([wp.status, wp.outcome], ['sent', 'total'], 'agora sucesso TOTAL');
});

await scenario('P0-1 falha permanente de uma inscrição encerra só ela; o resultado agregado é parcial', async () => {
  await wipe();
  await addSub('a-ok');
  await addSub('b-gone');
  const log: string[][] = [];
  const e = mk({ pushSender: makeSender({ 'b-gone': 'permanent' }, log) });
  await e.publish({ type: 'support_new', dedupeKey: 'p:2', entityId: 'P2', recipients: [admin] });
  await drain(e);
  const wp = (await db.query<any>("select status, outcome from notification_outbox where channel = 'webpush'"))[0];
  eq([wp.status, wp.outcome], ['sent', 'partial'], 'uma aceita e uma encerrada: concluído como PARCIAL');
  eq(log.length, 1, 'sem retentativas inúteis para a inscrição encerrada');
  const dl = await db.query<any>("select status from notification_deliveries where channel = 'webpush' order by id");
  ok(dl.some((d: any) => d.status === 'partial'), 'o histórico registra "partial" (não finge sucesso total)');
});

await scenario('P0-1 todas as inscrições encerradas = falha; nenhuma aceita', async () => {
  await wipe();
  await addSub('x1');
  await addSub('x2');
  const e = mk({ pushSender: makeSender({ x1: 'permanent', x2: 'permanent' }) });
  await e.publish({ type: 'support_new', dedupeKey: 'p:3', entityId: 'P3', recipients: [admin] });
  await drain(e);
  const wp = (await db.query<any>("select status, outcome from notification_outbox where channel = 'webpush'"))[0];
  eq([wp.status, wp.outcome], ['failed', 'none'], 'todas encerradas: falha definitiva, resultado "none"');
});

await scenario('P0-1 falha temporária que esgota as tentativas, com uma já aceita: fecha como parcial (não como enviada total)', async () => {
  await wipe();
  await addSub('ok1');
  await addSub('tmp1');
  const e = mk({ pushSender: makeSender({ tmp1: 'temporary' }), maxAttempts: 2 });
  await e.publish({ type: 'support_new', dedupeKey: 'p:4', entityId: 'P4', recipients: [admin] });
  await e.processBatch();
  await dueNow();
  await e.processBatch();
  const wp = (await db.query<any>("select status, attempts, outcome from notification_outbox where channel = 'webpush'"))[0];
  eq([wp.status, wp.attempts, wp.outcome], ['sent', 2, 'partial'], 'esgotou as tentativas com uma aceita: parcial');
});

await scenario('P0-1 troca de conta entre tentativas: a inscrição que mudou de dono NÃO recebe a retentativa', async () => {
  await wipe();
  await addSub('dev-a');
  await addSub('dev-b');
  const log: string[][] = [];
  const plan: Record<string, 'accepted' | 'temporary' | 'permanent'> = { 'dev-b': 'temporary' };
  const e = mk({ pushSender: makeSender(plan, log) });
  await e.publish({ type: 'support_new', dedupeKey: 'p:5', entityId: 'P5', recipients: [admin] });
  await e.processBatch();
  // o aparelho dev-b passa a ser de outra conta antes da retentativa
  await db.query("update push_subscriptions set user_id = $1 where id = 'dev-b'", [admin2]);
  plan['dev-b'] = 'accepted';
  await dueNow();
  await e.processBatch();
  ok(!log.slice(1).flat().includes('dev-b'), 'a retentativa não vai para a inscrição que agora é de outra conta');
  const wp = (await db.query<any>("select status, outcome from notification_outbox where channel = 'webpush'"))[0];
  eq(wp.status, 'sent', 'a entrega fecha (sem pendências da conta original)');
  eq(wp.outcome, 'total', 'sucesso total para as inscrições que AINDA são da conta (a que saiu não recebe: isolamento)');
  const det = (await db.query<any>("select detail from notification_deliveries where channel = 'webpush' and status = 'provider_accepted'"))[0]?.detail ?? '';
  ok(/saiu/.test(det), `o histórico registra que uma inscrição saiu da conta (${det})`);
});

await scenario('P0-1 inscrição apagada (revogada) entre tentativas: não recebe nem trava a fila', async () => {
  await wipe();
  await addSub('r-ok');
  await addSub('r-del');
  const log: string[][] = [];
  const plan: Record<string, 'accepted' | 'temporary' | 'permanent'> = { 'r-del': 'temporary' };
  const e = mk({ pushSender: makeSender(plan, log) });
  await e.publish({ type: 'support_new', dedupeKey: 'p:6', entityId: 'P6', recipients: [admin] });
  await e.processBatch();
  await db.query("delete from push_subscriptions where id = 'r-del'"); // cancelou a inscrição no aparelho
  await dueNow();
  await e.processBatch();
  ok(!log.slice(1).flat().includes('r-del'), 'inscrição apagada não é mais usada');
  eq((await db.query<any>("select status from notification_outbox where channel = 'webpush'"))[0].status, 'sent', 'a fila fecha');
});

// ============================================================================================
// P0-2: reserva da fila (lease) com dois workers e adaptador lento
// ============================================================================================
await scenario('P0-2 worker lento NÃO sobrescreve o resultado do novo dono da reserva', async () => {
  await wipe();
  const slowCalls: string[] = [];
  const A = mk({ lockSeconds: 1, adapterTimeoutMs: 10_000, adapters: { socket: async () => (slowCalls.push('A'), await sleep(2600), { result: 'retry' as const, detail: 'timeout tardio' }), webpush: async () => ({ result: 'accepted' as const }) } });
  const B = mk({ lockSeconds: 1, adapters: quick });
  await A.publish({ type: 'support_new', dedupeKey: 'l:1', entityId: 'L1', recipients: [admin] });
  const slow = A.processBatch(); // reserva as duas linhas; o socket demora 2,6 s (a reserva é de 1 s)
  await sleep(1500);
  await B.processBatch(); // a reserva de A venceu: B assume e conclui
  const mid = (await db.query<any>("select status, attempts from notification_outbox where channel = 'socket'"))[0];
  eq(mid.status, 'sent', 'B concluiu a linha que A deixou vencer');
  await slow; // A termina tarde, com um resultado de FALHA
  const end = (await db.query<any>("select status, attempts, last_error from notification_outbox where channel = 'socket'"))[0];
  eq(end.status, 'sent', 'o resultado atrasado de A NÃO sobrescreve o de B (antes: voltava para retry)');
  eq(end.last_error, null, '...nem deixa erro gravado');
  const late = await count("notification_deliveries where channel = 'socket' and status = 'temp_failed'");
  eq(late, 0, 'e o histórico não registra a falha tardia de quem perdeu a reserva');
});

await scenario('P0-2 reserva vencida NÃO contorna o máximo de tentativas', async () => {
  await wipe();
  const calls: string[] = [];
  const e = mk({ maxAttempts: 3, adapters: { socket: async () => (calls.push('s'), { result: 'accepted' as const }), webpush: async () => (calls.push('w'), { result: 'accepted' as const }) } });
  await e.publish({ type: 'support_new', dedupeKey: 'l:2', entityId: 'L2', recipients: [admin] });
  await db.query("update notification_outbox set status = 'processing', attempts = 3, locked_until = now() - interval '1 minute'"); // 3 reservas já se perderam
  await e.processBatch();
  eq(calls.length, 0, 'já usou as 3 tentativas: não inicia uma nova entrega');
  eq(await count("notification_outbox where status = 'failed'"), 2, 'termina como falha definitiva (tentativas esgotadas)');
});

await scenario('P0-2 entrega vencida (expires_at) NÃO inicia nova tentativa, mesmo reservada', async () => {
  await wipe();
  const calls: string[] = [];
  const e = mk({ adapters: { socket: async () => (calls.push('s'), { result: 'accepted' as const }), webpush: async () => (calls.push('w'), { result: 'accepted' as const }) } });
  await e.publish({ type: 'support_new', dedupeKey: 'l:3', entityId: 'L3', recipients: [admin] });
  await db.query("update notification_outbox set status = 'processing', attempts = 1, locked_until = now() - interval '1 minute', expires_at = now() - interval '1 second'");
  await e.processBatch();
  eq(calls.length, 0, 'entrega vencida não é reenviada');
  eq(await count("notification_outbox where status = 'expired'"), 2, 'marcada como expirada');
});

await scenario('P0-2 encerrar o servidor libera os itens ainda não processados do lote (sem esperar o lote inteiro)', async () => {
  await wipe();
  const calls: string[] = [];
  const e = mk({ batch: 8, lockSeconds: 60, adapters: { socket: async (c: { outboxId: string }) => (calls.push(c.outboxId), await sleep(400), { result: 'accepted' as const }), webpush: async () => ({ result: 'accepted' as const }) } });
  for (let i = 0; i < 4; i++) await e.publish({ type: 'support_new', dedupeKey: `l:4:${i}`, entityId: `S${i}`, recipients: [admin] });
  const run = e.processBatch();
  await sleep(150);
  const t0 = Date.now();
  await e.stop();
  const took = Date.now() - t0;
  await run.catch(() => {});
  ok(took < 1000, `stop() espera só o item em andamento (levou ${took} ms; antes esperava o lote inteiro)`);
  eq(await count("notification_outbox where status = 'processing'"), 0, 'nenhuma linha fica presa em "processing"');
  const restart = mk({ adapters: quick });
  await drain(restart);
  eq(await count("notification_outbox where status = 'sent'"), 8, 'depois de reiniciar, tudo o que sobrou é entregue');
  eq(await count("notification_outbox where attempts > 1"), 0, 'a tentativa devolvida não foi contada à toa');
});

// ============================================================================================
// P0-3: sincronização depois de reconexão
// ============================================================================================
const ids = { equipe: admin, fundador: admin2 };
const rt = { emitUser: () => {}, isActive: () => false };
const apiEngine = mk({ rt, adapters: quick });
const auth = async (req: any, _res: any, next: any) => {
  const name = req.headers['x-user'];
  if (!name) return next(new HttpError(401, 'Não autenticado.'));
  const [u] = await db.query<{ id: string; username: string }>('select id, username from users where username = $1', [String(name)]);
  req.user = u;
  next();
};
const app = express();
app.use(express.json());
app.use('/api', notificationRoutes({ db, rt, auth, engine: () => apiEngine }));
app.use((err: any, _req: any, res: any, _next: any) => res.status(err instanceof HttpError ? err.status : 500).json({ error: err.message }));
const http = createServer(app);
await new Promise<void>((r) => http.listen(0, r));
const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}/api`;
const get = async (who: string, path: string, method = 'GET', body?: unknown) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-user': who }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as any };
};

await scenario('P0-3 conta offline durante 120 notificações: a recuperação por páginas traz TODAS, sem perder nem duplicar', async () => {
  await wipe();
  // ponto de partida: o cliente já tinha visto uma notificação
  await apiEngine.publish({ type: 'support_new', dedupeKey: 's:start', entityId: 'START', recipients: [admin] });
  const first = (await get('equipe', '/notifications?limit=20')).body;
  const start = first.resumeCursor;
  ok(start && first.newestCursor === undefined, 'a 1ª página informa resumeCursor (e o newestCursor enganoso não existe mais)');
  // ...a conta fica offline e 120 notificações chegam (em lotes, como numa rajada)
  for (let i = 0; i < 6; i++) { await bulk(`burst${i}-`, 20); await sleep(5); }
  // cliente: segue o contrato (páginas em ordem, até acabar)
  const got = new Map<string, number>();
  let cursor: string | null = start;
  for (let guard = 0; guard < 20; guard++) {
    const page: any = (await get('equipe', `/notifications?after=${cursor}&limit=50`)).body;
    for (const it of page.items) got.set(it.id, (got.get(it.id) ?? 0) + 1);
    if (!page.hasMore) break;
    cursor = page.nextAfter;
  }
  const offline = [...got.keys()].filter((id) => id.startsWith('n-burst'));
  eq(offline.length, 120, `recuperou as 120 (veio ${offline.length}; antes: só a página mais nova de 50)`);
  ok([...got.values()].every((v) => v === 1), 'sem itens duplicados');
});

await scenario('P0-3 vários registros com o MESMO timestamp são paginados sem perder nenhum', async () => {
  await wipe();
  await db.query("insert into notification_events (id, type, category, scope, priority, dedupe_key) values ('ev-same', 't', 'support', 'admin', 2, 'same:1')");
  // 130 linhas inseridas numa única instrução: todas com o mesmo created_at
  await bulk('same-', 130);
  const distinct = await count('(select distinct created_at from notifications) x');
  eq(distinct, 1, '(pré-condição) as 130 têm exatamente o mesmo created_at');
  const got = new Set<string>();
  let cursor: string | null = '-'; // do começo
  const seed = Buffer.from(`1970-01-01T00:00:00.000000Z|-`).toString('base64url');
  cursor = seed;
  for (let guard = 0; guard < 20; guard++) {
    const page: any = (await get('equipe', `/notifications?after=${cursor}&limit=50`)).body;
    for (const it of page.items) got.add(it.id);
    if (!page.items.length) break;
    if (!page.hasMore) break;
    cursor = page.nextAfter;
  }
  eq(got.size, 130, `as 130 com o mesmo timestamp chegam (veio ${got.size})`);
});

http.close();
await db.close();
console.log(`\n${failed.length ? `${failed.length} cenário(s) FALHARAM/REPRODUZIDOS` : `TUDO CERTO: ${n} verificações de confiabilidade`}`);
process.exit(failed.length ? 1 : 0);
