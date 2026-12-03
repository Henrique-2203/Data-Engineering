// Laboratório LOCAL e exclusivo de notificações / Founder Center.
// Sobe o servidor com o motor LIGADO, banco temporário embutido (PGlite), caixa de TESTE (nada é enviado de verdade) e dados de
// exemplo SINTÉTICOS criados pelas rotas reais. Não toca em produção, no Neon, no Render nem em nenhuma credencial.
//
// Windows (PowerShell, na pasta do projeto):   npm ci ; npm run build ; npm run lab:notifications
// Depois abra o endereço mostrado e entre com a conta da equipe (usuário e senha impressos no terminal; só valem neste laboratório).
// Variáveis opcionais: LAB_PORT (padrão 3300) e LAB_SEED=none para começar vazio. O servidor escuta em todas as interfaces: no
// celular da MESMA rede Wi-Fi abra http://<IP do computador>:3300/app (só para teste; não exponha à internet).
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const LAB_PASSWORD = 'Lab-Forte-Xis-42';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Pasta do banco do laboratório usado À MÃO (lab:notifications / lab:fcm): dentro do projeto, ignorada pelo git, NUNCA em %TEMP%. */
export const LAB_DATA_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '.lab-data');

/**
 * dataRoot: onde criar o banco descartável. Testes automáticos usam a pasta temporária do sistema (padrão); o laboratório manual usa
 * LAB_DATA_ROOT, porque no Windows a limpeza de temporários (Armazenamento/Storage Sense, antivírus) pode apagar arquivos do banco
 * COM o servidor rodando (N4.2.1: reproduzido; gera "could not open directory pg_tblspc" e "could not create directory base/5").
 */
export async function startLab({ port = 3300, seed = 'full', engine = true, env = {}, dataRoot = tmpdir() } = {}) {
  const base = `http://localhost:${port}`;
  // já existe algo respondendo nesta porta (laboratório antigo ainda aberto?): não sobe outro "por cima" sem avisar
  try {
    const old = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1500) });
    if (old) throw Object.assign(new Error(`Já existe um servidor respondendo na porta ${port} (provavelmente um laboratório antigo ainda aberto). Feche-o antes (veja docs/FCM-N4-2.md §6).`), { portBusy: true });
  } catch (e) {
    if (e.portBusy) throw e;
    /* porta livre: segue */
  }
  mkdirSync(dataRoot, { recursive: true });
  const dataDir = mkdtempSync(path.join(dataRoot, 'resenha-lab-'));
  const server = spawn(process.execPath, ['--import', 'tsx', 'server/src/index.ts'], {
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: dataDir,
      PLATFORM_ADMINS: 'equipe,fundador',
      PUSH_TEST_OUTBOX: '1',
      // chave de backup descartável (só vale neste laboratório) para o backup real rodar e gerar o aviso de backup
      BACKUP_KEY: randomBytes(16).toString('hex'),
      NOTIFICATION_TEST_OUTBOX: '1',
      NOTIFICATION_TICK_MS: '1000',
      ...(engine ? { NOTIFICATION_ENGINE_ENABLED: '1' } : {}),
      ...env,
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  server.stderr.on('data', (d) => /\[ice\]|BACKUP_KEY/.test(String(d)) || process.stderr.write(`[servidor] ${d}`));
  let exited = null;
  server.on('exit', (code) => (exited = code ?? -1));
  const api = async (p, body, token, method) => {
    const res = await fetch(`${base}/api${p}`, {
      method: method ?? (body ? 'POST' : 'GET'),
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, ...(await res.json().catch(() => ({}))) };
  };
  for (let i = 0; i < 120; i++) {
    // o servidor deste laboratório caiu ao subir (porta ocupada, banco com problema...): erro claro em vez de usar outro servidor
    if (exited !== null) throw new Error(`O servidor do laboratório parou ao iniciar (código ${exited}). Veja as mensagens [servidor] acima.`);
    try {
      if ((await fetch(`${base}/api/health`)).ok) break;
    } catch {
      /* ainda subindo */
    }
    await sleep(500);
  }
  if (exited !== null) throw new Error(`O servidor do laboratório parou ao iniciar (código ${exited}).`);
  const users = {};
  const reg = async (u, displayName = u) => (users[u] = (await api('/auth/register', { username: u, password: LAB_PASSWORD, displayName, acceptTerms: true })));
  const lab = { base, api, server, users, reg, dataDir, stop: () => server.kill() };
  if (seed !== 'none') await seedLab(lab, seed);
  return lab;
}

/** Dados SINTÉTICOS pelos fluxos reais (cadastro, suporte, denúncia, lista de espera, apoio, aviso crítico de teste). */
export async function seedLab(lab, seed = 'full') {
  const { api, reg } = lab;
  const equipe = await reg('equipe', 'Fundadora');
  await reg('fundador', 'Fundador');
  if (seed === 'empty') return;
  if (seed === 'visual') return seedVisual(lab, equipe);
  const ana = await reg('ana', 'Ana');
  const bia = await reg('bia', 'Bia');
  const caio = await reg('caio', 'Caio');
  const dani = await reg('dani', 'Dani');
  // denunciar um perfil exige conviver (mesmo servidor): ana cria e os outros entram
  const { guild } = await api('/guilds', { name: 'Galera do laboratório' }, ana.token);
  for (const u of [bia, caio, dani]) await api(`/invites/${guild.inviteCode}/join`, {}, u.token);
  await api('/support', { category: 'bug', subject: 'Exemplo de chamado', message: 'Texto de exemplo do laboratório.' }, ana.token);
  await api('/support', { category: 'idea', subject: 'Outro exemplo', message: 'Mais um texto de exemplo.' }, bia.token);
  await api('/reports', { type: 'user', id: ana.user.id, reason: 'selfharm', details: 'exemplo' }, caio.token);
  await api('/reports', { type: 'user', id: bia.user.id, reason: 'spam', details: 'exemplo' }, dani.token);
  await api('/waitlist', { name: 'Pessoa Exemplo', email: 'exemplo-lab@example.com', platforms: ['android'], consent: true, source: 'instagram' });
  const s = (await api('/admin/apoio', null, equipe.token)).settings;
  if (s) {
    await api('/admin/apoio', { ...s, enabled: true, pixKey: 'lab@example.com', name: 'Resenha Lab', city: 'Sao Paulo' }, equipe.token, 'PUT');
    await api('/apoio/claim', {}, dani.token);
  }
  // aviso crítico (P0) de TESTE: só existe no laboratório; a produção não tem produtor automático de P0
  await api('/notifications/test-event', { priority: 0 }, equipe.token);
  await sleep(300);
}

// ---- uso direto: node scripts/notifications-lab.mjs ----
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.LAB_PORT) || 3300;
  const lab = await startLab({ port, seed: process.env.LAB_SEED === 'none' ? 'empty' : 'full', dataRoot: LAB_DATA_ROOT, env: { RESENHA_LAB: '1', DATABASE_URL: '' } });
  console.log(`\nLaboratório de notificações pronto (nada é enviado de verdade; banco temporário).`);
  console.log(`  Endereço:  ${lab.base}/app   (no celular da mesma rede: http://<IP do computador>:${port}/app)`);
  console.log(`  Equipe:    usuário "equipe" ou "fundador"   senha "${LAB_PASSWORD}"`);
  console.log(`  Comuns:    ana, bia, caio, dani (mesma senha) — usuário comum NÃO vê o Founder Center`);
  console.log(`  Banco descartável: ${lab.dataDir}`);
  console.log(`  Para parar: Ctrl+C\n`);
  const stop = () => {
    lab.stop();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  lab.server.on('exit', () => process.exit(1));
}

/**
 * Cenário representativo para AVALIAÇÃO VISUAL (sem avisos de teste repetidos): cadastros, suporte, denúncias de motivos diferentes,
 * lista de espera, apoio pendente e confirmado, backup real. Tudo pelos produtores reais do laboratório.
 */
export async function seedVisual(lab, equipe) {
  const { api, reg } = lab;
  const names = ['ana', 'bia', 'caio', 'dani', 'edu', 'fabi', 'gabi', 'hugo'];
  const u = {};
  for (const n of names) u[n] = await reg(n, n[0].toUpperCase() + n.slice(1));
  const { guild } = await api('/guilds', { name: 'Galera do laboratório' }, u.ana.token);
  for (const n of names.slice(1)) await api(`/invites/${guild.inviteCode}/join`, {}, u[n].token);
  await api('/support', { category: 'bug', subject: 'A call corta o áudio', message: 'Texto de exemplo do laboratório.' }, u.ana.token);
  await api('/support', { category: 'account', subject: 'Não consigo trocar a foto', message: 'Texto de exemplo do laboratório.' }, u.bia.token);
  await api('/support', { category: 'idea', subject: 'Sugestão de tema', message: 'Texto de exemplo do laboratório.' }, u.edu.token);
  await api('/reports', { type: 'user', id: u.ana.user.id, reason: 'selfharm', details: 'exemplo' }, u.caio.token);
  await api('/reports', { type: 'user', id: u.bia.user.id, reason: 'harassment', details: 'exemplo' }, u.dani.token);
  await api('/reports', { type: 'user', id: u.fabi.user.id, reason: 'spam', details: 'exemplo' }, u.gabi.token);
  for (const [i, nome] of ['Pessoa Um', 'Pessoa Dois', 'Pessoa Três'].entries()) await api('/waitlist', { name: nome, email: `exemplo-lab-${i}@example.com`, platforms: ['android'], consent: true, source: 'instagram' });
  const s = (await api('/admin/apoio', null, equipe.token)).settings;
  if (s) {
    await api('/admin/apoio', { ...s, enabled: true, pixKey: 'lab@example.com', name: 'Resenha Lab', city: 'Sao Paulo' }, equipe.token, 'PUT');
    await api('/apoio/claim', {}, u.dani.token);
    await api('/apoio/claim', {}, u.hugo.token);
    await api(`/admin/apoio/${u.hugo.user.id}/confirm`, { amountCents: null }, equipe.token);
  }
  await api('/admin/backups/run', {}, equipe.token);
  // falhas de e-mail repetidas pelo caminho real do motor (agrupadas numa única ocorrência técnica)
  await api('/notifications/test-ops', { email: 6 }, equipe.token);
  await sleep(500);
}
