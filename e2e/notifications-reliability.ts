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
await mkUser('ana');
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

// ============================================================================================
// Cliente de referência do contrato de sincronização (é assim que o Founder Center / apps devem se comportar)
// ============================================================================================
const makeClient = (who: string) => {
  const c = { seen: new Map<string, any>(), cursor: null as string | null, readCursor: null as string | null, pages: 0, dups: 0 };
  const add = (it: any) => {
    if (c.seen.has(it.id)) c.dups++;
    else c.seen.set(it.id, it);
  };
  return {
    c,
    add,
    /** carga inicial: 1ª página (a mais nova) + cursores de retomada */
    async boot() {
      const first = (await get(who, '/notifications?limit=50')).body;
      first.items.forEach(add);
      c.cursor = first.resumeCursor;
      c.readCursor = first.readCursor;
    },
    /** reconexão: segue as páginas até acabar; só então adota o cursor de retomada */
    async sync(between?: (page: number) => Promise<void>) {
      let cur = c.cursor ?? Buffer.from('1970-01-01T00:00:00.000000Z|-').toString('base64url');
      for (let g = 0; g < 50; g++) {
        const page: any = (await get(who, `/notifications?after=${cur}&limit=50`)).body;
        c.pages++;
        page.items.forEach(add);
        if (between) await between(g);
        if (!page.hasMore) {
          c.cursor = page.resumeCursor;
          break;
        }
        ok(page.resumeCursor === null, 'no meio da recuperação NÃO há resumeCursor (adotá-lo pularia itens)');
        cur = page.nextAfter;
      }
      // estado de leitura feito em outro aparelho
      let since = c.readCursor ?? Buffer.from('1970-01-01T00:00:00.000000Z|-').toString('base64url');
      for (let g = 0; g < 50; g++) {
        const rp: any = (await get(who, `/notifications/read-changes?since=${since}&limit=30`)).body;
        for (const r of rp.items) {
          const it = c.seen.get(r.id);
          if (it) it.read = true;
        }
        if (!rp.hasMore) {
          c.readCursor = rp.readCursor;
          break;
        }
        since = rp.next;
      }
    },
  };
};

await scenario('P0-3 chegadas NOVAS durante a paginação não se perdem (e reconexões repetidas continuam corretas)', async () => {
  await wipe();
  const cl = makeClient('equipe');
  await bulk('base-', 5);
  await cl.boot();
  await bulk('off1-', 120); // offline
  // enquanto o cliente pagina, mais 40 chegam (como no uso real)
  await cl.sync(async (g) => {
    if (g === 0) await bulk('mid-', 40);
  });
  await cl.sync(); // 2ª reconexão: pega o que chegou no meio
  await bulk('off2-', 30);
  await cl.sync(); // 3ª
  await cl.sync(); // 4ª, sem novidade: nada muda
  const want = await count('notifications where user_id = $1', [admin]);
  eq(cl.c.seen.size, want, `o cliente tem as ${want} (sem perder nenhuma)`);
  ok([...cl.c.seen.keys()].every((id) => id.startsWith('n-')), 'só ids estáveis das notificações');
});

await scenario('P0-3 eventos do Socket.IO duplicados e fora de ordem + páginas: a lista final não duplica', async () => {
  await wipe();
  const cl = makeClient('equipe');
  await cl.boot();
  const created = await bulk('sock-', 12);
  const itemOf = (id: string) => ({ id });
  // socket entrega repetido e embaralhado (o contador "unread" do evento é só informativo)
  const events = [...created, ...created.slice(0, 5), ...created.slice().reverse()];
  for (const e of events) cl.add(itemOf(e));
  await cl.sync(); // a recuperação traz as mesmas, deduplicadas por id
  eq(cl.c.seen.size, 12, 'exatamente 12 itens distintos');
  // o que o servidor devolve para o MESMO id tem conteúdo igual (estável)
  const a = (await get('equipe', `/notifications/${created[0]}`)).body;
  const b = (await get('equipe', `/notifications/${created[0]}`)).body;
  eq(a, b, 'detalhe estável (idempotente)');
});

await scenario('P0-3 leitura em outro aparelho sincroniza por read-changes (idempotente, paginado)', async () => {
  await wipe();
  const a = makeClient('equipe'); // aparelho A
  const b = makeClient('equipe'); // aparelho B
  const made = await bulk('rd-', 70);
  await a.boot();
  await b.boot();
  // o aparelho A marca todas como lidas (em dois lotes)
  const mr = await get('equipe', '/notifications/read', 'POST', { ids: made.slice(0, 50) });
  eq(mr.body.unread, 20, 'A marcou 50');
  await sleep(5);
  await get('equipe', '/notifications/read', 'POST', { all: true });
  await b.sync();
  await b.sync(); // repetir é inofensivo
  // B só vê as 50 primeiras da página inicial (limit=50); as demais vêm como não lidas via recuperação e então marcadas
  ok(made.every((m) => b.c.seen.get(m) === undefined || b.c.seen.get(m).read === true), 'nada que B conhece fica como não lido');
  const rc: any = (await get('equipe', '/notifications/read-changes?limit=10')).body;
  eq([rc.items.length, rc.hasMore], [10, true], 'read-changes pagina');
  eq((await get('ana', '/notifications/read-changes')).body.items, [], 'outra conta (e a comum) não vê nada');
});

await scenario('P1-6 "received" é idempotente e confirmar NÃO é ler', async () => {
  await wipe();
  const e = mk({ rt, adapters: quick });
  await e.publish({ type: 'support_new', dedupeKey: 'rcv:1', entityId: 'R1' });
  await drain(e);
  const nid = (await db.query<{ id: string }>("select id from notifications where user_id = $1 limit 1", [admin]))[0].id;
  const r1 = await get('equipe', `/notifications/${nid}/received`, 'POST', { channel: 'socket' });
  const r2 = await get('equipe', `/notifications/${nid}/received`, 'POST', { channel: 'socket' });
  const r3 = await get('equipe', `/notifications/${nid}/received`, 'POST', { channel: 'socket' });
  eq([r1.body.first, r2.body.first, r3.body.first], [true, false, false], 'só a 1ª confirmação conta');
  eq(await count("notification_deliveries where status = 'client_confirmed' and notification_id = $1", [nid]), 1, 'um único registro de confirmação');
  eq((await get('equipe', `/notifications/${nid}`)).body.item.read, false, 'confirmada pelo cliente continua NÃO lida');
  eq((await get('fundador', `/notifications/${nid}/received`, 'POST', { channel: 'socket' })).status, 404, 'outra conta não confirma a notificação alheia');
});

await scenario('P1-6 socket: "no_client" sem ninguém conectado, "emitted" com cliente (nunca "accepted" falso)', async () => {
  await wipe();
  const online = new Set<string>();
  const emitted: string[] = [];
  const rt2 = { emitUser: (u: string) => void emitted.push(u), isActive: () => false, connectedCount: (u: string) => (online.has(u) ? 1 : 0) };
  const e = mk({ rt: rt2 });
  online.add(admin); // só a conta "equipe" está conectada
  await e.publish({ type: 'support_new', dedupeKey: 'honest:1', entityId: 'H1', recipients: [admin, admin2] });
  await drain(e);
  const st = async (u: string) => (await db.query<{ status: string; outcome: string | null }>("select o.status, o.outcome from notification_outbox o where o.user_id = $1 and o.channel = 'socket'", [u]))[0];
  eq((await st(admin)).outcome, 'emitted', 'com cliente conectado: "emitida" (não é "aceita" nem "lida")');
  eq((await st(admin2)).outcome, 'none', 'sem cliente: nenhuma conexão ativa');
  eq(await count("notification_deliveries d join notifications n on n.id = d.notification_id where d.channel = 'socket' and d.status = 'emitted' and n.user_id = $1", [admin]), 1, 'histórico registra "emitted"');
  eq(await count("notification_deliveries d join notifications n on n.id = d.notification_id where d.channel = 'socket' and d.status = 'no_client' and n.user_id = $1", [admin2]), 1, 'histórico registra "no_client"');
  eq(await count("notification_deliveries where status = 'accepted' and channel = 'socket'"), 0, 'socket nunca diz "aceita pelo provedor"');
});

// ============================================================================================
// P1-5: consistência entre o fato de negócio e o aviso
// ============================================================================================
await scenario('P1-5 fato sem aviso (processo caiu entre os dois passos) é recuperado pela reconciliação, sem duplicar', async () => {
  await wipe();
  await db.query('delete from support_tickets');
  await db.query('delete from reports');
  await db.query('delete from supporters');
  const ana = await mkUser(`ana${Math.floor(Math.random() * 1e6)}`);
  // o motor foi ligado há 3 dias: a janela de reconciliação é de 48 h
  await db.query(`insert into app_settings (name, value) values ('notifications_enabled_at', to_jsonb((now() - interval '3 days')::text)) on conflict (name) do update set value = excluded.value`);
  const t = (id: string, status: string, ago: string) =>
    db.query(`insert into support_tickets (id, user_id, category, subject, status, created_at) values ($1, $2, 'bug', 'x', $3, now() - $4::interval)`, [id, ana, status, ago]);
  await t('T-ok', 'open', '1 hour'); // fato sem aviso: deve ser recuperado
  await t('T-old', 'open', '5 days'); // antigo demais: ignorado
  await t('T-done', 'answered', '1 hour'); // já respondido: o estado de negócio manda
  await db.query(`insert into reports (id, reporter_id, target_type, target_id, reason) values ('R-grave', $1, 'user', 'x', 'minors'), ('R-comum', $1, 'user', 'y', 'spam')`, [ana]);
  const claimed = new Date(Date.now() - 3600_000).toISOString();
  await db.query(`insert into supporters (user_id, code, status, claimed_at) values ($1, 'cod', 'pending', $2)`, [ana, claimed]);
  const e = mk();
  const r1 = await e.reconcile();
  const types = await db.query<{ type: string; entity_id: string; priority: number }>('select e.type, e.entity_id, e.priority::int as priority from notification_events e order by e.type, e.entity_id');
  const has = (type: string, entity: string) => types.some((x) => x.type === type && x.entity_id === entity);
  ok(has('support_new', 'T-ok'), 'chamado aberto sem aviso foi recuperado');
  ok(!has('support_new', 'T-old'), 'chamado antigo (fora da janela) ignorado');
  ok(!has('support_new', 'T-done'), 'chamado já respondido não gera aviso atrasado');
  eq(types.find((x) => x.entity_id === 'R-grave')?.priority, 1, 'denúncia grave recuperada com P1');
  eq(types.find((x) => x.entity_id === 'R-comum')?.priority, 2, 'denúncia comum recuperada com P2');
  ok(has('apoio_pending', ana), 'apoio pendente recuperado');
  const r2 = await e.reconcile();
  eq([r1.published > 0, r2.published], [true, 0], 'rodar de novo não duplica (idempotente)');
  // a chave do produtor (apoio.ts) é a mesma que a reconciliação usa: sem aviso duplicado quando o produtor já tinha publicado
  const key = (await db.query<{ k: string }>(`select 'apoio-pending:' || user_id || ':' || (extract(epoch from claimed_at) * 1000000)::bigint as k from supporters where user_id = $1`, [ana]))[0].k;
  eq((await e.publish({ type: 'apoio_pending', dedupeKey: key, entityId: ana }))?.duplicate, true, 'a chave determinística do produtor coincide com a da reconciliação');
  eq(e.reconcileStats.runs, 2, 'estatística de execuções');
});

await scenario('P1-5 falha ao publicar NÃO é escondida: contada e visível nos diagnósticos, sem dados sensíveis', async () => {
  await wipe();
  const before = apiEngine.publishFailureCount;
  const bad = await apiEngine.publish({ type: 'support_new', dedupeKey: 'bad:1', recipients: 5 as unknown as string[] });
  eq(bad, null, 'publish não lança (o fluxo de negócio segue)');
  eq(apiEngine.publishFailureCount, before + 1, 'a falha foi contada');
  const d = (await get('equipe', '/notifications/diagnostics')).body;
  ok(d.health.publishFailures >= 1, 'diagnóstico mostra o número de falhas');
  ok(d.health.lastPublishFailures.length >= 1 && d.health.lastPublishFailures.every((f: any) => f.type && f.at && typeof f.error === 'string'), 'e as últimas, com tipo/hora/classe do erro');
  ok(d.health.reconcile && 'runs' in d.health.reconcile, 'e a situação da reconciliação');
  const raw = JSON.stringify(d);
  ok(!/endpoint|p256dh|auth_key|https?:\/\/|fcm\.googleapis|subscription_id/i.test(raw), 'diagnóstico não expõe endpoints, chaves, urls nem ids de inscrição');
  eq((await get('ana', '/notifications/diagnostics')).status, 404, 'usuário comum não acessa os diagnósticos');
});

http.close();
await db.close();
console.log(`\n${failed.length ? `${failed.length} cenário(s) FALHARAM/REPRODUZIDOS` : `TUDO CERTO: ${n} verificações de confiabilidade`}`);
process.exit(failed.length ? 1 : 0);
