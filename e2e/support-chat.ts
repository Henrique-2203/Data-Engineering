// Suporte conversacional (N3.1): conversa contínua no MESMO chamado, "Funcionou!" / "Ainda preciso de ajuda", encerrar e reabrir com limites,
// contadores e ocorrências, notificações sem duplicidade e sem conteúdo privado, acesso indevido e concorrência. API real em processo
// (Express + PGlite temporário). Uso: node --import tsx e2e/support-chat.ts
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tempDir } from './_tmp.mjs';

process.env.DATA_DIR = tempDir('resenha-support-chat-');
process.env.NODE_ENV = 'test';
process.env.PLATFORM_ADMINS = 'equipe,fundador';
process.env.PUSH_TEST_OUTBOX = '1';
const express = (await import('express')).default;
const { createDb } = await import('../server/src/db.ts');
const { NotificationEngine } = await import('../server/src/notifications/engine.ts');
const { setEngine } = await import('../server/src/notifications/hub.ts');
const { registerSupportRoutes } = await import('../server/src/support.ts');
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
const ids = { equipe: await mk('equipe'), fundador: await mk('fundador'), ana: await mk('ana'), bia: await mk('bia'), caio: await mk('caio') };
const emitted: { to: string; ev: string; p: any }[] = [];
const rt: any = { emitUser: (to: string, ev: string, p: any) => emitted.push({ to, ev, p }), isActive: () => false };
const eng = new NotificationEngine(db, { isAdmin: (u) => ['equipe', 'fundador'].includes(u), adminUsernames: () => ['equipe', 'fundador'], testOutbox: false, autoKick: false });
setEngine(eng);
eng.ops.minRefreshMs = 0;
const app = express();
app.use(express.json());
const r = express.Router();
const auth = async (req: any, _res: any, next: any) => {
  const name = req.headers['x-user'];
  if (!name) return next(new HttpError(401, 'Não autenticado.'));
  const [u] = await db.query<{ id: string; username: string }>('select id, username from users where username = $1', [String(name)]);
  req.user = u;
  next();
};
registerSupportRoutes(r, db, rt, auth as any);
registerPushRoutes(r, db, auth as any);
app.use('/api', r);
app.use((err: any, _req: any, res: any, _next: any) => res.status(err instanceof HttpError ? err.status : 500).json({ error: err.message }));
const http = createServer(app);
await new Promise<void>((res) => http.listen(0, res));
const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}/api`;
const call = async (who: string | null, method: string, path: string, body?: unknown) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { 'x-user': who } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as any };
};
const cnt = async (sql: string, p: unknown[] = []) => (await db.query<{ n: number }>(`select count(*)::int as n from ${sql}`, p))[0].n;
await db.query("insert into push_subscriptions (id, user_id, endpoint, p256dh, auth) values ('s-ana', $1, 'https://fcm.googleapis.com/fcm/send/ana', 'p', 'a')", [ids.ana]);

// ============ 1. conversa contínua no MESMO chamado ============
const open1 = await call('ana', 'POST', '/support', { category: 'bug', subject: 'A call corta o áudio', message: 'Texto privado da ana: SEGREDO-CHAMADO-111.' });
const T = open1.body.ticket.id as string;
eq(open1.body.ticket.status, 'open', 'abrir: aguardando a equipe');
const say = async (who: string, text: string, extra: object = {}) => call(who, 'POST', `/support/${T}/messages`, { message: text, ...extra });
let r1 = await say('equipe', 'Ligue a supressão de ruído em Configurações.');
eq([r1.status, r1.body.ticket.status, r1.body.ticket.unread], [200, 'answered', true], 'a equipe responde: aguardando a PESSOA (e com resposta nova)');
let r2 = await say('ana', 'Fiz isso mas continua cortando.');
eq([r2.status, r2.body.ticket.status, r2.body.ticket.unread], [200, 'open', false], 'a pessoa responde no MESMO chamado: volta para a fila da equipe');
await eng.ops.refresh(true); // a ocorrência nasce enquanto o chamado aguarda a equipe
let r3 = await say('equipe', 'Atualize o app para a versão mais nova.');
eq(r3.body.ticket.status, 'answered', 'a equipe responde de novo');
const hist = (await call('ana', 'GET', '/support')).body.tickets[0];
eq(hist.messages.map((m: any) => [m.fromTeam, m.kind]), [[false, 'message'], [true, 'message'], [false, 'message'], [true, 'message']], 'histórico completo e em ordem, com o remetente de cada mensagem');
eq(await cnt('support_tickets'), 1, 'continuou no mesmo chamado (nenhum chamado novo)');

// ============ 2. contadores: "aguardando a equipe" x "aguardando a pessoa" ============
eq((await call('equipe', 'GET', '/admin/support/count')).body, { open: 0, answered: 1 }, 'respondido NÃO conta como pendência da equipe (aguarda a pessoa)');
eq((await call('equipe', 'GET', '/admin/support?status=answered')).body.tickets.length, 1, 'e continua consultável ("aguardando a pessoa")');
eq((await call('equipe', 'GET', '/admin/support?status=all')).body.tickets.length, 1, 'filtro "todos"');
eq((await call('equipe', 'GET', `/admin/support/${T}`)).body.ticket.id, T, 'acesso direto ao chamado (Founder Center / notificação)');
await eng.ops.refresh(true);
let occ = (await db.query<any>(`select state, resolution_reason from ops_occurrences where key = $1`, [`support:${T}`]))[0];
ok(occ.state === 'resolved' && /aguardando a pessoa/.test(occ.resolution_reason) && /ainda não está encerrado/.test(occ.resolution_reason), 'operações: resposta tira da fila da equipe, mas o motivo diz que NÃO está encerrado');
await say('ana', 'Atualizei e ainda não resolveu.');
await eng.ops.refresh(true);
occ = (await db.query<any>(`select state, reopen_count from ops_occurrences where key = $1`, [`support:${T}`]))[0];
eq([occ.state, occ.reopen_count], ['pending', 1], 'nova mensagem da pessoa: a MESMA ocorrência volta para a fila da equipe');
eq((await call('equipe', 'GET', '/admin/support/count')).body, { open: 1, answered: 0 }, 'contador: 1 aguardando a equipe, 0 aguardando a pessoa');

// ============ 3. "Ainda preciso de ajuda" e "Funcionou!" ============
await say('equipe', 'Tente reiniciar o roteador.');
const need = await call('ana', 'POST', `/support/${T}/need-help`, { message: 'Reiniciei o roteador e o áudio ainda corta.' });
eq([need.status, need.body.ticket.status, need.body.ticket.messages.at(-1).kind], [200, 'open', 'still_needs_help'], '"Ainda preciso de ajuda": volta à fila da equipe, com o texto e o evento na conversa');
eq((await call('ana', 'POST', `/support/${T}/need-help`, { message: 'a' })).status, 400, 'exige explicar (mensagem curta recusada)');
await say('equipe', 'Conseguimos reproduzir; corrigimos agora.');
const solved = await call('ana', 'POST', `/support/${T}/resolve`, {});
eq([solved.status, solved.body.ticket.status, solved.body.ticket.closedBy, solved.body.ticket.messages.at(-1).kind], [200, 'closed', 'user', 'solved'], '"Funcionou!": encerra (por quem confirmou) e registra o evento na conversa');
eq((await call('ana', 'POST', `/support/${T}/resolve`, {})).body.ticket.messages.filter((m: any) => m.kind === 'solved').length, 1, 'confirmar de novo é idempotente (um único evento)');
eq((await call('equipe', 'GET', '/admin/support/count')).body, { open: 0, answered: 0 }, 'encerrado: fora das duas contagens');
await eng.ops.refresh(true);
occ = (await db.query<any>(`select state, resolution_reason from ops_occurrences where key = $1`, [`support:${T}`]))[0];
ok(occ.state === 'resolved' && /encerrado \(resolução efetiva\)/.test(occ.resolution_reason), 'operações: o ENCERRAMENTO efetivo é distinguível da simples resposta');

// ============ 4. encerrado: só reabrindo (ação explícita, com limites) ============
eq((await say('ana', 'mais uma coisa')).status, 409, 'mensagem em chamado encerrado: 409 (precisa reabrir)');
eq((await say('equipe', 'ping')).status, 409, '...vale também para a equipe');
eq((await call('ana', 'POST', `/support/${T}/reopen`, {})).status, 400, 'reabrir exige explicar o motivo');
const before = (await call('ana', 'GET', '/support')).body.tickets[0].messages.length;
const re1 = await call('ana', 'POST', `/support/${T}/reopen`, { message: 'O problema voltou depois de uma semana.' });
eq([re1.status, re1.body.ticket.status, re1.body.ticket.reopenCount, re1.body.ticket.closedBy], [200, 'open', 1, null], 'reabrir (explícito): volta à fila da equipe');
eq(re1.body.ticket.messages.length, before + 1, 'o histórico anterior foi PRESERVADO (+ a mensagem de reabertura)');
eq(re1.body.ticket.messages.at(-1).kind, 'reopened', 'e a reabertura aparece na conversa');
eq((await call('ana', 'POST', `/support/${T}/reopen`, { message: 'de novo' })).status, 409, 'reabrir um chamado que não está encerrado: 409');
// limite de reaberturas
for (let i = 0; i < 2; i++) {
  await call('equipe', 'POST', `/support/${T}/close`, {});
  eq((await call('ana', 'POST', `/support/${T}/reopen`, { message: `volta ${i}` })).status, 200, `reabertura ${i + 2} permitida`);
}
await call('equipe', 'POST', `/support/${T}/close`, {});
const tc = (await call('ana', 'GET', '/support')).body.tickets[0];
eq([tc.status, tc.closedBy, tc.canReopen, tc.messages.at(-1).kind], ['closed', 'team', false, 'closed_by_team'], 'encerrado pela equipe: quem encerrou fica registrado e, no limite, não pode mais reabrir');
const lim = await call('ana', 'POST', `/support/${T}/reopen`, { message: 'quarta vez' });
ok(lim.status === 409 && /no máximo 3 vezes/.test(lim.body.error), 'limite de 3 reaberturas: 409 com explicação (abra um novo chamado)');
// janela de 30 dias
const T2 = (await call('ana', 'POST', '/support', { category: 'idea', subject: 'Sugestão de tema', message: 'Gostaria de um tema novo.' })).body.ticket.id;
await call('ana', 'POST', `/support/${T2}/resolve`, {});
await db.query(`update support_tickets set closed_at = now() - interval '31 days' where id = $1`, [T2]);
const old = await call('ana', 'POST', `/support/${T2}/reopen`, { message: 'tarde demais' });
ok(old.status === 409 && /30 dias/.test(old.body.error), 'depois de 30 dias não reabre (abra um novo)');
eq((await call('ana', 'GET', '/support')).body.tickets.find((x: any) => x.id === T2).canReopen, false, '`canReopen` falso para a interface esconder o botão');

// ============ 5. acesso indevido e permissões ============
const T3 = (await call('bia', 'POST', '/support', { category: 'bug', subject: 'Chamado da bia', message: 'Conteúdo da bia.' })).body.ticket.id;
eq([(await call('caio', 'POST', `/support/${T3}/messages`, { message: 'intrometida' })).status, (await call('caio', 'POST', `/support/${T3}/resolve`, {})).status, (await call('caio', 'POST', `/support/${T3}/need-help`, { message: 'intrometida' })).status, (await call('caio', 'POST', `/support/${T3}/reopen`, { message: 'intrometida' })).status, (await call('caio', 'POST', `/support/${T3}/close`, {})).status], [404, 404, 404, 404, 404], 'terceiros não leem, escrevem, resolvem, reabrem nem encerram o chamado de outra pessoa');
eq((await call('caio', 'GET', '/support')).body.tickets.length, 0, 'a listagem só traz os próprios chamados');
eq([(await call('ana', 'GET', '/admin/support')).status, (await call('ana', 'GET', `/admin/support/${T3}`)).status, (await call('ana', 'GET', '/admin/support/count')).status], [404, 404, 404], 'usuário comum: rotas da equipe 404');
eq((await call('equipe', 'POST', `/support/${T3}/resolve`, {})).status, 404, 'a equipe NÃO age como a pessoa ("Funcionou!" é só do dono)');
eq((await call('equipe', 'POST', `/support/${T3}/need-help`, { message: 'fingindo ser a pessoa' })).status, 404, '...nem "Ainda preciso de ajuda"');
eq([(await call(null, 'GET', '/support')).status, (await call('ana', 'POST', "/support/x'--/messages", { message: 'abc' })).status], [401, 404], 'sem login: 401; id inválido: 404');
eq((await call('equipe', 'POST', `/support/${T3}/close`, {})).body.ticket.closedBy, 'team', 'a equipe pode encerrar (registrado como equipe)');

// ============ 6. duplicidade (clientId) e concorrência ============
const T4 = (await call('bia', 'POST', '/support', { category: 'call', subject: 'Chamado de concorrência', message: 'Começo da conversa.' })).body.ticket.id;
await call('equipe', 'POST', `/support/${T4}/messages`, { message: 'Resposta inicial da equipe.' });
const cid = 'abcd1234-dup-' + randomUUID().slice(0, 8);
const dup = await Promise.all([1, 2, 3, 4].map(() => call('bia', 'POST', `/support/${T4}/messages`, { message: 'Envio repetido por duplo toque.', clientId: cid })));
eq(dup.every((d) => d.status === 200), true, 'quatro envios com o mesmo clientId: todos respondem bem');
eq(await cnt(`support_messages where ticket_id = $1 and body = 'Envio repetido por duplo toque.'`, [T4]), 1, '...e só UMA mensagem é gravada');
eq(await cnt(`notification_events where type = 'support_user_reply' and entity_id = $1`, [T4]), 1, 'e só UM aviso para a equipe (sem duplicidade)');
// envio x encerramento x reabertura em paralelo: nada se perde e os estados continuam coerentes
const race = await Promise.all([call('bia', 'POST', `/support/${T4}/messages`, { message: 'mensagem na corrida' }), call('bia', 'POST', `/support/${T4}/resolve`, {}), call('equipe', 'POST', `/support/${T4}/messages`, { message: 'resposta na corrida' })]);
const final = (await call('bia', 'GET', '/support')).body.tickets.find((x: any) => x.id === T4);
ok(race.every((x) => [200, 409].includes(x.status)), 'corrida: cada chamada termina em 200 ou 409 (nunca erro 500)');
ok(final.status === 'closed' || final.status === 'open' || final.status === 'answered', 'estado final válido');
const afterClose = final.messages.findIndex((m: any) => m.kind === 'solved');
if (afterClose >= 0) eq(final.messages.slice(afterClose + 1).filter((m: any) => m.kind === 'message').length, 0, 'NENHUMA mensagem comum foi gravada DEPOIS do encerramento (só reabrindo)');
const ids2 = final.messages.map((m: any) => m.id);
eq(new Set(ids2).size, ids2.length, 'sem mensagens duplicadas');
const reCid = 'reopen-' + randomUUID().slice(0, 8);
if (final.status === 'closed') {
  const rr = await Promise.all([1, 2, 3].map(() => call('bia', 'POST', `/support/${T4}/reopen`, { message: 'Reabrindo em paralelo.', clientId: reCid })));
  eq(rr.filter((x) => x.status === 200).length, 1, 'três reaberturas simultâneas: só UMA vale (as outras recebem 409: já não está encerrado)');
  eq(await cnt(`support_messages where ticket_id = $1 and kind = 'reopened'`, [T4]), 1, '...e uma única mensagem de reabertura');
}

// ============ 7. notificações: sem duplicidade e sem conteúdo privado nos avisos externos ============
const out = (await (await fetch(base + '/push/test-outbox')).json()).items as { userId: string; payload: any }[];
const toAna = out.filter((o) => o.userId === ids.ana);
ok(toAna.length >= 3, `a pessoa recebeu avisos de push das respostas da equipe (${toAna.length})`);
ok(toAna.every((o) => o.payload.tag === `support:${T}` || o.payload.tag.startsWith('support:')) && toAna.every((o) => !!o.payload.sid), 'cada aviso aponta para o chamado (sid) para abrir direto');
const wire = JSON.stringify(out);
ok(!/SEGREDO-CHAMADO-111|A call corta o áudio|Ligue a supressão|Conteúdo da bia/.test(wire), 'avisos externos (push) NÃO carregam assunto nem texto do chamado');
eq(await cnt(`notification_events where type = 'support_new'`), 4, 'um aviso de "novo chamado" por chamado (4)');
const notifText = JSON.stringify(await db.query('select title, body from notifications'));
ok(!/SEGREDO-CHAMADO-111|A call corta o áudio/.test(notifText), 'notificações da central também são genéricas');
ok(emitted.some((e) => e.ev === 'support:update' && e.to === ids.ana), 'a pessoa é avisada em tempo real quando a equipe responde');
ok(emitted.some((e) => e.ev === 'support:sync' && e.to === ids.ana), 'e os OUTROS aparelhos dela sincronizam quando ela age (Funcionou/reabrir/enviar)');
ok(emitted.some((e) => e.ev === 'support:changed' && e.to === ids.equipe), 'a equipe recebe o evento do chamado alterado (painel atualiza sem polling)');
const lastCount = emitted.filter((e) => e.ev === 'support:count' && e.to === ids.equipe).at(-1)!.p;
ok('open' in lastCount && 'answered' in lastCount, 'o contador da equipe traz aguardando-equipe e aguardando-pessoa');

http.close();
await db.close();
console.log(`\nOK: ${n} verificações do suporte conversacional`);
process.exit(0);
