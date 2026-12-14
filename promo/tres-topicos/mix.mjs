// Mixagem final do vídeo "3 coisas" com a música e os efeitos de promo/audio (ElevenLabs):
// voz (narração) + música de fundo que abaixa quando a voz fala + efeitos nos cortes.
// Uso: node promo/tres-topicos/mix.mjs   (usa os quadros já renderizados em promo/out/tres-topicos/frames)
import { spawnSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CUTS, DURATION, END } from './timeline.mjs';
import { makeVoiceOnly } from './music.mjs';

const OUT = path.resolve('promo/out/tres-topicos');
const A = path.resolve('promo/audio');
const run = (args) => {
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: 'inherit' });
  if (r.status !== 0) throw new Error('ffmpeg falhou');
};
await writeFile(path.join(OUT, 'sem-musica.wav'), makeVoiceOnly());

const IMPACTS = [4.24, 17.68, 34.96, END];
/** [arquivo, tempo (s), volume] */
const sfx = [
  ...IMPACTS.map((t) => ['sfx-impacto', t, 0.9]),
  ...CUTS.filter((t) => !IMPACTS.includes(t)).map((t) => ['sfx-whoosh', t - 0.12, 0.5]),
  ['sfx-notificacao', 2.5, 0.5],
  ['sfx-clique', 20.4, 0.7],
  ['sfx-alerta', 40.5, 0.6],
  ['sfx-sucesso', 52.0, 0.6],
];
const inputs = ['-i', path.join(OUT, 'sem-musica.wav'), '-i', path.join(A, 'musica-fundo-120bpm.mp3')];
const used = [...new Set(sfx.map((s) => s[0]))];
used.forEach((n) => inputs.push('-i', path.join(A, `${n}.mp3`)));
const f = [];
f.push('[0:a]aformat=sample_rates=48000:channel_layouts=stereo,asplit=2[v1][v2]');
f.push(`[1:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=0.55,afade=t=in:d=0.5,afade=t=out:st=${54.0 - 2}:d=2,apad=whole_dur=${DURATION}[m0]`);
// a música abaixa sozinha quando a voz fala
f.push('[m0][v1]sidechaincompress=threshold=0.02:ratio=6:attack=15:release=350[m]');
used.forEach((n, i) => f.push(`[${i + 2}:a]aformat=sample_rates=48000:channel_layouts=stereo,asplit=${sfx.filter((s) => s[0] === n).length}${sfx.filter((s) => s[0] === n).map((_, k) => `[${n.replace('-', '')}${k}]`).join('')}`));
const labels = [];
const count = {};
sfx.forEach(([n, t, g]) => {
  const k = (count[n] = (count[n] ?? -1) + 1);
  const lab = `x${labels.length}`;
  f.push(`[${n.replace('-', '')}${k}]volume=${g},adelay=${Math.round(t * 1000)}|${Math.round(t * 1000)}[${lab}]`);
  labels.push(lab);
});
f.push(`[v2][m]${labels.map((l) => `[${l}]`).join('')}amix=inputs=${2 + labels.length}:normalize=0:duration=longest,atrim=0:${DURATION}[mix]`);
run([...inputs, '-filter_complex', f.join(';'), '-map', '[mix]', '-ar', '48000', path.join(OUT, 'trilha-final.wav')]);

const frames = path.join(OUT, 'frames', '%05d.jpg');
const video = ['-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', '30', '-movflags', '+faststart'];
run(['-framerate', '30', '-i', frames, '-i', path.join(OUT, 'trilha-final.wav'), '-af', 'loudnorm=I=-14:TP=-2:LRA=11,alimiter=limit=0.71:level=false:attack=1:release=60,aresample=48000', '-ar', '48000', ...video, '-c:a', 'aac', '-b:a', '192k', '-shortest', path.join(OUT, 'resenha-tres-topicos-v2.mp4')]);
console.log('pronto: promo/out/tres-topicos/resenha-tres-topicos-v2.mp4');
