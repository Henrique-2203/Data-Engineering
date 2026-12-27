// Quanto tempo o banco (Neon) ficaria ACORDADO em cada situação, com relógio simulado (horas em segundos).
// Sobe o servidor de verdade (server/src/index.ts) com banco embutido e descartável, conta cada consulta e a hora dela, e aplica a
// regra do Neon grátis: dorme 5 minutos depois da última consulta. Não usa rede externa nem dados reais.
//
// Uso: node --import tsx e2e/neon-idle.mjs <cenário|todos> [raiz do código a medir]
//   A raiz permite medir outra versão: git worktree add /tmp/antes <commit> && ln -s "$PWD/node_modules" /tmp/antes/node_modules
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tempDir } from './_tmp.mjs';

const self = fileURLToPath(import.meta.url);
const root = path.resolve(process.argv[3] ?? path.join(path.dirname(self), '..'));
const scenario = process.argv[2] ?? 'todos';
const H = 3600_000;
const MIN = 60_000;
const SUSPEND = 5 * MIN;

const SCENARIOS = {
  'aba-esquecida': { hours: 24, limit: 1, text: '24 h, uma aba esquecida aberta, ninguém usando' },
  'call-sozinho': { hours: 8, limit: 0.4, text: '8 h, uma pessoa sozinha e muda na call' },
  'call-protegida': { hours: 8, limit: 0.4, text: '8 h, a mesma pessoa, com a proteção contra chamadas abandonadas ligada' },
  'call-dois': { hours: 8, limit: 1.2, text: '8 h, duas pessoas mudas na call' },
  'call-turn': { hours: 8, limit: 1.2, text: '8 h, duas pessoas na call, voz pelo TURN (a cota é protegida contra queda)' },
  musica: { hours: 8, limit: 0.4, text: '8 h, uma pessoa conectada ouvindo música no app (troca a cada 3,5 min)' },
  visitas: { hours: 24, limit: 1.2, text: '24 h, uma visita à página inicial a cada 20 min, ninguém no app' },
  dia: { hours: 24, limit: 9, text: '24 h: 4 h de conversa, 8 h de call esquecida a dois, 12 h com uma aba aberta' },
};

if (scenario === 'todos') {
  const rows = [];
  for (const name of Object.keys(SCENARIOS)) {
    const r = spawnSync(process.execPath, ['--import', 'tsx', self, name, root], { encoding: 'utf8', env: { ...process.env, JSON_OUT: '1' } });
    if (r.status) console.error(r.stdout, r.stderr);
    const line = r.stdout.split('\n').find((l) => l.startsWith('{'));
    if (line) rows.push(JSON.parse(line));
    if (r.status) process.exitCode = 1;
  }
  console.table(Object.fromEntries(rows.map((r) => [r.name, { consultas: r.queries, 'vezes que acordou': r.wakes, 'horas acordado': r.awakeH, 'CU-h (a 0,25 CU)': r.cu }])));
  process.exit();
}

// ---------- relógio simulado: vale para a hora e para os temporizadores criados pelo código do servidor ----------
const RealDate = Date;
const real = { setTimeout, clearTimeout, setInterval, clearInterval, setImmediate };
let vnow = RealDate.now();
const start = vnow;
globalThis.Date = class extends RealDate {
  constructor(...a) {
    a.length ? super(...a) : super(vnow);
  }
  static now() {
    return vnow;
  }
};
performance.now = () => vnow - start;
const timers = new Map();
let nextId = 1;
const fromServer = () => (new Error().stack.split('\n')[3] ?? '').includes(`${root}/server/src/`);
const add = (fn, ms, every, args) => {
  const t = { id: nextId++, at: vnow + Math.max(1, ms || 0), every: every ? Math.max(1, ms || 0) : 0, fn: () => fn(...args), unref: () => t, ref: () => t, hasRef: () => false, [Symbol.toPrimitive]: () => t.id };
  timers.set(t.id, t);
  return t;
};
globalThis.setTimeout = Object.assign((fn, ms, ...a) => (fromServer() ? add(fn, ms, false, a) : real.setTimeout(fn, ms, ...a)), real.setTimeout);
globalThis.setInterval = (fn, ms, ...a) => (fromServer() ? add(fn, ms, true, a) : real.setInterval(fn, ms, ...a));
globalThis.clearTimeout = globalThis.clearInterval = (t) => {
  if (t && timers.get(t.id) === t) timers.delete(t.id);
  else real.clearTimeout(t);
};

// ---------- banco embutido: conta as consultas e responde now() com a hora simulada ----------
const req = createRequire(path.join(root, 'server/package.json'));
const { PGlite } = await import(pathToFileURL(req.resolve('@electric-sql/pglite')).href.replace(/index\.cjs$/, 'index.js'));
const log = [];
let inflight = 0;
let measuring = false;
const who = () => {
  const f = new Error().stack.split('\n').map((l) => /server\/src\/([\w]+)\.ts:(\d+)/.exec(l)).find((m) => m && !['db', 'dbGuard'].includes(m[1]));
  return f ? f[1] : '?';
};
const q0 = PGlite.prototype.query;
const e0 = PGlite.prototype.exec;
const clock = (db) => e0.call(db, `set sim.now = '${new RealDate(vnow).toISOString()}'`);
PGlite.prototype.query = async function (...a) {
  if (measuring) log.push({ t: vnow, who: who(), sql: String(a[0]).trim().slice(0, 60) });
  inflight++;
  try {
    if (this.simReady) await clock(this);
    return await q0.apply(this, a);
  } finally {
    inflight--;
  }
};
PGlite.prototype.exec = async function (sql, ...a) {
  const out = await e0.call(this, sql, ...a);
  if (!this.simReady && sql.includes('create table if not exists users')) {
    await e0.call(this, `create schema if not exists sim;
      create or replace function sim.now() returns timestamptz language sql stable as $$ select coalesce(nullif(current_setting('sim.now', true), '')::timestamptz, pg_catalog.now()) $$;
      set search_path = sim, pg_catalog, public;
      do $$ declare c record; begin
        for c in select table_name, column_name from information_schema.columns where table_schema = 'public' and column_default = 'pg_catalog.now()' or column_default = 'now()' loop
          execute format('alter table public.%I alter column %I set default sim.now()', c.table_name, c.column_name);
        end loop; end $$;`);
    this.simReady = true;
  }
  return out;
};

const settle = async () => {
  for (let quiet = 0; quiet < 3; ) {
    await new Promise((r) => real.setImmediate(r));
    quiet = inflight ? 0 : quiet + 1;
  }
};
/** avança o relógio, disparando cada temporizador do servidor na hora dele */
async function advanceTo(target) {
  for (;;) {
    let first = null;
    for (const t of timers.values()) if (t.at <= target && (!first || t.at < first.at)) first = t;
    if (!first) break;
    vnow = Math.max(vnow, first.at);
    if (first.every) first.at = vnow + first.every;
    else timers.delete(first.id);
    first.fn();
    await settle();
  }
  vnow = target;
}

const PORT = 3400 + Object.keys(SCENARIOS).indexOf(scenario) + (process.argv[3] ? 20 : 0);
const dir = tempDir('resenha-neon-');
Object.assign(process.env, { PORT: String(PORT), DATA_DIR: path.join(dir, 'db'), BACKUP_DIR: path.join(dir, 'bk'), BACKUP_KEY: 'chave-de-teste-so-local', PWNED_CHECK: 'off', PLATFORM_ADMINS: 'equipe', REGISTRATION_CODE: '' });
if (scenario === 'call-turn') Object.assign(process.env, { CLOUDFLARE_TURN_KEY_ID: 'x', CLOUDFLARE_TURN_API_TOKEN: 'x' });
delete process.env.DATABASE_URL;
const quiet = console.log;
console.log = () => {};
await import(pathToFileURL(path.join(root, 'server/src/index.ts')).href);
console.log = quiet;
const BASE = `http://localhost:${PORT}`;
const { io } = await import(pathToFileURL(createRequire(path.join(root, 'client/package.json')).resolve('socket.io-client')).href);
await new Promise((r) => real.setTimeout(r, 300));

async function call(p, body, token, method = body ? 'POST' : 'GET') {
  const res = await fetch(`${BASE}/api${p}`, { method, headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${p}: ${res.status} ${JSON.stringify(json)}`);
  return json;
}
const reg = (u) => call('/auth/register', { username: u, password: 'Cor-Forte-Xis-42', displayName: u, acceptTerms: true });
const connect = (token) =>
  new Promise((ok, no) => {
    const s = io(BASE, { auth: { token }, transports: ['websocket'], forceNew: true });
    s.on('ready', () => {
      // o cliente compara o último "ping" com Date.now(): com a hora saltando minutos ele se acharia desconectado
      s.io.engine._hasPingExpired = () => false;
      ok(s);
    });
    s.on('connect_error', no);
  });
const ana = await reg('ana');
const { guild } = await call('/guilds', { name: 'Galera' }, ana.token);
const bia = await reg('bia');
await call(`/invites/${guild.inviteCode}/join`, {}, bia.token);
const voz = guild.channels.find((c) => c.type === 'voice').id;
const texto = guild.channels.find((c) => c.type === 'text').id;

// o que o app DESTA versão faz a cada minuto de call com mais alguém (sozinho não junta número nenhum e não manda nada)
const bySocket = readFileSync(path.join(root, 'client/src/lib/health.ts'), 'utf8').includes("'telemetry:call-health'");
const sample = { metrics: { voice_samples: { sum: 1, count: 1 }, voice_rtt: { sum: 35, count: 1 }, voice_loss: { sum: 0.2, count: 1 }, ...(scenario === 'call-turn' ? { turn_mb: { sum: 1, count: 0 } } : {}) }, errors: [] };
const telemetry = async (u) => {
  if (bySocket) {
    u.socket.emit('telemetry:call-health', sample);
    await u.socket.emitWithAck('together:get', {}); // espera o servidor receber (este evento não consulta o banco)
  } else await call('/telemetry/call-health', sample, u.token);
};
const join = (u) => u.socket.emitWithAck('voice:join', { channelId: voz, muted: true });

const acts = []; // [quando, o que fazer]
const at = (ms, fn) => acts.push([start0 + ms, fn]);
const every = (from, to, step, fn) => {
  for (let t = from; t < to; t += step) at(t, fn);
};
// a subida do servidor (faxinas iniciais, primeiro backup) não entra na conta
ana.socket = await connect(ana.token);
if (['call-dois', 'call-turn', 'dia'].includes(scenario)) bia.socket = await connect(bia.token);
let saiu = null; // a pessoa da 'call-protegida' tem de sair da call, e isso não pode custar nenhuma consulta
if (scenario === 'call-protegida') {
  await call('/admin/idle-call', { mode: 'on' }, (await reg('equipe')).token, 'PUT');
  ana.socket.on('voice:idle-warning', ({ id }) => ana.socket.emit('voice:idle-seen', { id, how: 'visible' }));
  ana.socket.on('voice:kicked', () => (saiu = vnow));
}
await advanceTo(vnow + 35 * MIN);
const start0 = vnow;
const { hours, limit, text } = SCENARIOS[scenario];
if (['call-sozinho', 'call-protegida'].includes(scenario)) at(0, () => join(ana));
// (dá tempo de o aviso ir e voltar pela conexão, que não obedece ao relógio simulado)
if (scenario === 'call-protegida') every(25 * MIN, 40 * MIN, 10_000, () => new Promise((r) => real.setTimeout(r, 20)));
if (['call-dois', 'call-turn'].includes(scenario)) {
  at(0, () => join(ana));
  at(0, () => join(bia));
  every(MIN, hours * H, MIN, async () => (await telemetry(ana), await telemetry(bia)));
}
if (scenario === 'musica') {
  let n = 0;
  every(0, hours * H, 3.5 * MIN, async () => {
    ana.socket.emit('activity:set', { name: 'Spotify', kind: 'music', details: `Faixa ${++n}` });
    await ana.socket.emitWithAck('together:get', {});
  });
}
if (scenario === 'visitas')
  every(MIN, hours * H, 20 * MIN, async () => {
    await call('/config');
    await call('/stats/view', { src: 'instagram' });
  });
if (scenario === 'dia') {
  every(0, 4 * H, 2 * MIN, () => call(`/channels/${texto}/messages`, { content: 'oi' }, ana.token));
  at(4 * H, () => join(ana));
  at(4 * H, () => join(bia));
  every(4 * H + MIN, 12 * H, MIN, async () => (await telemetry(ana), await telemetry(bia)));
  at(12 * H, () => bia.socket.disconnect());
  at(12 * H, () => ana.socket.emit('voice:leave'));
}

measuring = true;
acts.sort((a, b) => a[0] - b[0]);
for (const [t, fn] of acts) {
  await advanceTo(t);
  await fn();
  await settle();
}
await advanceTo(start0 + hours * H);
measuring = false;
if (scenario === 'call-protegida' && !saiu) {
  console.error('FALHOU: a pessoa não saiu da call abandonada');
  process.exit(1);
}

// regra do Neon: acordado da consulta até 5 min depois da última
let awake = 0;
let until = 0;
const wokenBy = {};
let wakes = 0;
for (const { t, who } of log) {
  if (t >= until) {
    wakes++;
    wokenBy[who] = (wokenBy[who] ?? 0) + 1;
    awake += SUSPEND;
  } else awake += t + SUSPEND - until;
  until = t + SUSPEND;
}
if (until > start0 + hours * H) awake -= until - (start0 + hours * H);
const awakeH = Math.round((awake / H) * 100) / 100;
const out = { name: text, queries: log.length, wakes, awakeH, cu: Math.round(awakeH * 25) / 100, wokenBy };
if (process.env.JSON_OUT) console.log(JSON.stringify(out));
else {
  console.log(`${text}\n  consultas: ${out.queries} · acordou ${wakes}x · ${awakeH} h acordado de ${hours} h · ${out.cu} CU-h (a 0,25 CU)`);
  console.log('  quem acordou:', JSON.stringify(wokenBy));
  if (process.env.VERBOSE) for (const l of log) console.log('  ', Math.round((l.t - start0) / MIN), 'min', l.who, l.sql.replace(/\s+/g, ' '));
}
// só cobra o limite da versão atual (medindo outra versão, é só informação)
if (!process.argv[3] && awakeH > limit) {
  console.error(`FALHOU: ${awakeH} h acordado; o combinado para este cenário é no máximo ${limit} h`);
  process.exit(1);
}
process.exit(0);
