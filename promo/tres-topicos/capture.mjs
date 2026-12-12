// Telas reais do app para o vídeo "3 coisas que o Resenha faz" (grátis, assistir juntos, senha vazada).
// Contas e servidores de mentira (ana, bia, caio, duda); o "vídeo" do Assistir juntos e o "jogo" da
// transmissão são a corrida neon nossa (promo/game.mjs), nada de conteúdo de terceiros.
// A contagem de vazamentos da tela de cadastro vem do serviço de verdade (Have I Been Pwned):
// precisa de internet liberada para api.pwnedpasswords.com.
// Uso: npm run build && node promo/tres-topicos/capture.mjs
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { tempDir } from '../../e2e/_tmp.mjs';
import { useCallTool } from '../../e2e/_ui.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const sharp = require('sharp');
const PORT = 3231;
const FAKE = 3232;
const BASE = `http://localhost:${PORT}`;
const OUT = path.resolve('promo/out/tres-topicos/shots');
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const GAME = readFileSync(path.resolve('promo/game.mjs'), 'utf8').replace(/^export /gm, '');
const PASS = 'Cor-Forte-Xis-42';
const LEAKED = 'Senha@123456'; // passa nas regras do Resenha, mas já apareceu em vazamentos de outros sites

// "YouTube" de mentira: só o título do vídeo
const upstream = createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/yt-oembed') {
    res.setHeader('content-type', 'application/json');
    const id = u.searchParams.get('url') ?? '';
    const title = id.includes('bbbbbbbbbbb') ? 'Corrida Neon: melhores momentos 🏁' : 'Corrida Neon: a volta mais insana 🔥';
    return res.end(JSON.stringify({ title, author_name: 'Canal da Galera' }));
  }
  res.statusCode = 404;
  res.end();
});
await new Promise((r) => upstream.listen(FAKE, r));
const server = spawn(process.execPath, ['--import', 'tsx', 'server/src/index.ts'], {
  env: { ...process.env, PORT: String(PORT), DATA_DIR: tempDir('resenha-3top-'), PLATFORM_ADMINS: 'equipe', NODE_USE_ENV_PROXY: '1', EMBED_YOUTUBE_OEMBED: `http://localhost:${FAKE}/yt-oembed` },
  stdio: 'ignore',
});
const api = async (p, body, token, method) => {
  const res = await fetch(`${BASE}/api${p}`, { method: method ?? (body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, ...(await res.json().catch(() => ({}))) };
};

// player falso no endereço do YouTube: desenha a corrida neon e fala o protocolo do player
const PLAYER = `<!doctype html><body style="margin:0;background:#000;overflow:hidden"><canvas id=c width=1280 height=720 style="width:100vw;height:100vh;object-fit:cover"></canvas><script>
${GAME}
const c = document.getElementById('c'); let t = Number(new URL(location.href).searchParams.get('start') || 0), playing = true, last = performance.now();
const send = (o) => parent.postMessage(JSON.stringify(o), '*');
(function loop(){ const n = performance.now(); if (playing) t += (n - last) / 1000; last = n; drawGame(c, t, { boost: 0.6 }); requestAnimationFrame(loop); })();
setInterval(() => send({ event: 'infoDelivery', info: { currentTime: t, playerState: playing ? 1 : 2, duration: 754 } }), 250);
addEventListener('message', (e) => { let d; try { d = JSON.parse(e.data); } catch { return; }
  if (d.event === 'listening') send({ event: 'onReady' });
  if (d.event !== 'command') return; const a = d.args || [];
  if (d.func === 'playVideo') playing = true; if (d.func === 'pauseVideo') playing = false; if (d.func === 'seekTo') t = a[0]; });
</script>`;

let browser;
try {
  for (let i = 0; i < 90; i++) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) break;
    } catch {}
    await sleep(400);
  }
  const reg = (u, d) => api('/auth/register', { username: u, password: PASS, displayName: d, acceptTerms: true });
  const ana = await reg('ana', 'Ana');
  const bia = await reg('bia', 'Bia');
  const caio = await reg('caio', 'Caio');
  const duda = await reg('duda', 'Duda');
  const equipe = await reg('equipe', 'Equipe');
  const { guild } = await api('/guilds', { name: 'Resenha dos Crias' }, ana.token);
  for (const u of [bia, caio, duda]) await api(`/invites/${guild.inviteCode}/join`, {}, u.token);
  for (const [u, b] of [[ana, 'cidade-neon'], [bia, 'espaco'], [caio, 'corrida'], [duda, 'fliperama']]) await api('/me', { callBanner: `preset:${b}` }, u.token, 'PATCH');
  const geral = guild.channels.find((c) => c.type === 'text').id;
  const say = (t, content) => api(`/channels/${geral}/messages`, { content }, t.token);
  await say(bia, 'gente, hoje tem call? 👀');
  await say(caio, 'bora! 21h todo mundo lá');
  await say(ana, 'fechou. vou transmitir a corrida nova 🏎️');
  await say(duda, 'leva a pipoca que hoje tem campeonato 🍿');
  await say(bia, 'kkkkk eu levo o refri');

  // servidores públicos para o Explorar
  const png = (c1, c2) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs><rect width="128" height="128" rx="28" fill="url(#g)"/></svg>`)).png().toBuffer();
  const publics = [
    [caio, 'Clã do Bomb', 'fps', 'Clã de CS: treino toda noite, mix de fim de semana e calls abertas.', '#ff7a45', '#d4380d'],
    [duda, 'Noite de Corrida', 'jogos', 'Corridas em grupo, campeonato todo sábado e call aberta de madrugada.', '#9254de', '#531dab'],
    [bia, 'Estudo em Call', 'estudos', 'Sala de foco: estudar juntos, sem distração, com pausa na hora certa.', '#36cfc9', '#08979c'],
  ];
  for (const [owner, name, category, description, c1, c2] of publics) {
    const g = (await api('/guilds', { name, public: true, category }, owner.token)).guild;
    await api(`/guilds/${g.id}`, { description, rules: '1. Respeito.\n2. Sem spam.', rulesRequired: true }, owner.token, 'PATCH');
    const up = await fetch(`${BASE}/api/guilds/${g.id}/icon`, { method: 'POST', headers: { 'content-type': 'image/png', authorization: `Bearer ${owner.token}` }, body: await png(c1, c2) });
    if (!up.ok) throw new Error(`ícone de ${name}: ${up.status}`);
  }

  // apoio ligado (chave Pix aleatória de mentira)
  const set = (await api('/admin/apoio', null, equipe.token)).settings;
  const ap = await api('/admin/apoio', { ...set, enabled: true, pixKey: '3f2a9c1e-5b7d-4e8a-9c0f-1a2b3c4d5e6f', name: 'Resenha BR', city: 'Sao Paulo' }, equipe.token, 'PUT');
  if (ap.status >= 400) throw new Error(`apoio: ${JSON.stringify(ap)}`);

  browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const open = async (token, { streamer = false } = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, permissions: ['microphone'], colorScheme: 'dark' });
    await ctx.addInitScript(
      (t) => {
        if (t) localStorage.setItem('resenha.token', t);
        localStorage.setItem('resenha.voiceSettings', JSON.stringify({ turbo: true, noiseMode: 'browser', screenPreset: '1080p60', performanceMode: false }));
      },
      token ?? null,
    );
    await ctx.route('https://www.youtube-nocookie.com/embed/**', (r) => r.fulfill({ contentType: 'text/html', body: PLAYER }));
    if (streamer) {
      await ctx.addInitScript({
        content: `${GAME}
          navigator.mediaDevices.getDisplayMedia = async () => {
            const c = document.createElement('canvas');
            c.width = 1920;
            c.height = 1080;
            const t0 = performance.now();
            setInterval(() => drawGame(c, (performance.now() - t0) / 1000, { boost: 0.8 }), 1000 / 60);
            return c.captureStream(60);
          };`,
      });
    }
    // a linha técnica (FPS/Mbps) mostra o PC de teste com vários navegadores abertos: não entra no vídeo
    await ctx.addInitScript(() =>
      document.addEventListener('DOMContentLoaded', () => {
        const st = document.createElement('style');
        st.textContent = '.stream-stats,.send-stats{display:none!important}';
        document.head.appendChild(st);
      }),
    );
    const page = await ctx.newPage();
    page.on('pageerror', (e) => console.error('[pageerror]', e.message));
    return page;
  };
  const enter = async (page) => {
    await page.goto(`${BASE}/app`);
    await page.getByRole('dialog', { name: 'Novidades do Resenha' }).getByRole('button', { name: 'Entendi' }).click({ timeout: 5000 }).catch(() => {});
  };
  const shot = async (page, name) => {
    await sleep(700);
    await page.screenshot({ path: path.join(OUT, `${name}.png`) });
    console.log('✓', name);
  };
  const join = async (page) => {
    await page.getByRole('button', { name: 'Sala de voz' }).first().click();
    const b = page.getByRole('button', { name: 'Entrar na chamada' });
    if (await b.isVisible().catch(() => false)) await b.click();
    await page.getByText('Voz conectada').waitFor({ timeout: 15000 });
  };

  // ---------- site (sem conta) ----------
  const ps = await open(null);
  await ps.goto(`${BASE}/`);
  await sleep(1500);
  await shot(ps, 'site');
  await ps.context().close();

  // ---------- chat, Explorar e Apoio (Ana) ----------
  const pa = await open(ana.token, { streamer: true });
  await enter(pa);
  await pa.getByRole('button', { name: 'geral' }).first().click();
  await pa.getByText('kkkkk eu levo o refri').waitFor();
  await shot(pa, 'chat');
  await pa.getByRole('button', { name: 'Explorar servidores' }).click();
  await pa.getByRole('dialog', { name: 'Explorar servidores' }).getByText('Clã do Bomb').waitFor({ timeout: 10000 });
  await shot(pa, 'explorar');
  await pa.keyboard.press('Escape');
  await pa.getByRole('button', { name: 'Apoie o Resenha' }).click();
  const dlg = pa.getByRole('dialog', { name: 'Apoie o Resenha 💚' });
  await dlg.getByRole('img', { name: 'QR Code do Pix' }).waitFor();
  await shot(pa, 'apoio');
  await pa.keyboard.press('Escape');
  await pa.getByRole('button', { name: 'geral' }).first().click().catch(() => {});

  // ---------- call com a galera, transmissão ----------
  const pb = await open(bia.token);
  const pc = await open(caio.token);
  const pd = await open(duda.token);
  for (const p of [pb, pc, pd]) await enter(p);
  for (const p of [pa, pb, pc, pd]) await join(p);
  await sleep(2500);
  await shot(pa, 'call');
  await pa.getByRole('button', { name: 'Transmitir tela' }).first().click().catch(async () => useCallTool(pa, 'Transmitir tela'));
  const td = pa.getByRole('dialog', { name: 'Transmitir tela' });
  await td.getByRole('button', { name: 'Escolher tela e transmitir' }).click();
  await pa.getByText('Sua tela').waitFor({ timeout: 15000 });
  await pb.getByRole('button', { name: 'Assistir transmissão' }).click();
  await pb.locator('.tile.screen video').waitFor({ timeout: 15000 });
  await sleep(4000);
  await shot(pb, 'transmissao');
  // para de transmitir (o painel de Assistir juntos precisa do palco livre)
  await pa.getByRole('button', { name: /Parar de transmitir|Parar transmissão/ }).first().click().catch(() => {});
  await sleep(1500);

  // ---------- Assistir juntos ----------
  await useCallTool(pb, 'Assistir juntos');
  await pb.getByLabel('Link do YouTube').fill('https://youtu.be/aaaaaaaaaaa');
  await shot(pb, 'juntos-link');
  await pb.getByRole('button', { name: 'Assistir juntos' }).last().click();
  await pa.locator('.tile.together').waitFor({ timeout: 15000 });
  await sleep(3500);
  await pa.locator('.tile.together').hover({ position: { x: 300, y: 200 } });
  await shot(pa, 'juntos-tela');
  await pc.locator('.tile.together').waitFor({ timeout: 15000 });
  await shot(pc, 'juntos-outro');
  // fila: segundo vídeo
  await pa.locator('.tile.together').hover({ position: { x: 300, y: 200 } });
  await pa.getByRole('button', { name: 'Fila' }).click();
  await pa.getByLabel('Link do YouTube').fill('https://youtu.be/bbbbbbbbbbb');
  await pa.getByRole('button', { name: 'Adicionar à fila' }).click();
  await sleep(1500);
  await shot(pa, 'juntos-fila');
  await pa.keyboard.press('Escape');

  // ---------- cadastro com senha que já vazou (serviço de verdade) ----------
  const pn = await open(null);
  await pn.goto(`${BASE}/app?cadastro=1`);
  await pn.getByLabel('Nome de usuário').fill('lia');
  const dn = pn.getByLabel(/Nome de exibição|Como quer ser chamado/);
  if (await dn.count()) await dn.first().fill('Lia');
  await pn.getByLabel('Senha', { exact: true }).fill(LEAKED);
  await pn.getByRole('checkbox').check();
  await shot(pn, 'senha-0');
  await pn.getByRole('button', { name: /Criar conta/ }).click();
  await pn.getByText(/já apareceu em vazamentos/).waitFor({ timeout: 15000 });
  await shot(pn, 'senha-vazada');
  const msg = await pn.getByText(/já apareceu em vazamentos/).first().innerText();
  console.log('mensagem do app:', msg);
  console.log('\nTelas em promo/out/tres-topicos/shots');
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  await browser?.close();
  server.kill();
  upstream.close();
}
