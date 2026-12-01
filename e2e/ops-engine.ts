// Central de operações (N3): ocorrências, agrupamento, estados, detectores, P0 conservador, permissões e concorrência.
// API real em processo (Express + PGlite temporário). Nada de produção. Uso: node --import tsx e2e/ops-engine.ts
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tempDir } from './_tmp.mjs';

process.env.DATA_DIR = tempDir('resenha-ops-');
process.env.NODE_ENV = 'test';
const express = (await import('express')).default;
const { createDb } = await import('../server/src/db.ts');
const { NotificationEngine } = await import('../server/src/notifications/engine.ts');
const { notificationRoutes } = await import('../server/src/notifications/routes.ts');
const { HttpError } = await import('../server/src/http.ts');

let n = 0;
const eq = (a: unknown, b: unknown, m: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`FALHOU: ${m}\n  esperado ${JSON.stringify(b)}\n  veio     ${JSON.stringify(a)}`);
  n++;
  console.log(`✓ ${m}`);
};
const ok = (c: unknown, m: string) => eq(!!c, true, m);

const db = await createDb();
const mkUser = async (u: string) => {
  const id = randomUUID();
  await db.query("insert into users (id, username, display_name, password_hash, avatar_color) values ($1, $2, $2, 'x', '#fff')", [id, u]);
  return id;
};
const ids = { equipe: await mkUser('equipe'), fundador: await mkUser('fundador'), ana: await mkUser('ana'), bia: await mkUser('bia') };
let staff = ['equipe', 'fundador'];
const quick = { socket: async () => ({ result: 'accepted' as const }), webpush: async () => ({ result: 'accepted' as const }) };
const mkEngine = () => new NotificationEngine(db, { isAdmin: (u) => staff.includes(u), adminUsernames: () => staff, testOutbox: false, autoKick: false, adapters: quick });
let eng = mkEngine();
eng.ops.minRefreshMs = 0;
// fontes controladas pelo teste (o servidor real injeta as verdadeiras em routes.ts)
let capList: { key: string; pct: number }[] | null = [];
let capThrows = false;
let emailState: { configured: boolean; lastOkAt: string | null; lastError: { at: string } | null } | null = { configured: true, lastOkAt: null, lastError: { at: new Date().toISOString() } };
let backupOn = true;
const wire = (e: InstanceType<typeof NotificationEngine>) => {
  e.ops.sources = {
    ...e.ops.sources,
    capacity: async () => {
      if (capThrows) throw new Error('falha simulada https://exemplo.invalid/token-secreto-0123456789abcdef');
      return capList;
    },
    email: () => emailState,
    backupConfigured: () => backupOn,
  };
};
wire(eng);
const app = express();
app.use(express.json());
app.use(
  '/api',
  notificationRoutes({
    db,
    rt: { emitUser: () => {}, isActive: () => false },
    auth: async (req: any, _res: any, next: any) => {
      const name = req.headers['x-user'];
      if (!name) return next(new HttpError(401, 'Não autenticado.'));
      const [u] = await db.query<{ id: string; username: string }>('select id, username from users where username = $1', [String(name)]);
      req.user = u;
      next();
    },
    engine: () => eng,
  }),
);
app.use((err: any, _req: any, res: any, _next: any) => res.status(err instanceof HttpError ? err.status : 500).json({ error: err.message }));
const http = createServer(app);
await new Promise<void>((r) => http.listen(0, r));
const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}/api`;
const call = async (who: string | null, method: string, path: string, body?: unknown) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(who ? { 'x-user': who } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as any };
};
const overview = async (state = 'open', who = 'equipe') => (await call(who, 'GET', `/ops/occurrences?state=${state}`)).body;
const refresh = async () => void (await eng.ops.refresh(true));
const rows = async (sql: string, p: unknown[] = []) => db.query<any>(sql, p);
const cnt = async (sql: string, p: unknown[] = []) => (await rows(`select count(*)::int as n from ${sql}`, p))[0].n;
const occByKey = async (key: string) => rows(`select * from ops_occurrences where key = $1 order by first_at`, [key]);
const wipe = async () => {
  await db.query('delete from ops_occurrences');
  await db.query('delete from notification_events');
  await db.query('delete from reports');
  await db.query('delete from support_tickets');
  await db.query('delete from supporters');
  await db.query('delete from backups');
  capList = [];
  capThrows = false;
  backupOn = true;
  emailState = { configured: true, lastOkAt: null, lastError: null };
  eng = mkEngine();
  eng.ops.minRefreshMs = 0;
  wire(eng);
};
const addReport = (id: string, reason = 'spam') => db.query(`insert into reports (id, reporter_id, target_type, target_id, reason) values ($1, $2, 'user', $3, $4)`, [id, ids.ana, 'alvo-' + id, reason]);
const addTicket = (id: string, subject = 'mesmo assunto') => db.query(`insert into support_tickets (id, user_id, category, subject, status) values ($1, $2, 'bug', $3, 'open')`, [id, ids.ana, subject]);
const addBackup = (id: string, ok: boolean, hoursAgo: number) => db.query(`insert into backups (id, started_at, finished_at, ok) values ($1, now() - $2::interval, now() - $2::interval, $3)`, [id, `${hoursAgo} hours`, ok]);
const find = (o: any, kind: string, entity?: string) => o.items.find((x: any) => x.kind === kind && (!entity || x.entityId === entity));

// ============ 1. ocorrências INDEPENDENTES (mesmo motivo/assunto não agrupa) e prioridades conservadoras ============
await wipe();
await addReport('R1', 'spam');
await addReport('R2', 'spam');
await addReport('R3', 'selfharm');
await addTicket('T1');
await addTicket('T2');
await db.query(`insert into supporters (user_id, code, status, claimed_at) values ($1, 'c1', 'pending', now())`, [ids.bia]);
let o = await overview();
eq(o.items.filter((x: any) => x.kind === 'report').length, 3, 'três denúncias = três ocorrências (mesmo motivo NÃO agrupa)');
eq(o.items.filter((x: any) => x.kind === 'support').length, 2, 'dois chamados com o MESMO assunto = duas ocorrências');
eq(o.items.filter((x: any) => x.kind === 'apoio').length, 1, 'um apoio pendente');
eq(find(o, 'report', 'R3').priority, 1, 'denúncia grave = P1');
eq(find(o, 'report', 'R1').priority, 2, 'denúncia comum = P2');
eq(o.items.filter((x: any) => x.priority === 0).length, 0, 'denúncia e chamado NUNCA são P0');
eq(o.counts.open, [0, 1, 5, 0, 0], 'contadores operacionais por prioridade (P1=1, P2=5)');
eq([o.counts.pending, o.counts.acknowledged, o.counts.investigating], [6, 0, 0], 'e por estado');
eq(find(o, 'report', 'R1').count, 1, 'cada entidade conta 1');

// ============ 2. cobertura: o que NÃO é monitorado aparece como indisponível (zero não é prova) ============
const cov = (id: string) => o.coverage.find((d: any) => d.id === id);
eq(['stream_health', 'security', 'server'].map((id) => cov(id).state), ['unavailable', 'unavailable', 'unavailable'], 'saúde das transmissões, segurança e queda do servidor: indisponíveis');
ok(/FPS/.test(cov('stream_health').detail) && /diária|por dia/.test(cov('stream_health').detail), 'saúde das transmissões: explica que métricas diárias não servem (sem alerta por amostra única)');
eq(o.criticalCoverageComplete, false, 'cobertura de P0 INCOMPLETA: "0 críticos" não prova ausência de problemas');
eq(cov('email').state, 'ok', 'e-mail monitorado, sem problema');

// ============ 3. estado operacional independente da LEITURA; reconhecer ≠ resolver ============
const [r1] = (await call('equipe', 'GET', '/ops/occurrences')).body.items.filter((x: any) => x.entityId === 'R1');
await eng.publish({ type: 'report_new', dedupeKey: 'report-new:R1', entityId: 'R1', entityType: 'report' });
const nid = (await rows('select id from notifications where user_id = $1 and entity_id = $2', [ids.equipe, 'R1']))[0].id;
await call('equipe', 'POST', `/notifications/${nid}/read`);
eq((await call('equipe', 'GET', `/ops/occurrences/${r1.id}`)).body.occurrence.state, 'pending', 'LER a notificação não reconhece a ocorrência (continua pendente)');
const ack = await call('equipe', 'POST', `/ops/occurrences/${r1.id}/acknowledge`, { reason: 'vi agora' });
eq([ack.status, ack.body.occurrence.state, ack.body.occurrence.ackBy], [200, 'acknowledged', 'equipe'], 'reconhecer muda o estado (por quem pediu)');
eq((await rows('select read_at is not null as lida from notifications where id = $1', [nid]))[0].lida, true, '(a leitura da notificação não mudou)');
const nid2 = (await eng.publish({ type: 'report_new', dedupeKey: 'report-new:R3', entityId: 'R3', entityType: 'report', priority: 1 }), (await rows('select id from notifications where user_id = $1 and entity_id = $2', [ids.equipe, 'R3']))[0].id);
await call('equipe', 'POST', `/ops/occurrences/${find(o, 'report', 'R3').id}/acknowledge`);
eq((await rows('select read_at from notifications where id = $1', [nid2]))[0].read_at, null, 'RECONHECER a ocorrência não marca a notificação como lida');
eq((await call('equipe', 'POST', `/ops/occurrences/${r1.id}/acknowledge`)).body.occurrence.state, 'acknowledged', 'reconhecer de novo é idempotente');
eq(await cnt(`ops_occurrence_events where occurrence_id = $1 and action = 'acknowledged'`, [r1.id]), 1, '...e não duplica o histórico');
const d1 = (await call('equipe', 'GET', `/ops/occurrences/${r1.id}`)).body.occurrence;
eq([d1.history[0].action, d1.history[0].actor, d1.history[0].reason], ['acknowledged', 'equipe', 'vi agora'], 'histórico administrativo: ação, responsável e motivo');

// ============ 4. assumir investigação, devolver, assumir por outra pessoa ============
const inv = await call('equipe', 'POST', `/ops/occurrences/${r1.id}/investigate`);
eq([inv.body.occurrence.state, inv.body.occurrence.assignee], ['investigating', 'equipe'], 'assumir investigação define o responsável');
eq((await call('equipe', 'POST', `/ops/occurrences/${r1.id}/investigate`)).status, 200, 'assumir de novo (mesma pessoa) é idempotente');
eq(await cnt(`ops_occurrence_events where occurrence_id = $1 and action = 'investigating'`, [r1.id]), 1, '...sem duplicar o histórico');
eq((await call('fundador', 'POST', `/ops/occurrences/${r1.id}/release`)).status, 409, 'só quem assumiu devolve');
eq((await call('fundador', 'POST', `/ops/occurrences/${r1.id}/investigate`)).body.occurrence.assignee, 'fundador', 'outra pessoa da equipe pode assumir (fica no histórico)');
eq((await call('fundador', 'POST', `/ops/occurrences/${r1.id}/release`)).body.occurrence.state, 'acknowledged', 'devolver volta para "reconhecido"');

// ============ 5. resolução vinculada à ENTIDADE real ============
const rs = await call('equipe', 'POST', `/ops/occurrences/${r1.id}/resolve`, { reason: 'resolvi' });
eq(rs.status, 409, 'denúncia NÃO se resolve pela central (409): só pelo fluxo real');
await db.query(`update reports set status = 'resolved' where id = 'R1'`);
o = await overview();
eq(find(o, 'report', 'R1'), undefined, 'a denúncia resolvida sai das ocorrências em aberto');
const resolved = (await overview('resolved')).items.find((x: any) => x.entityId === 'R1');
eq([resolved.state, resolved.resolvedSource], ['resolved', 'entity'], 'resolvida PELA ENTIDADE (não por um segundo "resolvido" independente)');
eq((await call('equipe', 'POST', `/ops/occurrences/${r1.id}/acknowledge`)).status, 409, 'resolvida: não aceita mais ações');
await db.query(`update support_tickets set status = 'answered' where id = 'T1'`);
await db.query(`update supporters set status = 'confirmed' where user_id = $1`, [ids.bia]);
o = await overview();
eq([find(o, 'support', 'T1'), o.items.some((x: any) => x.kind === 'apoio')], [undefined, false], 'chamado respondido e apoio confirmado também saem (estado da entidade manda)');
await db.query(`update support_tickets set status = 'open' where id = 'T1'`); // a pessoa respondeu de novo
o = await overview();
const t1 = find(o, 'support', 'T1');
eq([t1.state, t1.reopenCount], ['pending', 1], 'chamado que volta a ficar aberto REABRE a ocorrência da própria entidade');
await db.query(`update reports set status = 'open' where id = 'R1'`);
eq((await overview()).items.find((x: any) => x.entityId === 'R1').reopenCount, 1, 'idem para a denúncia (a mesma ocorrência, reaberta)');

// ============ 6. preferência de notificação NÃO esconde pendência ============
await wipe();
await db.query(`insert into notification_preferences (user_id, category, mode) values ($1, 'support', 'off') on conflict (user_id, category) do update set mode = 'off'`, [ids.equipe]);
await addTicket('T9');
await eng.publish({ type: 'support_new', dedupeKey: 'support-new:T9', entityId: 'T9' });
eq(await cnt('notifications where user_id = $1 and entity_id = $2', [ids.equipe, 'T9']), 0, '(pré-condição) com a preferência "desligado" a notificação NÃO é criada');
eq(find(await overview(), 'support', 'T9')?.state, 'pending', 'mas a pendência continua nas ocorrências em aberto');
await db.query(`delete from notification_preferences where user_id = $1`, [ids.equipe]);

// ============ 7. e-mail: agrupamento, suspeita, recuperação, recorrência, cooldown ============
await wipe();
emailState = { configured: true, lastOkAt: null, lastError: { at: new Date().toISOString() } };
const t0 = Date.now();
await eng.noteEmailFailure(t0);
await eng.noteEmailFailure(t0 + 1000);
o = await overview();
eq([cov2(o, 'email').state, o.items.length], ['suspected', 0], '2 falhas: SUSPEITA (abaixo do limiar), ainda sem ocorrência');
function cov2(ov: any, id: string) {
  return ov.coverage.find((d: any) => d.id === id);
}
await eng.noteEmailFailure(t0 + 2000);
await eng.noteEmailFailure(t0 + 3000);
await eng.noteEmailFailure(t0 + 4000);
o = await overview();
const em = o.items.filter((x: any) => x.kind === 'email');
eq([em.length, em[0].count, em[0].priority], [1, 5, 1], 'falhas repetidas = UMA ocorrência com contagem 5 (P1)');
eq(cov2(o, 'email').state, 'detected', 'cobertura: falha detectada');
await eng.ops.noteEmailFailures([t0, t0 + 1000, t0 + 2000, t0 + 3000, t0 + 4000]);
eq((await occByKey('email:failing'))[0].count, 5, 'repetir as MESMAS evidências não soma de novo (idempotente)');
ok(Date.parse(em[0].lastAt) >= Date.parse(em[0].firstAt), 'primeira e última ocorrência registradas');
eq(await cnt(`notification_events where type = 'ops_critical'`), 0, 'falha de e-mail (P1) não gera aviso crítico');
eq(await cnt(`notification_events where type = 'email_failing'`), 1, 'e o aviso P1 da N1 continua único (não duplicamos o produtor)');
// sem recuperação enquanto o provedor não prova
await refresh();
eq((await occByKey('email:failing'))[0].state, 'pending', 'sem envio bem-sucedido, nada de "recuperado"');
emailState = { configured: true, lastOkAt: new Date(Date.now() + 5000).toISOString(), lastError: null };
await refresh();
const rec = (await occByKey('email:failing'))[0];
eq([rec.state, rec.resolved_source], ['resolved', 'recovery'], 'envio bem-sucedido DEPOIS da última falha = recuperação comprovada');
eq((await call('equipe', 'GET', `/ops/occurrences/${rec.id}`)).body.occurrence.history[0].action, 'recovered', 'registrada no histórico como "recuperada"');
await eng.noteEmailFailure(Date.now() + 10_000); // nova falha logo depois
await eng.noteEmailFailure(Date.now() + 11_000);
await eng.noteEmailFailure(Date.now() + 12_000);
const again = await occByKey('email:failing');
eq([again.length, again[0].state, again[0].reopen_count], [1, 'pending', 1], 'recorrência dentro de 24 h REABRE a mesma ocorrência');
await call('equipe', 'POST', `/ops/occurrences/${again[0].id}/resolve`, {}).then((r) => eq(r.status, 400, 'resolver sem motivo: recusado'));
const man = await call('equipe', 'POST', `/ops/occurrences/${again[0].id}/resolve`, { reason: 'troquei a chave do provedor' });
eq([man.body.occurrence.state, man.body.occurrence.resolvedSource, man.body.occurrence.resolvedBy, man.body.occurrence.resolutionReason], ['resolved', 'manual', 'equipe', 'troquei a chave do provedor'], 'incidente técnico: resolução manual com motivo, responsável e horário');
await db.query(`update ops_occurrences set resolved_at = now() - interval '30 hours' where key = 'email:failing'`);
for (const k of [20, 21, 22]) await eng.noteEmailFailure(Date.now() + k * 1000);
const later = await occByKey('email:failing');
eq([later.length, later.filter((x: any) => x.state !== 'resolved').length], [2, 1], 'recorrência DEPOIS de 24 h abre OUTRA ocorrência (a antiga fica no histórico)');
eq(await cnt(`ops_occurrences where key = 'email:failing' and state <> 'resolved'`), 1, 'sempre no máximo UMA ativa por chave');

// ============ 8. backup: P1 por falha, P0 só com evidência objetiva, recuperação, recorrência ============
await wipe();
await addBackup('b1', true, 100);
await addBackup('b2', false, 2);
await refresh();
let bk = (await occByKey('backup:failed'))[0];
eq([bk.priority, bk.count, bk.state], [1, 1, 'pending'], 'UMA falha de backup = P1 (nunca P0)');
eq(await cnt(`notification_events where type = 'ops_critical'`), 0, '...e sem aviso crítico');
await addBackup('b3', false, 1);
await addBackup('b4', true, 80); // sucesso antigo (fora das 48 h)
await refresh();
bk = (await occByKey('backup:failed'))[0];
eq([bk.priority, bk.count], [0, 2], 'sem backup bem-sucedido em 48 h E 2 falhas = P0 (escalada na MESMA ocorrência, 2 falhas contadas)');
eq(await cnt(`notification_events where type = 'ops_critical'`), 1, 'um único aviso P0');
await refresh();
await refresh();
eq(await cnt(`notification_events where type = 'ops_critical'`), 1, 'repetir a conferência NÃO repete o aviso P0 (cooldown por geração)');
await addBackup('b5', true, 0.1);
await refresh();
bk = (await occByKey('backup:failed'))[0];
eq([bk.state, bk.resolved_source], ['resolved', 'recovery'], 'backup concluído e conferido = recuperação comprovada');
await addBackup('b6', false, 0.05);
await refresh();
const bks = await occByKey('backup:failed');
eq([bks.length, bks[0].reopen_count, bks[0].state], [1, 1, 'pending'], 'nova falha logo depois reabre (não cria outra)');
backupOn = false;
await wipe();
backupOn = false;
await addBackup('x1', false, 1);
await addBackup('x2', false, 2);
await refresh();
eq([await cnt('ops_occurrences'), cov2(await overview(), 'backup').state], [0, 'unavailable'], 'backups desligados: fonte INDISPONÍVEL (sem ocorrência inventada)');

// ============ 9. capacidade/banco: limiares, P0 só no banco ≥ 95%, histerese, fonte que falha ============
await wipe();
capList = [{ key: 'database', pct: 0.85 }, { key: 'cpu', pct: 0.5 }, { key: 'memory', pct: 0.82 }];
await refresh();
const cdb = (await occByKey('capacity:database'))[0];
eq([cdb.kind, cdb.priority], ['storage', 2], 'banco a 85% = P2 (ocorrência de armazenamento)');
eq((await occByKey('capacity:memory'))[0].kind, 'capacity', 'memória a 82% = P2 (limite do plano)');
eq(await cnt(`ops_occurrences where key = 'capacity:cpu'`), 0, 'cpu a 50%: nada');
capList = [{ key: 'database', pct: 0.96 }];
await refresh();
eq([(await occByKey('capacity:database'))[0].priority, await cnt(`notification_events where type = 'ops_critical'`)], [0, 1], 'banco a 96% = P0 (evidência objetiva) com UM aviso crítico');
eq((await occByKey('capacity:database'))[0].count, 1, 'o contador é por DIA observado (reconferir no mesmo dia não soma)');
capList = [{ key: 'database', pct: 0.78 }];
await refresh();
eq((await occByKey('capacity:database'))[0].state, 'pending', 'entre 75% e 80%: histerese, ainda aberta (sem oscilar)');
capThrows = true;
await refresh();
o = await overview();
eq([cov2(o, 'capacity').state, (await occByKey('capacity:database'))[0].state], ['unavailable', 'pending'], 'fonte que FALHA: indisponível e NÃO resolve nada (sem recuperação falsa)');
ok(!/token-secreto|exemplo\.invalid/.test(cov2(o, 'capacity').detail), 'o detalhe da falha não vaza URLs nem segredos');
capThrows = false;
capList = [{ key: 'database', pct: 0.6 }];
await refresh();
eq((await occByKey('capacity:database'))[0].resolved_source, 'recovery', 'abaixo de 75%: recuperação comprovada');
capList = null;
await refresh();
eq(cov2(await overview(), 'capacity').state, 'unavailable', 'sem leitura de capacidade (banco embutido): indisponível');

// ============ 10. permissões, revogação e rotas ============
await wipe();
await addTicket('TP');
const occ = (await overview()).items[0];
eq([(await call('ana', 'GET', '/ops/occurrences')).status, (await call('ana', 'GET', `/ops/occurrences/${occ.id}`)).status, (await call('ana', 'POST', `/ops/occurrences/${occ.id}/acknowledge`)).status], [404, 404, 404], 'usuário comum: 404 em tudo (nem existe)');
eq((await call(null, 'GET', '/ops/occurrences')).status, 401, 'sem login: 401');
eq((await call('equipe', 'POST', `/ops/occurrences/${occ.id}/apagar`)).status, 400, 'ação desconhecida: 400');
eq((await call('equipe', 'GET', '/ops/occurrences/nao-existe')).status, 404, 'id inexistente: 404');
eq((await call('equipe', 'GET', "/ops/occurrences/x'--")).status, 404, 'id inválido: 404 (nem chega ao banco)');
eq((await call('equipe', 'POST', `/ops/occurrences/${occ.id}/acknowledge`, { reason: 'x'.repeat(201) })).status, 400, 'motivo grande demais: 400');
staff = ['equipe'];
eq([(await call('fundador', 'GET', '/ops/occurrences')).status, (await call('fundador', 'POST', `/ops/occurrences/${occ.id}/acknowledge`)).status], [404, 404], 'privilégio revogado: lista E ações cortadas na hora');
staff = ['equipe', 'fundador'];

// ============ 11. concorrência e reinício ============
await wipe();
await addTicket('TC');
await Promise.all([refresh(), refresh(), eng.ops.refresh(true), eng.ops.refresh(true)]);
eq(await cnt(`ops_occurrences where key = 'support:TC'`), 1, 'conferências paralelas: UMA ocorrência (índice único parcial)');
const oc = (await overview()).items[0];
const par = await Promise.all([1, 2, 3, 4, 5].map(() => call('equipe', 'POST', `/ops/occurrences/${oc.id}/acknowledge`)));
eq(par.every((r) => r.status === 200), true, 'cinco reconhecimentos simultâneos: todos respondem bem');
eq(await cnt(`ops_occurrence_events where occurrence_id = $1 and action = 'acknowledged'`, [oc.id]), 1, '...e só UM registro no histórico');
await Promise.all(Array.from({ length: 6 }, () => eng.ops.open({ key: 'email:failing', kind: 'email', priority: 1, reopenWindowMs: 86_400_000 })));
eq(await cnt(`ops_occurrences where key = 'email:failing' and state <> 'resolved'`), 1, 'aberturas simultâneas da mesma chave: UMA ativa');
const before = await rows('select key, count, reopen_count, state from ops_occurrences order by key');
eng = mkEngine(); // "reiniciou o servidor": nova instância, mesmo banco
eng.ops.minRefreshMs = 0;
wire(eng);
await refresh();
eq(await rows('select key, count, reopen_count, state from ops_occurrences order by key'), before, 'depois de reiniciar: nada duplicado e nada perdido (estado persistente e idempotente)');

// ============ 12. contadores, limpeza e ausência de críticos falsos ============
await wipe();
await addReport('RX', 'minors');
await addReport('RY', 'harassment');
o = await overview();
eq(o.counts.open[0], 0, 'denúncia sobre menores continua P1: nenhum P0 inventado');
eq(await cnt(`notification_events where type = 'ops_critical'`), 0, '...e nenhum aviso crítico');
await db.query(`update ops_occurrences set state = 'resolved', resolved_at = now() - interval '100 days' where kind = 'report'`);
await eng.cleanup();
eq(await cnt('ops_occurrences'), 0, 'limpeza: resolvidas há mais de 90 dias saem (com o histórico)');

// ============ 13. lista limitada nunca é apresentada como completa ============
await wipe();
await db.query(`insert into reports (id, reporter_id, target_type, target_id, reason) select 'RL' || g, $1, 'user', 'x' || g, 'spam' from generate_series(1, 205) g`, [ids.ana]);
o = await overview();
eq([o.items.length, o.total, o.limited], [200, 205, true], 'mais de 200 em aberto: a lista traz 200, informa o total real (205) e `limited`');
eq(o.counts.open[2], 205, 'e os contadores usam o total REAL (não os 200 da lista)');
eq((await overview('resolved')).limited, false, 'lista que cabe inteira: limited falso');

http.close();
await db.close();
console.log(`\nOK: ${n} verificações da central de operações`);
process.exit(0);
