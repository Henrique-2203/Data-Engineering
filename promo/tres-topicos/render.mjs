// Renderiza o vídeo "3 coisas" (1080x1920, 30 FPS): narração + gravação + trilha, e uma versão sem a
// música (narração + gravação, para colocar um áudio do Instagram). Também gera a capa.
// Uso: node promo/tres-topicos/capture.mjs && node promo/tres-topicos/render.mjs [--preview 0.5,3,9]
import { createServer } from 'node:http';
import { readFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { DURATION } from './timeline.mjs';
import { makeReelsAudio, makeVoiceOnly } from './music.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const FPS = 30;
const root = path.resolve('.');
const OUT = path.resolve('promo/out/tres-topicos');
await mkdir(OUT, { recursive: true });
const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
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
const arg = (n) => {
  const i = process.argv.indexOf(n);
  return i > 0 ? process.argv[i + 1] : null;
};
const preview = arg('--preview')?.split(',').map(Number);
const audioOnly = process.argv.includes('--audio-only');
const run = (args) => {
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: 'inherit' });
  if (r.status !== 0) throw new Error('ffmpeg falhou');
};
const frames = path.join(OUT, 'frames');
if (!audioOnly) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.error('[pageerror]', e.message));
  page.on('console', (m) => m.type() === 'error' && console.error('[console]', m.text()));
  await page.goto(`http://localhost:${server.address().port}/promo/tres-topicos/reels.html`);
  await page.waitForFunction(() => window.ready);
  await page.evaluate(() => window.ready);
  if (preview) {
    for (const t of preview) {
      await page.evaluate((t) => window.seek(t), t);
      await page.screenshot({ path: path.join(OUT, `preview-${String(t).replace('.', '_')}.png`) });
    }
    console.log('prévias em promo/out/tres-topicos');
  } else {
    await rm(frames, { recursive: true, force: true });
    await mkdir(frames, { recursive: true });
    const total = DURATION * FPS;
    for (let i = 0; i < total; i++) {
      await page.evaluate((t) => window.seek(t), i / FPS);
      await page.screenshot({ path: path.join(frames, `${String(i).padStart(5, '0')}.jpg`), type: 'jpeg', quality: 93 });
      if (i % 150 === 0) console.log(`quadro ${i}/${total}`);
    }
    // capa (o Instagram mostra no perfil)
    await page.evaluate(() => window.seek(window.COVER));
    await page.screenshot({ path: path.join(OUT, 'capa.png') });
  }
  await browser.close();
}
server.close();
if (!preview) {
  await writeFile(path.join(OUT, 'trilha.wav'), makeReelsAudio());
  await writeFile(path.join(OUT, 'sem-musica.wav'), makeVoiceOnly());
  const input = ['-framerate', String(FPS), '-i', path.join(frames, '%05d.jpg')];
  const video = ['-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', String(FPS), '-movflags', '+faststart'];
  run([...input, '-i', path.join(OUT, 'trilha.wav'), '-af', 'loudnorm=I=-14:TP=-2:LRA=11,alimiter=limit=0.71:level=false:attack=1:release=60,aresample=48000', '-ar', '48000', ...video, '-c:a', 'aac', '-b:a', '192k', '-shortest', path.join(OUT, 'resenha-tres-topicos.mp4')]);
  // sem a música, mas COM a narração e a gravação: coloque um áudio do Instagram em volume baixo
  run([...input, '-i', path.join(OUT, 'sem-musica.wav'), '-af', 'loudnorm=I=-16:TP=-2:LRA=11,alimiter=limit=0.71:level=false:attack=1:release=60,aresample=48000', '-ar', '48000', ...video, '-c:a', 'aac', '-b:a', '192k', '-shortest', path.join(OUT, 'resenha-tres-topicos-sem-musica.mp4')]);
  run(['-i', path.join(OUT, 'capa.png'), '-q:v', '3', path.join(OUT, 'resenha-tres-topicos-capa.jpg')]);
  console.log('pronto: promo/out/tres-topicos/resenha-tres-topicos.mp4 (+ sem música e capa)');
}
