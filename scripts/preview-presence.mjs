// Prévia local interativa do Avatar & Presence 2.0, com dados FICTÍCIOS (ana, bia, caio, dani, equipe). Banco temporário: nada de produção.
// Uso: npm run build && npm run preview:presence   → abre em http://127.0.0.1:3399/app (senha de todas as contas: Cor-Forte-Xis-42)
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PORT = Number(process.env.PORT ?? 3399);
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) throw new Error('Informe uma porta válida para a prévia.');
const BASE = `http://127.0.0.1:${PORT}`;
const PASS = 'Cor-Forte-Xis-42';
const dataDir = mkdtempSync(path.join(tmpdir(), 'resenha-previa-'));
const server = spawn(process.execPath, ['--import', 'tsx', 'server/src/index.ts'], {
  env: {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    PORT: String(PORT),
    RESENHA_LISTEN_HOST: '127.0.0.1',
    DATA_DIR: dataDir,
    APP_ENV: 'staging',
    PWNED_CHECK: 'off',
    PLATFORM_ADMINS: 'equipe',
  },
  stdio: ['ignore', 'pipe', 'inherit'],
});
server.stdout.pipe(process.stdout);
server.once('close', (code) => {
  rmSync(dataDir, { recursive: true, force: true });
  process.exitCode ??= code ?? 0;
});
const stop = () => server.kill();
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
const api = async (p, body, token, method) => {
  const res = await fetch(`${BASE}/api${p}`, { method: method ?? (body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json();
  if (!res.ok) throw new Error(`${p} (${res.status}): ${data.error ?? 'não foi possível preparar a prévia'}`);
  return data;
};
const ready = new Promise((resolve, reject) => {
  let output = '';
  const timeout = setTimeout(() => reject(new Error('O servidor da prévia não iniciou a tempo.')), 40_000);
  server.once('error', reject);
  server.once('exit', () => reject(new Error('O servidor da prévia encerrou antes de iniciar.')));
  server.stdout.on('data', function onOutput(chunk) {
    output += chunk.toString();
    if (!output.includes(`[resenha] rodando em http://localhost:${PORT}`)) return;
    server.stdout.off('data', onOutput);
    clearTimeout(timeout);
    resolve();
  });
  // Depois de iniciado, o servidor continua no ar até Ctrl+C.
  server.stdout.once('end', () => clearTimeout(timeout));
  timeout.unref();
});
try {
  await ready;
  const reg = (u, d) => api('/auth/register', { username: u, password: PASS, displayName: d, acceptTerms: true });
  const equipe = await reg('equipe', 'Equipe');
  const [ana, bia, caio, dani] = [await reg('ana', 'Ana'), await reg('bia', 'Bia'), await reg('caio', 'Caio'), await reg('dani', 'Dani')];
  const { guild } = await api('/guilds', { name: 'Galera' }, ana.token);
  for (const u of [bia, caio, dani]) await api(`/invites/${guild.inviteCode}/join`, {}, u.token);
  await api('/admin/apoio', { enabled: true, pixKey: '7d3c2a1b-4e5f-4a6b-8c9d-0e1f2a3b4c5d', name: 'Resenha', city: 'Sao Paulo', deadline: '2026-12-31', minCents: 500, goalSupporters: 10, goalCents: 10000 }, equipe.token, 'PUT');
  await api('/apoio', null, ana.token);
  await api('/apoio/claim', {}, ana.token);
  await api(`/admin/apoio/${ana.user.id}/confirm`, {}, equipe.token);
  await api('/apoio/ring', { ring: 'raiz' }, ana.token);
  await api('/me/presence', { status: 'busy' }, caio.token, 'PUT');
  await api('/me/presence', { status: 'away' }, dani.token, 'PUT');
  console.log(`\nPrévia pronta: ${BASE}/app\nContas fictícias (senha ${PASS}): ana (com anel e insígnia), bia, caio (Ocupado), dani (Ausente), equipe.`);
  console.log('Dica: abra duas janelas (uma anônima) com contas diferentes. Troque o status clicando no seu avatar. Ctrl+C encerra e apaga tudo.\n');
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
  stop();
}
