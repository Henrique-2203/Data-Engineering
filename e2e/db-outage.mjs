// Banco fora do ar por alguns segundos, com um Postgres DE VERDADE (local e descartável) que o teste derruba e religa:
//  - o servidor continua de pé, responde 503 (e não 401: ninguém é deslogado) e /api/ready conta a verdade sem consultar o banco;
//  - a call e o app voltam sozinhos, sem recarregar a página; poucas tentativas durante a queda;
//  - um backup que falha não derruba o servidor; sessão revogada continua barrada.
// Uso: npm run build && node e2e/db-outage.mjs   (precisa do Postgres instalado: initdb e pg_ctl)
import { execFileSync, spawn } from 'node:child_process';
import { chownSync, existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { tempDir } from './_tmp.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PORT = 3247;
const PGPORT = 54329;
const BASE = `http://localhost:${PORT}`;
const step = (m) => console.log(`✓ ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (c, m) => {
  if (!c) throw new Error(`FALHOU: ${m}`);
};
const until = async (fn, m, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await fn()) return;
  throw new Error(`FALHOU (tempo esgotado): ${m}`);
};

const base = '/usr/lib/postgresql';
const bin = existsSync(base) ? path.join(base, readdirSync(base).sort((a, b) => b - a)[0], 'bin') : null;
if (!bin) {
  console.error('NÃO RODOU: este teste precisa do Postgres instalado (pasta /usr/lib/postgresql).');
  process.exit(2);
}
const dir = tempDir('resenha-pg-');
// o Postgres se recusa a rodar como root: usa o usuário "postgres" do sistema
const asRoot = process.getuid?.() === 0;
const ids = asRoot ? { uid: Number(execFileSync('id', ['-u', 'postgres'])), gid: Number(execFileSync('id', ['-g', 'postgres'])) } : {};
if (asRoot) chownSync(dir, ids.uid, ids.gid);
const pg = (cmd, args) => execFileSync(path.join(bin, cmd), args, { ...ids, cwd: dir, stdio: 'ignore' });
pg('initdb', ['-D', `${dir}/data`, '-U', 'teste', '-A', 'trust', '--no-sync']);
const pgStart = () => pg('pg_ctl', ['-D', `${dir}/data`, '-w', '-l', `${dir}/log`, '-o', `-p ${PGPORT} -c listen_addresses=127.0.0.1 -c unix_socket_directories= -c fsync=off`, 'start']);
const pgStop = () => pg('pg_ctl', ['-D', `${dir}/data`, '-w', '-m', 'immediate', 'stop']);

let log = '';
let exited = null;
let server;
let browser;
let pgUp = false;
async function api(p, body, token) {
  const res = await fetch(`${BASE}/api${p}`, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, ...(await res.json().catch(() => ({}))) };
}
try {
  pgStart();
  pgUp = true;
  server = spawn(process.execPath, ['--import', 'tsx', 'server/src/index.ts'], {
    env: { ...process.env, PORT: String(PORT), DATABASE_URL: `postgresql://teste@127.0.0.1:${PGPORT}/postgres`, DATA_DIR: `${dir}/app/db`, PLATFORM_ADMINS: 'equipe', BACKUP_KEY: 'chave-de-teste-so-local', PWNED_CHECK: 'off' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (d) => (log += d));
  server.stderr.on('data', (d) => (log += d));
  server.on('exit', (c, s) => (exited = `${c ?? s}`));
  await until(async () => (await fetch(`${BASE}/api/health`).catch(() => null))?.ok, 'servidor subiu');
  assert((await api('/ready')).database === 'ok', '/ready com o banco no ar');

  const reg = (u) => api('/auth/register', { username: u, password: 'Cor-Forte-Xis-42', displayName: u, acceptTerms: true });
  const [ana, bia, equipe] = [await reg('ana'), await reg('bia'), await reg('equipe')];
  const { guild } = await api('/guilds', { name: 'Galera' }, ana.token);
  await api(`/invites/${guild.inviteCode}/join`, {}, bia.token);

  browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const open = async (token) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['microphone'] });
    await ctx.addInitScript((t) => {
      if (!localStorage.getItem('resenha.session')) localStorage.setItem('resenha.token', t);
      // guarda as conexões de tempo real para o teste poder derrubá-las
      const Real = WebSocket;
      globalThis.__ws = [];
      globalThis.WebSocket = class extends Real {
        constructor(...x) {
          super(...x);
          globalThis.__ws.push(this);
        }
      };
      performance.mark('abriu');
    }, token);
    const page = await ctx.newPage();
    await page.goto(`${BASE}/app`);
    await page.getByRole('dialog', { name: 'Novidades do Resenha' }).getByRole('button', { name: 'Entendi' }).click({ timeout: 2500 }).catch(() => {});
    await page.getByRole('button', { name: 'Sala de voz' }).first().click();
    await page.getByText('Voz conectada').waitFor({ timeout: 15_000 });
    return page;
  };
  const a = await open(ana.token);
  const b = await open(bia.token);
  const peers = (p) => p.evaluate(() => globalThis.__resenhaVoice.diagnosticPeers().filter((x) => x.pc.connectionState === 'connected').length);
  await until(async () => (await peers(a)) === 1 && (await peers(b)) === 1, 'call a dois');

  // ---------- cai ----------
  pgStop();
  pgUp = false;
  await sleep(500);
  assert(exited === null, `o servidor caiu junto com o banco (saída ${exited}):\n${log.slice(-600)}`);
  const down = await api('/bootstrap', null, ana.token);
  assert(down.status === 503 && !/ECONN|postgres|127\.0/i.test(JSON.stringify(down)), `503 sem detalhe interno (${JSON.stringify(down)})`);
  await Promise.all(Array.from({ length: 40 }, () => api('/bootstrap', null, ana.token)));
  const ready = await fetch(`${BASE}/api/ready`);
  assert(ready.status === 503 && (await ready.json()).database === 'down', '/ready não declara saúde falsa');
  assert((await fetch(`${BASE}/api/health`)).ok, 'o processo continua no ar (a hospedagem não reinicia à toa)');
  assert((await peers(a)) === 1, 'a call (direta entre os aparelhos) continua');
  step('banco caiu: servidor de pé, 503 sem detalhes internos, /ready diz a verdade, a call continua');

  // backup durante a queda: falha, avisa e NÃO derruba o servidor
  const bk = await api('/admin/backups/run', {}, equipe.token);
  assert(bk.status >= 500, 'backup recusado');

  // a conexão da ana cai durante a queda e a volta é recusada pelo servidor (a sessão não pode ser conferida)
  const drop = (p) => p.evaluate(() => globalThis.__ws.forEach((w) => w.close()));
  await drop(a);
  await a.getByText('Reconectando ao servidor…').waitFor();
  await sleep(6000);
  assert(await a.getByText('Reconectando ao servidor…').isVisible(), 'segue tentando');
  assert(await a.getByRole('button', { name: 'Sala de voz' }).first().isVisible(), 'não foi para a tela de login');
  const tries = (log.match(/nova tentativa em/g) ?? []).length;
  assert(tries <= 8, `poucas tentativas chegaram ao banco durante a queda (${tries})`);

  // ---------- volta ----------
  pgStart();
  pgUp = true;
  await a.getByText('Reconectando ao servidor…').waitFor({ state: 'hidden', timeout: 45_000 });
  await until(async () => (await api('/ready')).database === 'ok', '/ready volta ao normal');
  await until(async () => (await peers(a)) === 1 && (await peers(b)) === 1, 'a call se refez');
  assert(exited === null, 'servidor nunca caiu');
  step(`banco voltou: o app reconectou sozinho e voltou para a call, sem recarregar (${tries} tentativas durante a queda)`);

  // ---------- backup que falha no meio não derruba o servidor; o seguinte dá certo ----------
  const psql = (sql) => execFileSync(path.join(bin, 'psql'), ['-h', '127.0.0.1', '-p', String(PGPORT), '-U', 'teste', '-d', 'postgres', '-c', sql], { stdio: 'ignore' });
  psql(`alter table backups rename column verified to v2`);
  assert((await api('/admin/backups/run', {}, equipe.token)).status === 500, 'backup falhou');
  await sleep(1100); // o nome do backup tem a hora em segundos: dois no mesmo segundo teriam o mesmo nome
  assert(exited === null, `um backup que falhou derrubou o servidor (saída ${exited})`);
  psql(`alter table backups rename column v2 to verified`);
  const next = await api('/admin/backups/run', {}, equipe.token);
  assert(next.ok, `o backup seguinte funciona (${next.error})`);
  step('backup que falha não derruba o servidor, e o seguinte funciona');

  // ---------- revogação continua valendo na hora ----------
  await fetch(`${BASE}/api/auth/logout`, { method: 'POST', headers: { authorization: `Bearer ${bia.token}` } });
  assert((await api('/bootstrap', null, bia.token)).status === 401, 'sessão encerrada continua barrada');
  step('sessão encerrada: 401 (indisponibilidade nunca vira acesso)');
  console.log('\nTUDO CERTO (banco fora do ar)');
} catch (e) {
  console.error(e);
  console.error(log.split('\n').slice(-15).join('\n'));
  process.exitCode = 1;
} finally {
  await browser?.close();
  server?.kill();
  if (pgUp) pgStop();
  await sleep(300);
}
