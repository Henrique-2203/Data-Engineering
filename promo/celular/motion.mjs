// Renderiza a animação (promo/celular/motion.html) em promo/celular/gravacoes/motion.mp4 (1080×1920, 30 FPS),
// com efeitos sonoros sintetizados aqui (toque, "plim" do download, entrar na call, whoosh). Sem direitos autorais.
// Antes: npm run build && node promo/celular/capturar.mjs (telas reais).
// Uso: node promo/celular/motion.mjs [--previa 1,5,9]
import { createServer } from 'node:http';
import { readFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright');
const FPS = 30;
const OUT = path.resolve('promo/out/celular/motion');
const FINAL = path.resolve('promo/celular/gravacoes/motion.mp4');
const arg = (k) => (process.argv.indexOf(k) > 0 ? process.argv[process.argv.indexOf(k) + 1] : null);
const previa = arg('--previa')?.split(',').map(Number);
await mkdir(OUT, { recursive: true });
await mkdir(path.dirname(FINAL), { recursive: true });

const root = path.resolve('.');
const types = { '.html': 'text/html', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };
const server = createServer(async (req, res) => {
  try {
    const file = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!file.startsWith(root)) throw new Error('fora');
    res.setHeader('Content-Type', types[path.extname(file)] ?? 'application/octet-stream');
    res.end(await readFile(file));
  } catch {
    res.statusCode = 404;
    res.end();
  }
}).listen(0);
const run = (args, what) => {
  const r = spawnSync('ffmpeg', ['-y', '-nostdin', '-loglevel', 'error', ...args], { stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`ffmpeg falhou (${what})`);
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.error('[pageerror]', e.message));
page.on('console', (m) => m.type() === 'error' && console.error('[console]', m.text()));
await page.goto(`http://localhost:${server.address().port}/promo/celular/motion.html`);
await page.waitForFunction(() => window.ready, null, { timeout: 30000 });
const { duration, sfx } = await page.evaluate(() => ({ duration: window.DURATION, sfx: window.SFX }));
const frames = path.join(OUT, 'frames');
if (previa) {
  for (const t of previa) {
    await page.evaluate((t) => window.seek(t), t);
    await page.screenshot({ path: path.join(OUT, `previa-${t}.png`) });
    console.log(`📸 ${path.relative('.', OUT)}/previa-${t}.png`);
  }
} else {
  await rm(frames, { recursive: true, force: true });
  await mkdir(frames, { recursive: true });
  const n = Math.round(duration * FPS);
  for (let f = 0; f < n; f++) {
    await page.evaluate((t) => window.seek(t), f / FPS);
    await page.screenshot({ path: path.join(frames, `${String(f).padStart(5, '0')}.jpg`), type: 'jpeg', quality: 92 });
    if (f % 150 === 0) console.log(`  quadro ${f}/${n}`);
  }
}
await browser.close();
server.close();
if (previa) process.exit(0);

// ---------- efeitos sonoros ----------
const RATE = 48000;
const buf = new Float32Array(Math.ceil(duration * RATE));
let seed = 11;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
const add = (at, len, fn) => {
  const s0 = Math.floor(at * RATE);
  for (let i = 0; i < len * RATE && s0 + i < buf.length; i++) if (s0 + i >= 0) buf[s0 + i] += fn(i / RATE);
};
const env = (t, a, d) => (t < a ? t / a : Math.exp(-(t - a) / d));
const tone = (at, f, len, vol) => add(at, len, (t) => Math.sin(2 * Math.PI * f * t) * env(t, 0.004, len / 4) * vol);
const kinds = {
  tap: (at) => add(at, 0.06, (t) => (rnd() * 0.5 + Math.sin(2 * Math.PI * 1800 * t)) * env(t, 0.001, 0.012) * 0.22),
  ding: (at) => { tone(at, 1318.5, 0.9, 0.13); tone(at + 0.09, 1760, 0.9, 0.1); },
  join: (at) => { tone(at, 659.3, 0.5, 0.16); tone(at + 0.12, 987.8, 0.7, 0.16); },
  whoosh: (at) => {
    let lp = 0, lp2 = 0;
    const len = 0.45;
    add(at - 0.1, len, (t) => {
      const k = t / len;
      const cut = 0.01 + 0.12 * Math.sin(Math.PI * k);
      lp += cut * (rnd() - lp);
      lp2 += cut * (lp - lp2);
      return lp2 * Math.pow(Math.sin(Math.PI * k), 2) * 0.55;
    });
  },
};
for (const e of sfx) kinds[e.type]?.(e.t);
const pcm = Buffer.alloc(buf.length * 2);
for (let i = 0; i < buf.length; i++) pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, buf[i])) * 32767), i * 2);
const raw = path.join(OUT, 'sfx.raw');
await writeFile(raw, pcm);
run(['-framerate', String(FPS), '-i', path.join(frames, '%05d.jpg'), '-f', 's16le', '-ar', String(RATE), '-ac', '1', '-i', raw, '-c:v', 'libx264', '-preset', 'medium', '-crf', '16', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-ac', '2', '-shortest', FINAL], 'motion.mp4');
console.log(`✅ ${path.relative('.', FINAL)} (${duration.toFixed(1)} s)`);
