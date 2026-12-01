// Founder Center (N2): camada de dados do cliente (store de notificações + indicadores) contra a API REAL do motor (PGlite temporário).
// Cobre o contrato de sincronização (docs/NOTIFICATION-ENGINE.md §6.3), a troca de conta, a revogação e a semântica dos indicadores.
// Uso: node --import tsx e2e/founder-store.mts
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tempDir } from './_tmp.mjs';

process.env.DATA_DIR = tempDir('resenha-founder-store-');
process.env.NODE_ENV = 'test';
(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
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
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const db = await createDb();
const mkUser = async (u: string) => {
  const id = randomUUID();
  await db.query("insert into users (id, username, display_name, password_hash, avatar_color) values ($1, $2, $2, 'x', '#fff')", [id, u]);
  return id;
};
const ids = { equipe: await mkUser('equipe'), fundador: await mkUser('fundador'), ana: await mkUser('ana') };
let staff = ['equipe', 'fundador'];
let engineOn = true;
const eng = new NotificationEngine(db, { isAdmin: (u) => staff.includes(u), adminUsernames: () => staff, testOutbox: false, autoKick: false, adapters: { socket: async () => ({ result: 'accepted' as const }), webpush: async () => ({ result: 'accepted' as const }) } });
let who = 'equipe';
const app = express();
app.use(express.json());
app.use(
  '/api',
  notificationRoutes({
    db,
    rt: { emitUser: () => {}, isActive: () => false },
    auth: async (req: any, _res: any, next: any) => {
      const [u] = await db.query<{ id: string; username: string }>('select id, username from users where username = $1', [String(req.headers['x-user'])]);
      req.user = u;
      next();
    },
    engine: () => (engineOn ? eng : null),
  }),
);
app.use((err: any, _req: any, res: any, _next: any) => res.status(err instanceof HttpError ? err.status : 500).json({ error: err.message }));
const http = createServer(app);
await new Promise<void>((r) => http.listen(0, r));
const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
// o cliente chama fetch('/api/...'): aponta para o servidor de teste e identifica a conta
const realFetch = globalThis.fetch;
let hook: ((url: string) => Promise<void>) | null = null;
globalThis.fetch = (async (input: any, init: any = {}) => {
  const url = String(input);
  await hook?.(url);
  return realFetch(url.startsWith('/') ? base + url : url, { ...init, headers: { ...(init.headers ?? {}), 'x-user': who } });
}) as typeof fetch;

const { useApp } = await import('../client/src/store/app.ts');
const N = await import('../client/src/store/notifications.ts');
const O = await import('../client/src/store/founderOps.ts');
const publish = async (count: number, prefix: string, recipient = ids.equipe, priority?: 0 | 1 | 2 | 3 | 4) => {
  for (let i = 0; i < count; i++) await eng.publish({ type: 'test_event', priority, dedupeKey: `${prefix}${i}-${Math.random()}`, recipients: [recipient] });
};
const st = () => N.useNotifications.getState();
const waitFor = async (fn: () => boolean, what: string, ms = 8000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (fn()) return;
    await sleep(50);
  }
  throw new Error(`FALHOU (tempo esgotado): ${what}`);
};
const login = (user: string, admin = true) => {
  who = user;
  useApp.setState({ me: { id: ids[user as keyof typeof ids], username: user, displayName: user } as any, isPlatformAdmin: admin });
};

// ============ 1. abertura: só a equipe, cursores guardados na PRIMEIRA página ============
await publish(3, 'base');
login('ana', false);
await sleep(100);
eq(st().engine, 'unknown', 'usuário comum: o store nem consulta o motor');
login('equipe');
await waitFor(() => st().engine === 'ready', 'motor pronto para a equipe');
eq(st().unreadAdmin, 3, 'contador real do servidor (escopo admin)');
ok(st().resumeCursor && st().readCursor, 'cursores de retomada guardados na 1ª página');
eq(Object.keys(st().byId).length, 3, 'primeira página carregada');

// ============ 2. 120 notificações offline (várias páginas de 50) + chegadas durante a recuperação ============
await publish(120, 'off');
let injected = false;
hook = async (url) => {
  if (!injected && url.includes('after=')) {
    injected = true;
    hook = null;
    await publish(30, 'mid'); // chegam NO MEIO da paginação
  }
};
await N.syncNotifications();
ok(injected, '(pré-condição) houve chegada durante a paginação');
const total1 = (await db.query<{ n: number }>('select count(*)::int as n from notifications where user_id = $1', [ids.equipe]))[0].n;
await N.syncNotifications(); // 2ª reconexão: pega o que chegou no meio
eq(Object.keys(st().byId).length, total1, `recuperou todas as ${total1} (120 + 30 do meio + 3), sem perder nenhuma`);
eq(st().unreadAdmin, total1, 'contador confere com o servidor');
await N.syncNotifications();
await N.syncNotifications();
eq(Object.keys(st().byId).length, total1, 'reconexões repetidas não duplicam nem perdem');

// ============ 3. Socket.IO: duplicados, fora de ordem, parciais ============
const handlers: Record<string, (p: any) => void> = {};
N.bindNotificationSocket({ on: (e: string, fn: any) => void (handlers[e] = fn) } as any);
await publish(4, 'sock');
const fresh = (await (await fetch('/api/notifications?scope=admin&limit=4')).json()).items as any[];
const ev = (it: any) => ({ id: it.id, scope: it.scope, category: it.category, priority: it.priority, title: it.title, body: it.body, target: it.target, createdAt: it.createdAt, unread: 9999 });
const before = Object.keys(st().byId).length;
for (const it of [...fresh].reverse()) handlers['notification:new'](ev(it)); // ordem invertida
for (const it of fresh) handlers['notification:new'](ev(it)); // e de novo (duplicados)
await waitFor(() => Object.values(st().byId).every((x) => !x.partial), 'a API completa as versões parciais');
eq(Object.keys(st().byId).length, before + 4, 'eventos duplicados e fora de ordem viram exatamente 4 itens (por id), não 12');
await waitFor(() => st().unreadAdmin === total1 + 4, 'o contador vem do servidor, não do campo "unread" do evento (9999)');
eq(st().unreadAdmin, total1 + 4, 'unread do evento é só informativo');
eq(Object.values(st().byId).filter((x) => x.partial).length, 0, 'sem itens parciais sobrando');

// ============ 4. leitura: nunca "desfaz"; outro aparelho sincroniza por read-changes ============
const some = Object.values(st().byId).slice(0, 3).map((x) => x.id);
handlers['notification:read']({ ids: some, unread: 0 });
ok(some.every((id) => st().byId[id].read), 'notification:read aplica a leitura (idempotente)');
N.ingest([{ ...st().byId[some[0]], read: false, readAt: null }]); // resposta atrasada, ainda "não lida"
ok(st().byId[some[0]].read, 'resposta atrasada não volta um item lido para não lido');
const other = Object.values(st().byId).filter((x) => !x.read).slice(0, 5).map((x) => x.id);
await (await fetch('/api/notifications/read', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids: other }) })).json(); // "outro aparelho"
ok(other.every((id) => !st().byId[id].read), '(pré-condição) este cliente ainda não sabe');
await N.syncNotifications();
ok(other.every((id) => st().byId[id].read), 'read-changes sincroniza a leitura feita em outro aparelho');
const unreadServer = (await (await fetch('/api/notifications/unread-count')).json()).byScope.admin;
eq(st().unreadAdmin, unreadServer, 'contador conferido com o servidor depois da leitura');

// marcar tudo: só o escopo administrativo
await N.markAllAdminRead();
await waitFor(() => st().unreadAdmin === 0, 'marcar tudo zera o contador administrativo');
eq(Object.values(st().byId).filter((x) => x.scope === 'admin' && !x.read).length, 0, 'nenhuma administrativa fica não lida no cliente');

// ============ 5. troca de conta: nada sobra; respostas atrasadas são descartadas ============
const genBefore = st().gen;
let release!: () => void;
const gate = new Promise<void>((r) => (release = r));
hook = async (url) => {
  if (url.includes('/notifications?') && url.includes('after=')) await gate;
};
await publish(1, 'trocaA');
const pending = N.syncNotifications(); // fica presa na rede
await sleep(100);
login('fundador'); // troca de conta no meio da requisição
ok(st().gen > genBefore, 'a geração mudou (respostas antigas deixam de valer)');
release();
hook = null;
await pending;
await waitFor(() => st().engine === 'ready', 'a nova conta carrega do zero');
const mine = (await db.query<{ id: string }>('select id from notifications where user_id = $1', [ids.equipe])).map((r) => r.id);
ok(mine.every((id) => !st().byId[id]), 'NENHUMA notificação da conta anterior permanece na memória');
eq(st().unreadAdmin, 0, 'contador da nova conta (sem notificações)');

// ============ 6. revogação de privilégio e motor desligado ============
login('equipe');
await waitFor(() => st().engine === 'ready', 'volta à primeira conta');
await publish(1, 'rev');
staff = ['fundador']; // equipe sai da equipe
await N.syncNotifications();
eq(st().engine, 'denied', 'permissão revogada: o cliente passa a "denied"');
eq(Object.keys(st().byId).length, 0, 'e apaga o que tinha em memória');
eq(st().unreadAdmin, null, 'contador desconhecido (nunca 0 inventado)');
staff = ['equipe', 'fundador'];
engineOn = false;
login('fundador');
await waitFor(() => st().engine === 'off', 'motor desligado: estado "off"');
engineOn = true;

// ============ 7. indicadores: semântica ============
const L = { state: 'loading' } as const;
const okS = <T,>(data: T) => ({ state: 'ok' as const, data, at: Date.now() });
const bad = { state: 'error' as const, message: 'x', at: Date.now() };
const cards = O.buildCards({ reports: okS({ open: 3, grave: 1 }), support: okS({ open: 2 }), apoio: okS({ totals: { pending: 1, confirmed: 4 }, supporters: [] }), capacity: okS({ cpu: { avgPct: 1, peakPct: 1, limitPct: 10 }, memory: { usedMb: 1, limitMb: 2 }, live: { online: 0, inVoice: 0, calls: 0, streaming: 0 }, warnings: ['x'] }), system: okS({ backups: [{ startedAt: '', ok: false }], email: { enabled: true, lastOkAt: null, lastError: null } }), unread: okS({ p0: 0, p1: 7, p2: 0 }) });
eq([cards[0].value, cards[0].limited], [null, true], 'P0: indisponível (sem detecção automática), nunca "0 incidentes"');
eq(cards[1].value, 2, 'P1 = denúncia grave (1) + backup que falhou (1)');
eq(cards[2].value, 2 + 2 + 1 + 1, 'P2 = denúncias comuns (3-1=2) + chamados (2) + apoio (1) + limite do plano (1); a grave não conta duas vezes');
eq(cards[1].unreadNotifications, 7, 'não lidas (7) é outra coisa que pendência em aberto (2)');
eq(O.buildCards({ reports: bad, support: bad, apoio: bad, capacity: bad, system: bad, unread: L })[2].value, null, 'todas as fontes falharam: indisponível, não zero');
const partial = O.buildCards({ reports: bad, support: okS({ open: 0 }), apoio: okS({ totals: { pending: 0, confirmed: 0 }, supporters: [] }), capacity: okS({ cpu: { avgPct: 0, peakPct: 0, limitPct: 1 }, memory: { usedMb: 0, limitMb: 1 }, live: { online: 0, inVoice: 0, calls: 0, streaming: 0 }, warnings: [] }), system: okS({ backups: [], email: { enabled: true, lastOkAt: null, lastError: null } }), unread: L });
eq([partial[2].value, partial[2].limited], [0, true], 'uma fonte falhou: o zero vem marcado como PARCIAL');
eq(O.platformStatus({ capacity: bad, system: bad }).kind, 'unknown', 'sem dados: estado desconhecido (nunca verde)');
eq(O.platformStatus({ capacity: L, system: L }).kind, 'loading', 'carregando');
const calm = { capacity: okS({ cpu: { avgPct: 1, peakPct: 1, limitPct: 10 }, memory: { usedMb: 1, limitMb: 2 }, live: { online: 0, inVoice: 0, calls: 0, streaming: 0 }, warnings: [] }), system: okS({ backups: [{ startedAt: '', ok: true }], email: { enabled: true, lastOkAt: null, lastError: null } }) };
eq(O.platformStatus(calm).kind, 'ok', 'tudo consultado e sem problemas: "serviço acessível"');
eq(O.platformStatus(calm, Date.now() + 11 * 60_000).kind, 'stale', 'consulta com mais de 10 minutos: dados desatualizados');
eq(O.platformStatus({ capacity: bad, system: calm.system }).kind, 'partial', 'uma fonte falhou: consulta incompleta');
const days = Array.from({ length: 30 }, (_, i) => ({ day: `2026-11-${String(i + 1).padStart(2, '0')}`, signup: 1, active_user: 2, voice_join: i === 29 ? 5 : 0 }));
const stats = { days, totals: { users: 99, waitlist: 0, invited: 0, active7: 11, active30: 25 } };
const ind = (p: 'today' | '7' | '30') => Object.fromEntries(O.buildIndicators(stats, { totals: { pending: 3, confirmed: 1 }, supporters: [{ status: 'confirmed', confirmedAt: '2026-11-30T15:00:00Z' }, { status: 'confirmed', confirmedAt: '2026-10-01T12:00:00Z' }, { status: 'pending', confirmedAt: null }] }, p, Date.parse('2026-11-30T18:00:00Z')).map((i) => [i.id, i]));
eq([ind('today').signups.value, ind('7').signups.value, ind('30').signups.value], [1, 7, 30], 'novas contas: soma por período');
eq([ind('today').active.value, ind('7').active.value, ind('30').active.value], [2, 11, 25], 'pessoas ativas = ÚNICAS (11 e 25 do servidor), não 2×7 nem 2×30');
eq(ind('30').voice.value, 5, 'entradas em call = soma das entradas');
eq([ind('7').apoio.value, ind('today').apoio.value, ind('30').apoio.value], [1, 1, 1], 'apoio: só CONFIRMADO conta, dentro da janela (o pendente e o de outubro ficam de fora)');
eq(ind('today').signups.spark, null, 'um único dia: sem gráfico inventado');
eq(ind('7').voice.spark, [0, 0, 0, 0, 0, 0, 5], 'série real de 7 dias');
eq(O.buildIndicators(undefined, undefined, '7').every((i) => i.value === null), true, 'sem consulta: indisponível (não zero)');

// ============ 8. N2.1: dado antigo depois de falha, apoio sem estatísticas, contagens > 50, destaque, fuso ============
const cap0 = { cpu: { avgPct: 1, peakPct: 1, limitPct: 10 }, memory: { usedMb: 1, limitMb: 2 }, live: { online: 0, inVoice: 0, calls: 0, streaming: 0 }, warnings: [] as string[] };
const sys0 = { backups: [{ startedAt: '', ok: true }], email: { enabled: true, lastOkAt: null, lastError: null } };
const rep0 = { open: 0, grave: 0 };
const apo0 = { totals: { pending: 0, confirmed: 0 }, supporters: [] };
const calm0 = { reports: okS(rep0), support: okS({ open: 0 }), apoio: okS(apo0), capacity: okS(cap0), system: okS(sys0), unread: okS({ p0: 0, p1: 0, p2: 0 }) };
eq(O.allClear(calm0), true, 'todas as fontes com consulta ATUAL e nada aberto: "Tudo em dia"');
// sucesso seguido de falha: a falha guarda o dado anterior (`last`), mas ele NÃO sustenta mais "Tudo em dia"
const failedAfterOk = { state: 'error' as const, message: 'x', at: Date.now(), last: { data: rep0, at: Date.now() - 60_000 } };
eq(O.allClear({ ...calm0, reports: failedAfterOk }), false, 'sucesso seguido de falha de uma fonte: o cache recente NÃO sustenta "Tudo em dia"');
const cardsStale = O.buildCards({ ...calm0, reports: failedAfterOk });
eq([cardsStale[2].stale, cardsStale[2].limited, cardsStale[2].state], [true, true, 'desatualizado'], 'o cartão passa a "desatualizado" e parcial (o número antigo continua visível, mas marcado)');
eq(cardsStale[2].value, 0, '(o valor antigo é mantido para não sumir com a informação)');
ok(/última atualização falhou/.test(cardsStale[2].note ?? ''), 'e a explicação diz que a atualização falhou');
eq(O.platformStatus({ capacity: okS(cap0), system: { state: 'error', message: 'x', at: Date.now(), last: { data: sys0, at: Date.now() - 1000 } } }).kind, 'stale', 'status: falha depois de sucesso = "dados desatualizados", nunca "serviço acessível"');
eq(O.allClear({ ...calm0, unread: { state: 'loading' } }), true, 'não lidas não entram na decisão de "Tudo em dia" (são outro número)');
eq(O.buildCards({ ...calm0, unread: failedAfterOk as any })[1].unreadNotifications, null, 'contador de não lidas com falha: indisponível (um contador que muda não vale como cache)');
// P1: dado antigo não vira "incidente ativo"
const grave = { open: 2, grave: 1 };
const hl = O.buildHighlight({ ...calm0, reports: okS(grave) });
eq([hl?.kind, hl?.priority, hl?.tab], ['active', 1, 'open'], 'denúncia grave ABERTA (consulta atual) vira destaque P1 "ativo"');
eq(O.buildHighlight({ ...calm0, reports: { state: 'error', message: 'x', at: Date.now(), last: { data: grave, at: Date.now() - 1000 } } }), null, 'dado antigo (consulta falhou) NÃO vira destaque de incidente ativo');
const hp0 = O.buildHighlight(calm0, { id: 'n-1', title: 'T', body: 'B' });
eq([hp0?.kind, hp0?.priority, hp0?.notificationId], ['received', 0, 'n-1'], 'P0 só existe como aviso: "aviso recebido", nunca "incidente ativo"');
eq(O.buildHighlight({ ...calm0, system: okS({ backups: [{ startedAt: '', ok: false }], email: sys0.email }) })?.tab, 'system', 'backup com falha (consulta atual) vira destaque P1');
eq(O.buildHighlight(calm0), null, 'sem nada em aberto: sem destaque (nada inventado)');

// apoios confirmados NÃO dependem das estatísticas e usam o fuso de São Paulo
const NOW = Date.parse('2026-12-01T12:00:00Z'); // 01/12 09:00 em São Paulo
const apoSp = { totals: { pending: 0, confirmed: 2 }, supporters: [{ status: 'confirmed', confirmedAt: '2026-12-01T02:30:00Z' }, { status: 'confirmed', confirmedAt: '2026-12-01T03:30:00Z' }] }; // 30/11 23:30 e 01/12 00:30 em SP
const byId = (l: ReturnType<typeof O.buildIndicators>) => Object.fromEntries(l.map((i) => [i.id, i]));
const noStats = byId(O.buildIndicators(undefined, apoSp, 'today', NOW));
eq(noStats.apoio.value, 1, 'estatísticas FORA do ar: apoios calculados do relógio (hoje, fuso SP = só o das 00:30)');
eq(byId(O.buildIndicators(undefined, apoSp, '7', NOW)).apoio.value, 2, '...e em 7 dias entram os dois (o de 23:30 de ontem em SP também)');
eq([noStats.signups.value, noStats.active.value, noStats.voice.value], [null, null, null], 'sem estatísticas: contas/ativos/calls indisponíveis (nunca 0)');
eq(byId(O.buildIndicators({ days: [{ day: '2026-12-01', signup: 1, active_user: 1, voice_join: 0 }], totals: { users: 1, waitlist: 0, invited: 0, active7: 1, active30: 1 } }, undefined, '7', NOW)).apoio.value, null, 'apoios indisponíveis (consulta falhou): null, nunca 0');
eq(O.lastSpDays(2, NOW), ['2026-12-01', '2026-11-30'], 'dias no fuso America/Sao_Paulo (hoje primeiro)');
const act = O.buildIndicators({ days: Array.from({ length: 7 }, (_, i) => ({ day: `2026-11-${25 + i}`, signup: 0, active_user: i === 6 ? 3 : 2, voice_join: 0 })), totals: { users: 9, waitlist: 0, invited: 0, active7: 5, active30: 9 } }, undefined, '7', NOW).find((i) => i.id === 'active')!;
eq([act.value, act.spark?.length], [5, 7], 'pessoas ativas: número = únicos (5); gráfico = ativos por dia (a soma do gráfico seria 15)');
ok(/ativos por dia/.test(act.sparkNote ?? ''), 'e o gráfico avisa que representa ativos POR DIA (não induz a somar)');

// contagem EXATA acima de 50 vinda do servidor (um indicador por prioridade, sem limite de página)
login('equipe');
await waitFor(() => st().engine === 'ready', 'conta da equipe pronta');
await publish(55, 'p2big', ids.equipe, 2);
await publish(52, 'p1big', ids.equipe, 1);
await O.loadOps({ engine: true });
const un = O.view(O.useOps.getState().unread);
const dbCount = async (p: number) => (await db.query<{ n: number }>('select count(*)::int as n from notifications where user_id = $1 and read_at is null and priority = $2', [ids.equipe, p]))[0].n;
eq([un.data?.p1, un.data?.p2], [await dbCount(1), await dbCount(2)], 'contagens por prioridade EXATAS (acima de 50), cada uma com o seu valor');
ok((un.data?.p2 ?? 0) > 50 && (un.data?.p1 ?? 0) > 50, '(pré-condição) as duas passam de 50');
const cardsBig = O.buildCards({ ...calm0, unread: O.useOps.getState().unread });
eq([cardsBig[1].unreadNotifications, cardsBig[2].unreadNotifications], [un.data?.p1, un.data?.p2], 'os cartões mostram o número exato, não "50"');

// ============ 9. N3: cartões, destaque e "Tudo em dia" a partir das OCORRÊNCIAS (motor ligado) ============
const occ = (priority: number, state = 'pending', kind = 'report', extra: object = {}) => ({ id: `o${Math.random()}`, kind, service: 's', category: 'reports', priority, state, confidence: 'detected', entityId: null, firstAt: '', lastAt: '', count: 1, reopenCount: 0, ackAt: null, ackBy: null, assignee: null, investigatingAt: null, resolvedAt: null, resolvedBy: null, resolvedSource: null, resolutionReason: null, ...extra });
const cov = (over: Record<string, string> = {}) =>
  [['reports', false], ['support', false], ['apoio', false], ['backup', true], ['email', false], ['capacity', true], ['stream_health', true], ['security', true], ['server', true]].map(([id, critical]) => ({ id, label: String(id), state: over[id as string] ?? (critical && ['stream_health', 'security', 'server'].includes(id as string) ? 'unavailable' : 'ok'), detail: null, critical }));
const ov = (items: any[], c = cov(), complete = false) => ({ items, counts: { open: [0, 1, 2, 3, 4].map((p) => items.filter((i) => i.priority === p).length) as [number, number, number, number, number], pending: items.length, acknowledged: 0, investigating: 0 }, coverage: c, criticalCoverageComplete: complete, generatedAt: '' });
const withOcc = (o: any) => ({ ...calm0, occ: okS(o) });
const c0 = O.buildCards(withOcc(ov([])))[0];
eq([c0.value, c0.state, c0.limited], [null, 'cobertura parcial', true], 'P0 = 0 com monitoramento INCOMPLETO: nunca "0", e sim "—" com cobertura parcial');
ok(/não prova/.test(c0.note ?? ''), '...e a explicação diz que isso não prova ausência de problemas');
eq(c0.coverage?.missing.sort(), ['security', 'server', 'stream_health'].sort(), 'cobertura: o que NÃO é monitorado aparece');
const c1 = O.buildCards(withOcc(ov([occ(0, 'pending', 'backup'), occ(1), occ(2), occ(2)], cov(), false)));
eq([c1[0].value, c1[0].state, c1[1].value, c1[2].value], [1, 'em aberto', 1, 2], 'com ocorrências: contadores por prioridade vêm do servidor (P0 detectado aparece como número)');
eq(O.buildCards(withOcc(ov([], cov(), true)))[0].value, 0, 'só com cobertura COMPLETA o zero crítico é mostrado como zero');
const cs = O.buildCards({ ...calm0, occ: { state: 'error', message: 'x', at: Date.now(), last: { data: ov([occ(1)]), at: Date.now() - 1000 } } });
eq([cs[1].state, cs[1].stale, cs[1].value], ['desatualizado', true, 1], 'ocorrências com falha de atualização: "desatualizado" (valor antigo marcado)');
eq(O.allClear(withOcc(ov([]))), true, 'nenhuma ocorrência P0–P2 e fontes de entidade monitoradas: "Tudo em dia"');
eq(O.allClear(withOcc(ov([occ(2)]))), false, 'com uma pendência aberta: não');
eq(O.allClear(withOcc(ov([], cov({ reports: 'unavailable' })))), false, 'fonte de entidade indisponível: não');
eq(O.allClear({ ...calm0, occ: { state: 'error', message: 'x', at: Date.now(), last: { data: ov([]), at: Date.now() } } }), false, 'ocorrências desatualizadas: "Tudo em dia" não vale');
const h1 = O.buildHighlight(withOcc(ov([occ(2), occ(1, 'acknowledged', 'email')])));
eq([h1?.kind, h1?.priority, !!h1?.occurrenceId], ['active', 1, true], 'destaque: o problema ATIVO mais grave (P1 detectado), com a ocorrência para abrir');
eq(O.buildHighlight(withOcc(ov([occ(0, 'pending', 'backup'), occ(1)])))?.priority, 0, 'P0 detectado vence o P1');
eq(O.buildHighlight(withOcc(ov([occ(2)]))), null, 'só P2 aberto: sem destaque');
eq(O.buildHighlight(withOcc(ov([])), { id: 'n', title: 'T', body: 'B' })?.kind, 'received', 'sem ocorrência ativa, um aviso P0 continua só "aviso recebido"');

http.close();
await db.close();
console.log(`\nOK: ${n} verificações da camada de dados do Founder Center`);
process.exit(0);
