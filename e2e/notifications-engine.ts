// Notification Engine (N1), núcleo em processo: banco PGlite temporário, transportes simulados. Nada é enviado de verdade.
// Uso: node --import tsx e2e/notifications-engine.ts
import { randomUUID } from 'node:crypto';
import { tempDir } from './_tmp.mjs';

process.env.DATA_DIR = tempDir('resenha-notif-');
process.env.NODE_ENV = 'test';
const { createDb } = await import('../server/src/db.ts');
const { NotificationEngine, backoffMs, decide, sanitizeError, getTestOutbox, clearTestOutbox } = await import('../server/src/notifications/engine.ts');
const { setEngine, notify } = await import('../server/src/notifications/hub.ts');
const { EVENT_TYPES } = await import('../server/src/notifications/catalog.ts');
const { NOTIFICATION_TARGETS } = await import('../shared/notifications.ts');

let n = 0;
const eq = (a: unknown, b: unknown, m: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`FALHOU: ${m}\n  esperado ${JSON.stringify(b)}\n  veio     ${JSON.stringify(a)}`);
  n++;
};
const ok = (c: unknown, m: string) => eq(!!c, true, m);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const waitUntil = async (fn: () => Promise<boolean>, what: string, ms = 5000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await fn()) return;
    await sleep(50);
  }
  throw new Error(`FALHOU (tempo esgotado): ${what}`);
};

// ============================== 1) funções puras ==============================
const base = { scope: 'admin', category: 'support', priority: 2, channel: 'webpush', mode: null, isAdminNow: true, alreadyRead: false, userActive: false, groupedRecently: false } as const;
const d = (o: Partial<typeof base>) => decide({ ...base, ...o } as never);
eq(d({}), { send: true }, 'padrão: envia');
eq(d({ isAdminNow: false }), { send: false, reason: 'revoked' }, 'privilégio revogado: não envia notificação administrativa');
eq(d({ isAdminNow: false, scope: 'personal' }), { send: true }, 'revogação só atinge as administrativas');
eq(d({ alreadyRead: true }), { send: false, reason: 'already_read' }, 'já lida: não avisa de novo');
eq(d({ mode: 'center' }), { send: false, reason: 'center_only' }, 'só na central');
eq(d({ mode: 'digest' }), { send: false, reason: 'digest_pending' }, 'resumo: sem aviso imediato');
eq(d({ mode: 'off' }), { send: false, reason: 'off' }, 'desligado');
eq(d({ priority: 0, mode: 'off' }), { send: true }, 'P0 ignora a preferência');
eq(d({ priority: 0, mode: 'center' }), { send: true }, 'P0 nunca vai só para a central');
eq(d({ priority: 1, mode: 'digest' }), { send: true }, 'P1 nunca vai para resumo');
eq(d({ priority: 1, mode: 'off' }), { send: true }, 'P1 nunca é desligado');
eq(d({ priority: 1, mode: 'center' }), { send: false, reason: 'center_only' }, 'P1 aceita "só na central"');
eq(d({ category: 'security', priority: 2, mode: 'off' }), { send: true }, 'segurança é travada: ignora desligar');
eq(d({ category: 'infra', priority: 3, mode: 'digest' }), { send: true }, 'infraestrutura é travada: ignora resumo');
eq(d({ userActive: true, priority: 2 }), { send: true }, 'pessoa ativa em um aparelho NÃO cala o P2 no push (poderia ser outro aparelho)');
eq(d({ userActive: true, priority: 1 }), { send: true }, '...nem o P1');
eq(d({ userActive: true, priority: 3 }), { send: false, reason: 'user_active' }, 'P3 com pessoa ativa: o Socket.IO já avisou');
eq(d({ userActive: true, priority: 3, channel: 'socket' }), { send: true }, 'o canal Socket.IO nunca é calado pela presença');
eq(d({ priority: 3, groupedRecently: true }), { send: false, reason: 'coalesced' }, 'P3 repetido no grupo é agrupado');
eq(d({ priority: 2, groupedRecently: true }), { send: true }, 'agrupamento só vale de P3 para baixo');
eq(d({ priority: 3, groupedRecently: true, channel: 'socket' }), { send: true }, 'agrupamento só afeta o push');
// backoff: exponencial com jitter e teto
const rnd = (v: number) => () => v;
eq([backoffMs(1, rnd(1)), backoffMs(2, rnd(1)), backoffMs(3, rnd(1))], [30000, 60000, 120000], 'backoff dobra a cada tentativa');
eq(backoffMs(1, rnd(0)), 15000, 'jitter mínimo = metade');
eq(backoffMs(30, rnd(1)), 3_600_000, 'teto de 1 hora');
ok(backoffMs(4) >= 120000 && backoffMs(4) <= 240000, 'jitter real fica entre metade e o total');
ok(!/https?:|@|\d+\.\d+\.\d+\.\d+|[A-Za-z0-9_-]{24,}/.test(sanitizeError(new Error('falha em https://x.example/y por ana@exemplo.com ip 10.1.2.3 token ABCDEFGHIJKLMNOPQRSTUVWXYZ0123'))), 'erros são sanitizados (url, e-mail, ip, tokens)');
// catálogo: textos genéricos e destinos da lista fechada
for (const [type, t] of Object.entries(EVENT_TYPES)) {
  ok((NOTIFICATION_TARGETS as readonly string[]).includes(t.target), `destino do tipo ${type} está na lista fechada`);
  ok(!/[{}$]|https?:|@/.test(t.title + t.body), `texto do tipo ${type} é fixo e genérico (sem interpolação, URL nem e-mail)`);
}
eq(EVENT_TYPES.report_new.body, 'Uma nova ocorrência aguarda análise da equipe.', 'a denúncia usa o aviso genérico definido');

// ============================== 2) banco e motor ==============================
const db = await createDb();
const mkUser = async (username: string) => {
  const id = randomUUID();
  await db.query("insert into users (id, username, display_name, password_hash, avatar_color) values ($1, $2, $2, 'x', '#fff')", [id, username]);
  return id;
};
const admin1 = await mkUser('equipe');
const admin2 = await mkUser('fundador');
const ana = await mkUser('ana');
let staff = ['equipe', 'fundador'];
const emitted: { userId: string; event: string; payload: any }[] = [];
let activeUsers = new Set<string>();
const rt = { emitUser: (userId: string, event: string, payload: unknown) => void emitted.push({ userId, event, payload }), isActive: (u: string) => activeUsers.has(u) };
const mk = (o: Record<string, unknown> = {}) => new NotificationEngine(db, { rt, isAdmin: (u) => staff.includes(u), adminUsernames: () => staff, testOutbox: true, maxAttempts: 3, tickMs: 60_000, batch: 5, autoKick: false, ...o });
const eng = mk();
const count = async (sql: string, p: unknown[] = []) => (await db.query<{ n: number }>(`select count(*)::int as n from ${sql}`, p))[0].n;
const reset = async () => {
  await db.query('delete from notification_events'); // cascata: notificações, fila
  await db.query('delete from notification_deliveries');
  await db.query('delete from notification_preferences');
  await db.query('delete from push_subscriptions');
  clearTestOutbox();
  emitted.length = 0;
  activeUsers = new Set();
  staff = ['equipe', 'fundador'];
};

// ---- flag desligada: sem motor registrado, notify() não grava nada ----
await notify({ type: 'signup_new', dedupeKey: 'x:1' });
eq(await count('notification_events'), 0, 'motor desligado (sem instância): nada é gravado');

// ---- criação, destinatários e idempotência ----
const a = await eng.publish({ type: 'support_new', dedupeKey: 'support-new:T1', entityId: 'T1', entityType: 'support_ticket' });
eq(a, { created: 2, duplicate: false }, 'cria uma notificação para cada pessoa da equipe');
eq(await count('notification_events'), 1, 'um evento');
eq((await db.query<{ user_id: string }>('select user_id from notifications order by user_id')).map((r) => r.user_id).sort(), [admin1, admin2].sort(), 'só a equipe recebe');
eq(await count('notifications where user_id = $1', [ana]), 0, 'usuário comum NÃO recebe notificação administrativa');
eq(await count('notification_outbox'), 4, 'fila: socket + webpush para cada pessoa');
eq(await count("notification_deliveries where status = 'queued'"), 4, 'cada item da fila nasce com o estado "enfileirada"');
const [row] = await db.query<{ title: string; body: string; target: string; entity_id: string; priority: number }>('select title, body, target, entity_id, priority::int as priority from notifications limit 1');
eq([row.title, row.target, row.entity_id, row.priority], [EVENT_TYPES.support_new.title, 'admin:support', 'T1', 2], 'texto do catálogo, destino fechado, id seguro e prioridade P2');
const dup = await eng.publish({ type: 'support_new', dedupeKey: 'support-new:T1', entityId: 'T1' });
eq(dup, { created: 0, duplicate: true }, 'mesmo acontecimento publicado de novo: deduplicado');
eq(await count('notifications'), 2, 'sem notificações repetidas');
// corrida: 8 publicações simultâneas com a mesma chave
await Promise.all(Array.from({ length: 8 }, () => eng.publish({ type: 'support_new', dedupeKey: 'support-new:RACE', entityId: 'R' })));
eq(await count("notification_events where dedupe_key = 'support-new:RACE'"), 1, 'publicações simultâneas com a mesma chave geram UM evento');
eq(await count("notifications where entity_id = 'R'"), 2, '...e uma notificação por pessoa');
eq(await eng.publish({ type: 'signup_new' as never, dedupeKey: 'k', recipients: [] }), { created: 0, duplicate: false }, 'sem destinatários: nada a criar');
eq(await eng.publish({ type: 'nao_existe' as never, dedupeKey: 'z' }), null, 'tipo fora do catálogo é ignorado');
// prioridade: só dentro do que o tipo permite
await eng.publish({ type: 'report_new', dedupeKey: 'report-new:grave', priority: 1, entityId: 'R1' });
await eng.publish({ type: 'report_new', dedupeKey: 'report-new:muito-grave', priority: 0 as never, entityId: 'R2' });
await eng.publish({ type: 'report_new', dedupeKey: 'report-new:comum', entityId: 'R3' });
await eng.publish({ type: 'support_new', dedupeKey: 'support-new:sobe', priority: 0 as never, entityId: 'S9' });
const prio = Object.fromEntries((await db.query<{ entity_id: string; priority: number }>("select distinct entity_id, priority::int as priority from notifications where entity_id in ('R1','R2','R3','S9')")).map((r) => [r.entity_id, r.priority]));
eq(prio, { R1: 1, R2: 2, R3: 2, S9: 2 }, 'denúncia grave = P1; P0 não é aceito para denúncia; denúncia comum = P2; tipo sem faixa ignora o pedido');

// ---- atomicidade: evento, notificações e fila nascem juntos ----
eq(await count('notification_events e where not exists (select 1 from notifications n where n.event_id = e.id)'), 0, 'nenhum evento sem notificação');
eq(await count('notifications n where not exists (select 1 from notification_outbox o where o.notification_id = n.id)'), 0, 'nenhuma notificação P0–P3 sem fila');
await eng.publish({ type: 'backup_ok', dedupeKey: 'backup-ok:1', entityId: 'B1' });
eq(await count("notification_outbox o join notifications n on n.id = o.notification_id where n.entity_id = 'B1'"), 0, 'P4 (concluído) fica só no histórico: sem fila de entrega');
eq(await count("notifications where entity_id = 'B1'"), 2, '...mas existe na central');

// ---- preferências na criação ----
await reset();
await db.query("insert into notification_preferences (user_id, category, mode) values ($1, 'support', 'off'), ($1, 'reports', 'off')", [admin2]);
await eng.publish({ type: 'support_new', dedupeKey: 'p:1', entityId: 'P1' });
eq(await count('notifications where user_id = $1', [admin2]), 0, 'categoria desligada (P2): a notificação nem é criada para essa pessoa');
eq(await count('notifications where user_id = $1', [admin1]), 1, 'as outras pessoas continuam recebendo');
await eng.publish({ type: 'report_new', dedupeKey: 'p:2', priority: 1, entityId: 'P2' });
eq(await count("notifications where user_id = $1 and entity_id = 'P2'", [admin2]), 1, 'categoria desligada NÃO descarta P1 (denúncia grave)');

// ============================== 3) entrega, retentativas, expiração ==============================
await reset();
// 3a) caminho feliz com os adaptadores de teste (socket + webpush com inscrição)
await db.query("insert into push_subscriptions (id, user_id, endpoint, p256dh, auth) values ('s1', $1, 'https://fcm.googleapis.com/fcm/send/aaa', 'p', 'a')", [admin1]);
await eng.publish({ type: 'support_new', dedupeKey: 'd:1', entityId: 'D1' });
let guard = 0;
while ((await eng.processBatch()) > 0 && guard++ < 10);
eq(await count("notification_outbox where status = 'sent'"), 3, 'enviadas: o socket dos dois e o webpush de quem tem aparelho inscrito');
const out = await db.query<{ channel: string; status: string; user_id: string; last_error: string | null }>('select channel, status, user_id, last_error from notification_outbox order by channel, user_id');
eq(out.filter((o) => o.channel === 'socket').map((o) => o.status), ['sent', 'sent'], 'Socket.IO entregue para os dois');
eq(out.filter((o) => o.channel === 'webpush' && o.user_id === admin2).map((o) => [o.status, o.last_error]), [['suppressed', 'no_device']], 'sem aparelho inscrito: suprimido com o motivo (não é falha)');
const wp = getTestOutbox().filter((i) => i.channel === 'webpush');
eq(wp.length, 1, 'caixa de teste: um webpush (quem tem inscrição)');
eq([wp[0].userId, wp[0].subscriptions, wp[0].title], [admin1, 1, EVENT_TYPES.support_new.title], 'o push vai para a conta certa, com o texto genérico');
eq(emitted.filter((e) => e.event === 'notification:new').length, 2, 'dois avisos em tempo real');
ok(emitted.every((e) => e.payload.unread >= 1 && e.payload.title === EVENT_TYPES.support_new.title), 'o aviso em tempo real traz contador de não lidas e o texto genérico');
const dels = await db.query<{ status: string }>('select status from notification_deliveries order by id');
ok(['queued', 'processing', 'provider_accepted', 'suppressed'].every((s) => dels.some((x) => x.status === s)), 'histórico de entregas: enfileirada, processando, aceita pelo provedor, suprimida');
ok(!dels.some((x) => x.status === 'client_confirmed'), '"confirmada pelo cliente" só existe com confirmação real (nenhuma ainda)');

// 3b) retentativas com backoff e limite; falha definitiva
await reset();
await db.query('delete from push_subscriptions');
const calls: Record<string, number> = {};
let mode: 'retry' | 'fail' | 'ok' = 'retry';
const flaky = mk({
  adapters: {
    socket: async (c: { outboxId: string }) => {
      calls[c.outboxId] = (calls[c.outboxId] ?? 0) + 1;
      if (mode === 'ok') return { result: 'accepted' as const };
      return mode === 'retry' ? { result: 'retry' as const, detail: 'timeout em https://provedor.example/x com 203.0.113.9' } : { result: 'failed' as const, detail: 'recusado' };
    },
    webpush: async () => ({ result: 'accepted' as const }),
  },
});
await flaky.publish({ type: 'support_new', dedupeKey: 'r:1', entityId: 'RT', recipients: [admin1] });
await flaky.processBatch();
let ob = (await db.query<any>("select * from notification_outbox where channel = 'socket'"))[0];
eq([ob.status, ob.attempts], ['retry', 1], 'falha temporária: vai para "retry" com 1 tentativa');
ok(new Date(ob.next_attempt_at).getTime() > Date.now() + 5000, 'a próxima tentativa fica no futuro (backoff)');
ok(!/https?:|203\.0/.test(ob.last_error), 'o erro guardado é sanitizado (sem URL nem IP)');
eq(await flaky.processBatch(), 0, 'antes da hora a linha não é processada de novo');
for (let i = 2; i <= 3; i++) {
  await db.query("update notification_outbox set next_attempt_at = now() - interval '1 second' where channel = 'socket'");
  await flaky.processBatch();
}
ob = (await db.query<any>("select * from notification_outbox where channel = 'socket'"))[0];
eq([ob.status, ob.attempts], ['failed', 3], 'esgotou as 3 tentativas: falha definitiva');
eq(calls[ob.id], 3, 'o transporte foi chamado exatamente 3 vezes');
const dstat = (await db.query<{ status: string }>("select status from notification_deliveries where channel = 'socket' order by id")).map((x) => x.status);
eq(dstat.filter((s) => s === 'temp_failed').length, 2, 'duas falhas temporárias registradas');
eq(dstat.includes('failed'), true, 'e a definitiva');
await db.query("update notification_outbox set next_attempt_at = now() - interval '1 second' where channel = 'socket'");
eq(await flaky.processBatch(), 0, 'falha definitiva nunca é reprocessada');
// falha permanente já na primeira tentativa
await reset();
mode = 'fail';
await flaky.publish({ type: 'support_new', dedupeKey: 'r:2', entityId: 'RT2', recipients: [admin1] });
await flaky.processBatch();
ob = (await db.query<any>("select * from notification_outbox where channel = 'socket'"))[0];
eq([ob.status, ob.attempts], ['failed', 1], 'falha permanente: sem retentativas');
// a indisponibilidade do provedor não impede publicar
eq((await flaky.publish({ type: 'support_new', dedupeKey: 'r:3', entityId: 'RT3', recipients: [admin1] }))?.created, 1, 'publicar continua funcionando com o transporte falhando');

// 3c) expiração
await reset();
await eng.publish({ type: 'support_new', dedupeKey: 'e:1', entityId: 'EX' });
await db.query("update notification_outbox set expires_at = now() - interval '1 minute'");
let called = 0;
const spy = mk({ adapters: { socket: async () => (called++, { result: 'accepted' as const }), webpush: async () => (called++, { result: 'accepted' as const }) } });
await spy.processBatch();
eq(called, 0, 'entrega vencida não é mais enviada');
eq(await count("notification_outbox where status = 'expired'"), 4, 'a fila marca "expirada"');
ok((await count("notification_deliveries where status = 'expired'")) === 4, 'e registra no histórico de entregas');
eq(await count('notifications'), 2, 'a notificação continua na central (só o aviso expirou)');

// 3d) reinício: linha "em processamento" com reserva vencida volta a ser processada; com reserva válida, não
await reset();
await eng.publish({ type: 'support_new', dedupeKey: 'x:1', entityId: 'RS', recipients: [admin1] });
await db.query("update notification_outbox set status = 'processing', attempts = 1, locked_until = now() - interval '1 minute'"); // servidor caiu no meio
const seen: string[] = [];
const after = mk({ adapters: { socket: async (c: { outboxId: string }) => (seen.push(c.outboxId), { result: 'accepted' as const }), webpush: async (c: { outboxId: string }) => (seen.push(c.outboxId), { result: 'accepted' as const }) } });
await after.processBatch();
eq(seen.length, 2, 'depois do reinício, o que estava "em processamento" é retomado');
eq(await count("notification_outbox where status = 'sent' and attempts = 2"), 2, 'a tentativa foi contada de novo (entrega pelo menos uma vez)');
await reset();
await eng.publish({ type: 'support_new', dedupeKey: 'x:2', entityId: 'RS2', recipients: [admin1] });
await db.query("update notification_outbox set status = 'processing', attempts = 1, locked_until = now() + interval '10 minutes'");
seen.length = 0;
await after.processBatch();
eq(seen.length, 0, 'reserva ainda válida (outro worker trabalhando): não é pega');

// 3e) concorrência: dois workers esvaziando a mesma fila, cada linha entregue exatamente uma vez
await reset();
for (let i = 0; i < 20; i++) await eng.publish({ type: 'support_new', dedupeKey: `c:${i}`, entityId: `C${i}` });
const total = await count('notification_outbox');
const hits = new Map<string, number>();
const adapters = {
  socket: async (c: { outboxId: string }) => (await sleep(Math.random() * 8), hits.set(c.outboxId, (hits.get(c.outboxId) ?? 0) + 1), { result: 'accepted' as const }),
  webpush: async (c: { outboxId: string }) => (await sleep(Math.random() * 8), hits.set(c.outboxId, (hits.get(c.outboxId) ?? 0) + 1), { result: 'accepted' as const }),
};
const w1 = mk({ adapters, batch: 7 });
const w2 = mk({ adapters, batch: 7 });
const drain = async (w: InstanceType<typeof NotificationEngine>) => {
  let g = 0;
  while (g++ < 50) if (!(await w.processBatch())) break;
};
await Promise.all([drain(w1), drain(w2), drain(w1), drain(w2)]);
eq(hits.size, total, `dois workers entregaram TODAS as ${total} linhas (nenhuma perdida)`);
ok([...hits.values()].every((v) => v === 1), 'cada linha foi entregue exatamente uma vez (sem duplicar)');
eq(await count("notification_outbox where status = 'sent'"), total, 'todas as linhas terminam em "sent"');

// 3f) revogação: quem deixa a equipe antes da entrega não recebe
await reset();
await eng.publish({ type: 'report_new', dedupeKey: 'v:1', entityId: 'V1' });
staff = ['equipe']; // fundador deixou a equipe
const rv = mk();
while ((await rv.processBatch()) > 0);
const rev = await db.query<{ user_id: string; channel: string; status: string; last_error: string | null }>('select user_id, channel, status, last_error from notification_outbox');
ok(rev.filter((x) => x.user_id === admin2).every((x) => x.status === 'suppressed' && x.last_error === 'revoked'), 'quem perdeu o privilégio não recebe nenhuma entrega (revoked)');
ok(rev.filter((x) => x.user_id === admin1 && x.channel === 'socket').every((x) => x.status === 'sent'), 'quem continua na equipe recebe');
ok(!getTestOutbox().some((i) => i.userId === admin2) && !emitted.some((e) => e.userId === admin2), 'nada saiu para a conta revogada (nem caixa de teste nem Socket.IO)');
// e um evento novo já nasce só para a equipe atual
await eng.publish({ type: 'support_new', dedupeKey: 'v:2', entityId: 'V2' });
eq(await count("notifications where entity_id = 'V2' and user_id = $1", [admin2]), 0, 'evento novo não é criado para quem saiu da equipe');

// 3g) leitura: já lida não gera aviso
await reset();
await eng.publish({ type: 'support_new', dedupeKey: 'l:1', entityId: 'L1', recipients: [admin1] });
await db.query('update notifications set read_at = now()');
seen.length = 0;
await after.processBatch();
eq(seen.length, 0, 'notificação já lida não é enviada');
eq(await count("notification_outbox where status = 'suppressed' and last_error = 'already_read'"), 2, 'suprimida com o motivo "already_read"');

// 3h) presença por pessoa não cala push P2; agrupamento do P3
await reset();
await db.query("insert into push_subscriptions (id, user_id, endpoint, p256dh, auth) values ('s2', $1, 'https://fcm.googleapis.com/fcm/send/bbb', 'p', 'a')", [admin1]);
activeUsers = new Set([admin1]); // admin1 está com o Resenha aberto no computador
await eng.publish({ type: 'support_new', dedupeKey: 'a:1', entityId: 'A1', recipients: [admin1] }); // P2
await eng.publish({ type: 'signup_new', dedupeKey: 'a:2', entityId: 'A2', recipients: [admin1] }); // P3
const act = mk();
while ((await act.processBatch()) > 0);
const pushes = getTestOutbox().filter((i) => i.channel === 'webpush');
eq(pushes.map((p) => p.priority), [2], 'com a pessoa ativa no computador: o P2 AINDA vai para o celular; o P3 não');
await reset();
await db.query("insert into push_subscriptions (id, user_id, endpoint, p256dh, auth) values ('s3', $1, 'https://fcm.googleapis.com/fcm/send/ccc', 'p', 'a') on conflict do nothing", [admin1]);
await eng.publish({ type: 'signup_new', dedupeKey: 'g:1', entityId: 'G1', recipients: [admin1] });
await sleep(20);
await eng.publish({ type: 'signup_new', dedupeKey: 'g:2', entityId: 'G2', recipients: [admin1] });
const grp = mk();
while ((await grp.processBatch()) > 0);
eq(getTestOutbox().filter((i) => i.channel === 'webpush').length, 1, 'duas contas novas seguidas: UM aviso de push (a segunda fica agrupada)');
eq(getTestOutbox().filter((i) => i.channel === 'socket').length, 2, '...mas as duas aparecem em tempo real e na central');
eq(await count("notification_outbox where status = 'suppressed' and last_error = 'coalesced'"), 1, 'a segunda foi suprimida como "coalesced"');

// 3i) preferências no momento da entrega
await reset();
await db.query("insert into push_subscriptions (id, user_id, endpoint, p256dh, auth) values ('s4', $1, 'https://fcm.googleapis.com/fcm/send/ddd', 'p', 'a') on conflict do nothing", [admin1]);
await eng.publish({ type: 'support_new', dedupeKey: 'pf:1', entityId: 'PF', recipients: [admin1] });
await db.query("insert into notification_preferences (user_id, category, mode) values ($1, 'support', 'center')", [admin1]); // mudou de ideia antes da entrega
const pref = mk();
while ((await pref.processBatch()) > 0);
eq(getTestOutbox().length, 0, 'preferência "só na central" mudada antes da entrega vale: nada enviado');
eq(await count("notifications where user_id = $1", [admin1]), 1, '...e a notificação continua na central');

// 3j) troca de conta no mesmo aparelho: a inscrição passa para a conta nova e a antiga deixa de receber ali
await reset();
await db.query("insert into push_subscriptions (id, user_id, endpoint, p256dh, auth) values ('shared', $1, 'https://fcm.googleapis.com/fcm/send/eee', 'p', 'a') on conflict (endpoint) do update set user_id = excluded.user_id", [admin1]);
await db.query("update push_subscriptions set user_id = $1 where id = 'shared'", [ana]); // o mesmo navegador entrou com outra conta (o que /push/subscribe faz)
await eng.publish({ type: 'support_new', dedupeKey: 'sw:1', entityId: 'SW', recipients: [admin1] });
const sw = mk();
while ((await sw.processBatch()) > 0);
eq(getTestOutbox().filter((i) => i.channel === 'webpush').length, 0, 'o aparelho agora é da outra conta: a notificação administrativa NÃO chega nele');
ok((await db.query<any>("select last_error from notification_outbox where channel = 'webpush'"))[0].last_error === 'no_device', 'suprimida como "no_device"');
eq(getTestOutbox().filter((i) => i.userId === ana).length, 0, 'a conta comum nunca recebe a notificação administrativa de outra');

// 3k) orientado a eventos: ocioso = nenhuma consulta ao banco (o Neon pode dormir); publicar entrega sozinho; retentativa agenda UM timer
await reset();
let queries = 0;
const counting = new Proxy(db, { get: (t, k) => (k === 'query' ? (...a: unknown[]) => (queries++, (t.query as (...x: unknown[]) => unknown)(...a)) : (t as any)[k]) }) as typeof db;
let mood: 'ok' | 'retry' = 'ok';
const auto = new NotificationEngine(counting, { rt, isAdmin: (u) => staff.includes(u), adminUsernames: () => staff, testOutbox: true, maxAttempts: 3, tickMs: 3_600_000, adapters: { socket: async () => (mood === 'ok' ? { result: 'accepted' as const } : { result: 'retry' as const, detail: 'fora do ar' }), webpush: async () => ({ result: 'accepted' as const }) } });
auto.start();
await sleep(400); // recuperação do boot
const q0 = queries;
await sleep(900);
eq(queries, q0, 'ocioso: ZERO consultas ao banco (nada de sondagem a cada poucos segundos)');
eq(auto.wakeScheduled, false, 'sem entrega pendente, nenhum timer');
await auto.publish({ type: 'support_new', dedupeKey: 'ev:1', entityId: 'EV1', recipients: [admin1] });
await waitUntil(async () => (await count("notification_outbox where status in ('sent', 'suppressed')")) === 2, 'publicar acorda o worker e entrega sozinho');
ok(true, 'publicar entrega sem ninguém chamar processBatch (acorda sozinho)');
const q1 = queries;
await sleep(900);
ok(queries - q1 <= 1, 'depois de entregar, volta a ficar ocioso (sem sondagem)');
eq(auto.wakeScheduled, false, 'tudo entregue: nenhum timer');
mood = 'retry';
await auto.publish({ type: 'support_new', dedupeKey: 'ev:2', entityId: 'EV2', recipients: [admin1] });
await waitUntil(async () => (await count("notification_outbox where status = 'retry'")) === 1, 'a falha temporária vai para retry');
await sleep(200);
eq(auto.wakeScheduled, true, 'retentativa pendente: UM timer agendado para o horário dela');
await auto.stop();
eq(auto.wakeScheduled, false, 'parar limpa o timer');

// ============================== 4) limpeza e encerramento ==============================
await reset();
await eng.publish({ type: 'support_new', dedupeKey: 'cl:1', entityId: 'CL1', recipients: [admin1] });
await eng.publish({ type: 'support_new', dedupeKey: 'cl:2', entityId: 'CL2', recipients: [admin1] });
await eng.publish({ type: 'support_new', dedupeKey: 'cl:3', entityId: 'CL3', recipients: [admin1] });
await db.query("update notifications set expires_at = now() - interval '1 day' where entity_id = 'CL1'");
await db.query("update notifications set read_at = now() - interval '100 days' where entity_id = 'CL2'");
await db.query("update notification_deliveries set at = now() - interval '20 days'");
await db.query("update notification_events set created_at = now() - interval '200 days' where dedupe_key = 'cl:3'");
await eng.cleanup();
eq((await db.query<{ entity_id: string }>('select entity_id from notifications')).map((r) => r.entity_id), ['CL3'], 'limpeza: expirada e lida há mais de 90 dias saem; a recente fica');
eq(await count('notification_deliveries'), 0, 'limpeza: histórico de entregas com mais de 14 dias sai');
// encerramento limpo: stop() espera o lote em andamento
await reset();
await eng.publish({ type: 'support_new', dedupeKey: 'st:1', entityId: 'ST', recipients: [admin1] });
let finished = false;
const slow = mk({ adapters: { socket: async () => (await sleep(250), (finished = true), { result: 'accepted' as const }), webpush: async () => ({ result: 'accepted' as const }) } });
const running = slow.processBatch();
await sleep(30);
await slow.stop();
ok(finished, 'stop() espera o lote em andamento terminar antes de devolver');
await running;
eq(await slow.publish({ type: 'support_new', dedupeKey: 'st:2', entityId: 'ST2', recipients: [admin1] }), null, 'depois de parado, não aceita novos eventos');
// ligar/desligar via hub
const hubEngine = mk();
setEngine(hubEngine);
await notify({ type: 'signup_new', dedupeKey: 'hub:1', entityId: 'H1' });
eq(await count("notifications where entity_id = 'H1'"), 2, 'com o motor registrado, notify() publica');
setEngine(null);
await notify({ type: 'signup_new', dedupeKey: 'hub:2', entityId: 'H2' });
eq(await count("notifications where entity_id = 'H2'"), 0, 'sem motor (flag desligada), notify() não faz nada e não lança erro');
// nada sensível em nada do que foi gerado
const all = JSON.stringify([await db.query('select * from notifications'), await db.query('select * from notification_events'), await db.query('select * from notification_deliveries'), getTestOutbox()]);
const leak = all.match(/https?:\/\/[^"]{0,40}|@\w+\.\w+|\b\d{1,3}(\.\d{1,3}){3}\b|\bsenha\b|password|\btoken\b/i);
ok(!leak, `nenhum dado sensível (URL, e-mail, IP, token) nas notificações, eventos, histórico e caixa de teste (casou: ${leak?.[0]} em "${leak ? all.slice(Math.max(0, (leak.index ?? 0) - 40), (leak.index ?? 0) + 40) : ''}")`);

console.log(`OK: ${n} verificações do núcleo do Notification Engine`);
await db.close();
process.exit(0);
