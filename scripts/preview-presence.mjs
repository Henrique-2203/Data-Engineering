// Prévia local interativa do Avatar & Presence 2.0, com dados FICTÍCIOS (ana, bia, caio, dani, equipe). Banco temporário: nada de produção.
// Uso: npm run build && npm run preview:presence   → abre em http://localhost:3399/app (senha de todas as contas: Cor-Forte-Xis-42)
import { spawn } from 'node:child_process';
import { tempDir } from '../e2e/_tmp.mjs';

const PORT = Number(process.env.PORT ?? 3399);
const BASE = `http://localhost:${PORT}`;
const PASS = 'Cor-Forte-Xis-42';
const server = spawn(process.execPath, ['--import', 'tsx', 'server/src/index.ts'], {
  env: { ...process.env, PORT: String(PORT), DATA_DIR: tempDir('resenha-previa-'), PLATFORM_ADMINS: 'equipe' },
  stdio: ['ignore', 'ignore', 'inherit'],
});
const stop = () => { server.kill(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
const api = async (p, body, token, method) => {
  const res = await fetch(`${BASE}/api${p}`, { method: method ?? (body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, ...(await res.json().catch(() => ({}))) };
};
for (let i = 0; i < 80; i++) {
  try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch {}
  await new Promise((r) => setTimeout(r, 500));
}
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
