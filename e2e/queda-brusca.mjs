// Processo morto sem aviso (kill -9) com um Postgres DE VERDADE, local e descartável:
//  - o uso da Cloudflare (que protege dinheiro) não some, e o limite do mês continua valendo depois de reiniciar;
//  - a trava IDLE_CALL=off vence o que estiver gravado no painel, também depois de reiniciar;
//  - desligar a proteção de chamadas com o banco fora: o que acontece de verdade.
// Uso: node e2e/queda-brusca.mjs [pasta de outra versão, só a parte da cota]   (precisa do Postgres instalado: initdb, pg_ctl e psql)
import { execFileSync, spawn } from 'node:child_process';
import { chownSync, existsSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { tempDir } from './_tmp.mjs';

const other = process.argv[2];
const root = path.resolve(other ?? '.');
const PORT = 3331;
const PGPORT = 54331;
const BASE = `http://localhost:${PORT}`;
const step = (m) => console.log(`✓ ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (c, m) => {
  if (!c) throw new Error(`FALHOU: ${m}`);
};
const pgBase = '/usr/lib/postgresql';
const bin = existsSync(pgBase) ? path.join(pgBase, readdirSync(pgBase).sort((a, b) => b - a)[0], 'bin') : null;
if (!bin) {
  console.error('NÃO RODOU: este teste precisa do Postgres instalado (pasta /usr/lib/postgresql).');
  process.exit(2);
}
const dir = tempDir('resenha-queda-');
const asRoot = process.getuid?.() === 0;
const ids = asRoot ? { uid: Number(execFileSync('id', ['-u', 'postgres'])), gid: Number(execFileSync('id', ['-g', 'postgres'])) } : {};
if (asRoot) chownSync(dir, ids.uid, ids.gid);
const pg = (cmd, args) => execFileSync(path.join(bin, cmd), args, { ...ids, cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] });
pg('initdb', ['-D', `${dir}/data`, '-U', 'teste', '-A', 'trust', '--no-sync']);
// (stdio ignorado: o Postgres herdaria o cano e o execFileSync esperaria para sempre)
const ctl = (...a) => execFileSync(path.join(bin, 'pg_ctl'), ['-D', `${dir}/data`, '-w', ...a], { ...ids, cwd: dir, stdio: 'ignore' });
const pgStart = () => ctl('-l', `${dir}/log`, '-o', `-p ${PGPORT} -c listen_addresses=127.0.0.1 -c unix_socket_directories= -c fsync=off`, 'start');
const sql = (q) => String(pg('psql', ['-h', '127.0.0.1', '-p', String(PGPORT), '-U', 'teste', '-d', 'postgres', '-tAc', q])).trim();

// "Cloudflare" de mentira
const cf = createServer((_q, res) => (res.setHeader('content-type', 'application/json'), res.end(JSON.stringify({ iceServers: [{ urls: ['turn:turn.cloudflare.com:3478'], username: 'u', credential: 'c' }] })))).listen(0);
await new Promise((r) => cf.once('listening', r));

let server;
let log = '';
const boot = async (env = {}) => {
  server = spawn(process.execPath, ['--import', 'tsx', 'server/src/index.ts'], {
    cwd: root,
    env: {
      ...process.env, PORT: String(PORT), DATABASE_URL: `postgresql://teste@127.0.0.1:${PGPORT}/postgres`, DATA_DIR: `${dir}/app/db`, PLATFORM_ADMINS: 'equipe', PWNED_CHECK: 'off', IDLE_CALL: '',
      CLOUDFLARE_TURN_KEY_ID: 'x', CLOUDFLARE_TURN_API_TOKEN: 'x', CLOUDFLARE_TURN_API_BASE: `http://localhost:${cf.address().port}`, CLOUDFLARE_TURN_LIMIT_MB: '1000', ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (d) => (log += d));
  server.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 100; i++) {
    if ((await fetch(`${BASE}/api/health`).catch(() => null))?.ok) return;
    await sleep(200);
  }
  throw new Error(`o servidor não subiu:\n${log.slice(-500)}`);
};
const stop = async (signal) => {
  const gone = new Promise((r) => server.once('exit', r));
  server.kill(signal);
  await gone;
};
async function api(p, body, token, method = body ? 'POST' : 'GET') {
  const res = await fetch(`${BASE}/api${p}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, ...(await res.json().catch(() => ({}))) };
}

try {
  pgStart();
  await boot();
  const equipe = await api('/auth/register', { username: 'equipe', password: 'Cor-Forte-Xis-42', displayName: 'Equipe', acceptTerms: true });
  const T = equipe.token;
  const use = async (mb) => assert((await api('/telemetry/call-health', { metrics: { sfu_mb: { sum: mb, count: 0 } } }, T)).status < 300, 'uso informado');
  const month = async () => {
    const c = await api('/admin/capacity', null, T);
    return (c.capacity?.turn ?? c.turn).monthMb;
  };
  const cloudflare = async () => (await api('/ice', null, T)).iceServers.some((s) => [s.urls].flat().some((u) => u.startsWith('turn:turn.cloudflare')));

  await use(300);
  await sleep(16_500);
  await stop('SIGKILL');
  await boot();
  const afterCrash = await month();
  console.log(`  300 MB usados, processo morto sem aviso, reiniciou: a conta do mês mostra ${afterCrash} MB`);
  assert(afterCrash >= 300, 'o uso sumiu com a queda do processo');
  assert(afterCrash <= 304, 'e conta a mais só a reserva (4 MB aqui)');
  assert(await cloudflare(), 'abaixo do limite: segue com a Cloudflare');
  if (other) throw new Error('(outra versão: só a parte da cota)');

  // muitas quedas seguidas chegando no limite: tem de pausar depois de reiniciar
  await use(1);
  await sleep(16_500);
  await stop('SIGKILL');
  assert(Number(sql(`select sum(sum) from call_health where metric in ('sfu_mb','quota_hold_mb')`)) >= 301, 'uso pequeno também está coberto no banco');
  await boot();
  await use(699);
  await sleep(16_500);
  await stop('SIGKILL');
  await boot();
  assert(!(await cloudflare()), 'chegou no limite e o processo morreu: a Cloudflare tem de continuar pausada depois de reiniciar');
  step('kill -9: o uso da Cloudflare não some, e o limite do mês continua pausando depois de reiniciar');

  // desligamento normal: exato, sem reserva sobrando deste processo
  const holds = () => Number(sql(`select coalesce(sum(sum), 0) from call_health where metric = 'quota_hold_mb'`));
  const old = holds();
  await use(1);
  await sleep(16_500);
  assert(holds() === old + 4, 'reserva deste processo');
  await stop('SIGTERM');
  assert(holds() === old, `desligar direito devolve a reserva (${old} → ${holds()})`);
  assert(Number(sql(`select sum(sum) from call_health where metric = 'sfu_mb'`)) >= 1000, 'e grava o uso exato');
  step('SIGTERM: grava o uso exato e devolve só a própria reserva');

  // ---------- proteção de chamadas: painel, banco fora e trava ----------
  await boot();
  const mode = async () => (await api('/admin/idle-call', null, T)).mode;
  const set = (m) => api('/admin/idle-call', { mode: m }, T, 'PUT');
  assert((await set('on')).mode === 'on', 'ligou');
  // só a gravação falha (o login ainda é conferido): desliga na hora e AVISA que não gravou
  sql(`create function falha() returns trigger language plpgsql as $$ begin raise exception 'cota' using errcode = '53000'; end $$; create trigger falha before insert or update on app_settings for each row when (new.name = 'idle_call') execute function falha()`);
  const half = await set('off');
  sql('drop trigger falha on app_settings');
  assert(half.status === 503 && /IDLE_CALL=off/.test(half.error), `avisa que não gravou: ${JSON.stringify(half)}`);
  assert((await mode()) === 'off', 'mas já está desligada agora');
  await stop('SIGTERM');
  await boot();
  assert((await mode()) === 'on', 'sem gravar, o reinício traz o modo antigo (é o que o aviso diz)');
  step('gravação falhou ao desligar: desliga na hora e avisa que um reinício traria o modo antigo de volta');

  ctl('-m', 'immediate', 'stop');
  await sleep(300);
  const down = await set('off');
  assert(down.status === 503, `banco fora: o painel não consegue desligar (${JSON.stringify(down)})`);
  pgStart();
  for (let i = 0; i < 60 && (await api('/admin/idle-call', null, T)).status !== 200; i++) await sleep(500);
  assert((await mode()) === 'on', 'e o modo não mudou: o painel não finge que desligou');
  step('banco fora do ar: o painel NÃO desliga (responde 503); o caminho é IDLE_CALL=off no Render');

  for (const value of ['off', ' OFF ']) {
    await stop('SIGKILL');
    await boot({ IDLE_CALL: value });
    await sleep(500);
    const st = await api('/admin/idle-call', null, T);
    assert(st.mode === 'off' && st.locked === true, `trava "${value}" vence o "ligada" gravado: ${JSON.stringify(st)}`);
    assert((await set('on')).status === 400 && (await set('observe')).status === 400, 'com a trava, o painel não liga');
    assert((await mode()) === 'off', 'continua desligada');
  }
  step('IDLE_CALL=off vence o painel e o que está gravado, também depois de reiniciar');
  console.log('\nQUEDA BRUSCA: TUDO CERTO');
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  server?.kill('SIGKILL');
  try {
    ctl('-m', 'immediate', 'stop');
  } catch {
    /* já parado */
  }
  cf.close();
}
process.exit();
