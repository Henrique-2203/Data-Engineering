// Captura as telas REAIS do app para a animação do vídeo "Tem pra celular?".
// Sobe o servidor local com banco temporário (nunca toca o site no ar), cria o servidor oficial e faz o
// caminho de verdade: "tel" no celular (site → Android → criar conta → call) e "bia" no PC (site → criar
// conta → mesma call). Salva PNGs + posições dos botões (para o toque da animação) em promo/out/celular/telas/.
// Uso: npm run build && node promo/celular/capturar.mjs
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { tempDir } from '../../e2e/_tmp.mjs';
import { useCallTool } from '../../e2e/_ui.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const PORT = 3291;
const BASE = `http://localhost:${PORT}`;
const OUT = path.resolve('promo/out/celular/telas');
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = spawn(process.execPath, ['--import', 'tsx', 'server/src/index.ts'], {
  env: { ...process.env, PORT: String(PORT), DATA_DIR: tempDir('resenha-motion-'), PLATFORM_ADMINS: 'equipe' },
  stdio: ['ignore', 'ignore', 'pipe'],
});
server.stderr.on('data', (d) => /\[ice\]|BACKUP_KEY/.test(d) || process.stderr.write(`[server] ${d}`));
const api = async (p, body, token) => {
  const res = await fetch(`${BASE}/api${p}`, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, ...(await res.json().catch(() => ({}))) };
};
const boxes = {};
async function shot(page, name, tap) {
  await sleep(500);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  const vp = page.viewportSize();
  const entry = { w: vp.width, h: vp.height };
  if (tap) {
    const b = await tap.boundingBox();
    if (b) entry.tap = { x: (b.x + b.width / 2) / vp.width, y: (b.y + b.height / 2) / vp.height };
  }
  boxes[name] = entry;
  console.log(`📸 ${name}${entry.tap ? ' (toque)' : ''}`);
}
const dismiss = async (p) => {
  for (const name of ['Novidades do Resenha']) await p.getByRole('dialog', { name }).getByRole('button', { name: 'Entendi' }).click({ timeout: 2000 }).catch(() => {});
};

async function signup(p, prefix, user, display) {
  await p.goto(`${BASE}/app?cadastro=1`);
  const u = p.getByLabel('Nome de usuário');
  await u.waitFor();
  await shot(p, `${prefix}-cadastro-0`, u);
  for (let i = 1; i <= user.length; i++) {
    await u.fill(user.slice(0, i));
    await shot(p, `${prefix}-cadastro-u${i}`);
  }
  const dn = p.getByLabel(/Nome de exibição|Como quer ser chamado/);
  if (await dn.count()) await dn.first().fill(display);
  const pw = p.getByLabel('Senha', { exact: true });
  for (const n of [4, 8, 12]) {
    await pw.fill('Cor-Forte-Xis-42'.slice(0, n));
    await shot(p, `${prefix}-cadastro-p${n}`);
  }
  await pw.fill('Cor-Forte-Xis-42');
  const cb = p.getByRole('checkbox');
  await cb.check();
  const btn = p.getByRole('button', { name: /Criar conta/ });
  await shot(p, `${prefix}-cadastro-pronto`, btn);
  await btn.click();
}

async function rulesAndCall(p, prefix, callName = 'Call 1') {
  const read = p.getByRole('dialog').getByRole('button', { name: 'Ler as regras' });
  await shot(p, `${prefix}-boasvindas`, read);
  await read.click();
  const ok = p.getByRole('button', { name: 'Aceito' }).last();
  await ok.waitFor();
  await shot(p, `${prefix}-regras`, ok);
  await ok.click();
  await sleep(800);
  await shot(p, `${prefix}-servidor`);
  const call = p.getByRole('button', { name: new RegExp(callName) }).first();
  if (!(await call.isVisible().catch(() => false))) console.log(`  (${prefix}: ${callName} não visível)`);
  await shot(p, `${prefix}-canais`, call);
  await call.click();
  await sleep(2500);
  await shot(p, `${prefix}-call`);
}

let browser;
try {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) break;
    } catch {}
    await sleep(500);
  }
  const eq = await api('/auth/register', { username: 'equipe', password: 'Cor-Forte-Xis-42', displayName: 'Equipe', acceptTerms: true });
  const ofc = await api('/admin/official', {}, eq.token);
  if (ofc.status >= 400) throw new Error(`servidor oficial: ${JSON.stringify(ofc)}`);

  browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  // ---------- celular (Android) ----------
  const phoneCtx = await browser.newContext({ ...devices['Pixel 7'], colorScheme: 'dark', deviceScaleFactor: 2.5, permissions: ['microphone', 'camera'] });
  const ph = await phoneCtx.newPage();
  ph.on('pageerror', (e) => console.error('[celular]', e.message));
  await ph.goto(`${BASE}/`);
  await sleep(1200);
  await shot(ph, 'cel-site', ph.getByRole('link', { name: /Baixar para Android|Baixar app/ }).first());
  await ph.goto(`${BASE}/android`);
  await sleep(1200);
  await shot(ph, 'cel-android', ph.getByRole('link', { name: /Baixar/ }).first());
  await signup(ph, 'cel', 'tel', 'Tel');
  await sleep(2500);
  await shot(ph, 'cel-entrou');
  await dismiss(ph);
  await rulesAndCall(ph, 'cel');

  // ---------- Caio (outro PC) já está na Call 2 transmitindo um jogo (cena desenhada aqui, original) ----------
  const caio = await api('/auth/register', { username: 'caio', password: 'Cor-Forte-Xis-42', displayName: 'Caio', acceptTerms: true });
  const cCtx = await browser.newContext({ colorScheme: 'dark', viewport: { width: 1280, height: 800 }, permissions: ['microphone'] });
  await cCtx.addInitScript(() => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const c = document.createElement('canvas');
      c.width = 1920;
      c.height = 1080;
      const g = c.getContext('2d');
      const t0 = performance.now();
      const draw = () => {
        const t = (performance.now() - t0) / 1000;
        const sky = g.createLinearGradient(0, 0, 0, 1080);
        sky.addColorStop(0, '#1b1446');
        sky.addColorStop(0.6, '#e8566c');
        sky.addColorStop(1, '#f6b26b');
        g.fillStyle = sky;
        g.fillRect(0, 0, 1920, 1080);
        g.fillStyle = '#ffd27a';
        g.beginPath();
        g.arc(1400, 560, 150, 0, 7);
        g.fill();
        for (const [k, col, hgt] of [[0.2, '#3a2166', 380], [0.5, '#24164a', 300], [1, '#120c2b', 210]]) {
          g.fillStyle = col;
          g.beginPath();
          g.moveTo(0, 1080);
          for (let x = 0; x <= 1920; x += 40) g.lineTo(x, 1080 - hgt - 60 * Math.sin((x + t * 300 * k) / 170));
          g.lineTo(1920, 1080);
          g.fill();
        }
        g.fillStyle = '#3ddc97';
        const y = 760 - Math.abs(Math.sin(t * 3)) * 160;
        g.fillRect(520, y, 90, 90);
        g.fillStyle = 'rgba(0,0,0,.45)';
        g.fillRect(40, 40, 430, 110);
        g.fillStyle = '#fff';
        g.font = 'bold 54px sans-serif';
        g.fillText(`PONTOS ${String(1200 + Math.floor(t * 37)).padStart(5, '0')}`, 70, 115);
        requestAnimationFrame(draw);
      };
      draw();
      return c.captureStream(60);
    };
  });
  await cCtx.addInitScript((tk) => localStorage.setItem('resenha.token', tk), caio.token);
  const cp = await cCtx.newPage();
  await cp.goto(`${BASE}/app`);
  await sleep(2000);
  await dismiss(cp);
  await cp.getByRole('dialog').getByRole('button', { name: 'Ler as regras' }).click();
  await cp.getByRole('button', { name: 'Aceito' }).last().click();
  await cp.getByRole('button', { name: /Call 2/ }).first().click();
  await cp.getByText('Voz conectada').waitFor({ timeout: 15000 });
  await useCallTool(cp, 'Transmitir tela');
  await cp.getByRole('button', { name: 'Escolher tela e transmitir' }).click();
  await cp.getByText('Sua tela').waitFor({ timeout: 10000 }).catch(() => console.log('  (caio: transmissão não começou)'));
  await sleep(1500);

  // ---------- iPhone (Safari): instalar pela Tela de Início, assistir a tela do Caio (Call 2), microfone pausa ----------
  const ana = await api('/auth/register', { username: 'ana', password: 'Cor-Forte-Xis-42', displayName: 'Ana', acceptTerms: true });
  const ipCtx = await browser.newContext({ ...devices['iPhone 13'], colorScheme: 'dark', deviceScaleFactor: 2.5, permissions: ['microphone'] });
  await ipCtx.addInitScript(() => {
    let vis = 'visible';
    Object.defineProperty(document, 'visibilityState', { get: () => vis, configurable: true });
    Object.defineProperty(document, 'hidden', { get: () => vis === 'hidden', configurable: true });
    window.__setVisible = (v) => {
      vis = v ? 'visible' : 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
    };
  });
  const ip = await ipCtx.newPage();
  ip.on('pageerror', (e) => console.error('[iphone]', e.message));
  await ip.goto(`${BASE}/`);
  await sleep(1200);
  const inst = ip.getByRole('button', { name: /Adicionar à Tela de Início|Instalar/ }).first();
  await shot(ip, 'ip-site', inst);
  await inst.click().catch(() => console.log('  (iphone: sem botão Instalar)'));
  await sleep(800);
  await shot(ip, 'ip-instalar');
  await ip.evaluate((t) => localStorage.setItem('resenha.token', t), ana.token);
  await ip.goto(`${BASE}/app`);
  await sleep(2000);
  await dismiss(ip);
  await rulesAndCall(ip, 'ip', 'Call 2');
  const watch = ip.getByRole('button', { name: 'Assistir transmissão' }).first();
  await watch.waitFor({ timeout: 10000 }).catch(() => {});
  await shot(ip, 'ip-call-tela', watch);
  await watch.click().catch(() => console.log('  (iphone: sem Assistir transmissão)'));
  await sleep(4000);
  await shot(ip, 'ip-assistindo');
  // sai do Safari e volta: o aviso real do microfone
  await ip.evaluate(() => window.__setVisible(false));
  await sleep(2200);
  await ip.evaluate(() => window.__setVisible(true));
  await ip.getByText('No iPhone, o microfone pausa').first().waitFor({ timeout: 8000 }).catch(() => console.log('  (iphone: aviso não apareceu)'));
  await shot(ip, 'ip-aviso');
  // ---------- PC ----------
  const pcCtx = await browser.newContext({ colorScheme: 'dark', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5, permissions: ['microphone', 'camera'] });
  const pc = await pcCtx.newPage();
  pc.on('pageerror', (e) => console.error('[pc]', e.message));
  await pc.goto(`${BASE}/`);
  await sleep(1200);
  await shot(pc, 'pc-site', pc.getByRole('link', { name: /Baixar para Windows/ }).first());
  await signup(pc, 'pc', 'bia', 'Bia');
  await sleep(2500);
  await shot(pc, 'pc-entrou');
  await dismiss(pc);
  await rulesAndCall(pc, 'pc');
  await sleep(3000);
  await shot(ph, 'cel-call-2');
  await shot(pc, 'pc-call-2');

} finally {
  writeFileSync(`${OUT}/toques.json`, JSON.stringify(boxes, null, 2));
  await browser?.close();
  server.kill();
}
