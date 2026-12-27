// "TEM PRA CELULAR?": monta o vídeo vertical (1080×1920, 30 FPS) a partir de GRAVAÇÕES DE TELA DE VERDADE.
// Nada é desenhado à mão: o programa só corta, acelera, dá um zoom leve em cada corte, coloca lado a lado,
// queima a legenda (palavras-chave em verde) e mistura a sua voz com o som real do app.
//
// Uso (da raiz do repositório):
//   node promo/celular/render.mjs                 vídeo final
//   node promo/celular/render.mjs --previa 2,9,20 só tira fotos desses segundos (rápido, para conferir)
// Configuração: promo/celular/video.json · Falas: promo/celular/roteiro.txt · Guia: promo/celular/LEIA.txt
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const DIR = path.resolve('promo/celular');
const OUT = path.resolve('promo/out/celular');
const TMP = path.join(OUT, 'tmp');
mkdirSync(TMP, { recursive: true });
const cfg = JSON.parse(readFileSync(path.join(DIR, process.env.VIDEO_JSON ?? 'video.json'), 'utf8'));
const W = 1080, H = 1920, FPS = 30;
const at = (p) => path.resolve(DIR, p);
const run = (args, label) => {
  const r = spawnSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...args], { stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`ffmpeg falhou (${label})`);
};
const probe = (file) => {
  const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height:format=duration', '-of', 'json', file], { encoding: 'utf8' });
  const j = JSON.parse(r.stdout || '{}');
  const v = (j.streams ?? []).find((s) => s.codec_type === 'video');
  return { w: v?.width ?? 0, h: v?.height ?? 0, audio: (j.streams ?? []).some((s) => s.codec_type === 'audio'), dur: Number(j.format?.duration ?? 0) };
};
const need = (file) => {
  if (!existsSync(file)) throw new Error(`Falta a gravação: ${path.relative(process.cwd(), file)} (veja promo/celular/LEIA.txt)`);
  return file;
};

// ---------- 1) cada corte vira um pedaço 1080×1920 com som ----------
const ENC = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-pix_fmt', 'yuv420p', '-r', String(FPS), '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2'];

/** filtro de vídeo: encaixa a gravação no tamanho pedido (celular enche a tela; tela de PC fica inteira sobre um fundo desfocado) */
function fitFilter(src, w, h, c, label) {
  const p = probe(src);
  const portrait = p.w / p.h < 0.8;
  const foco = c.foco ? `crop=${c.foco[2]}:${c.foco[3]}:${c.foco[0]}:${c.foco[1]},` : '';
  const speed = `setpts=(PTS-STARTPTS)/${c.vel ?? 1},fps=${FPS}`;
  if (portrait || c.foco) return `[${label}]${speed},${foco}scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1`;
  // tela deitada (PC): inteira na largura, com o mesmo vídeo desfocado atrás
  return `[${label}]${speed},split[a${label}][b${label}];[a${label}]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},boxblur=28:2,eq=brightness=-0.12[bg${label}];[b${label}]scale=${w}:-2[fg${label}];[bg${label}][fg${label}]overlay=(W-w)/2:(H-h)/2,setsar=1`;
}

/** zoom leve (1,00 → 1,05) durante o corte: dá ritmo sem parecer efeito */
const zoom = (frames) => `zoompan=z='1+0.05*on/${Math.max(1, frames)}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${W}x${H}:fps=${FPS}`;

function renderCut(c, i) {
  const out = path.join(TMP, `corte-${String(i).padStart(2, '0')}.mp4`);
  const vel = c.vel ?? 1;
  const dur = (c.ate - c.de) / vel;
  const frames = Math.round(dur * FPS);
  const src = need(at(c.arq));
  const inputs = ['-ss', String(c.de), '-to', String(c.ate), '-i', src];
  let vf;
  if (c.lado) {
    // lado a lado (um em cima do outro, porque o vídeo é em pé): os dois ao mesmo tempo, com rótulo
    const s2 = need(at(c.lado.arq));
    inputs.push('-ss', String(c.lado.de), '-to', String(c.lado.ate), '-i', s2);
    const half = H / 2 - 4;
    vf = `${fitFilter(src, W, half, c, '0:v')}[top];${fitFilter(s2, W, half, { ...c.lado, vel }, '1:v')}[bot];color=c=0x3ddc97:s=${W}x8:r=${FPS}:d=${dur}[sep];[top][sep][bot]vstack=inputs=3,${zoom(frames)}[v]`;
  } else vf = `${fitFilter(src, W, H, c, '0:v')}${c.cor ? `,${c.cor}` : ''},${zoom(frames)}[v]`; // "cor": ajuste leve de imagem (ex.: rosto)
  // som real do app/call só nos trechos em velocidade normal (acelerado vira barulho)
  const hasAudio = probe(src).audio && vel === 1 && (c.som ?? 0.6) > 0;
  const af = hasAudio ? `[0:a]asetpts=PTS-STARTPTS,volume=${c.som ?? 0.6},aresample=48000[a]` : `anullsrc=r=48000:cl=stereo,atrim=0:${dur}[a]`;
  run([...inputs, '-filter_complex', `${vf};${af}`, '-map', '[v]', '-map', '[a]', '-t', String(dur), ...ENC, out], `corte ${i + 1}`);
  return { file: out, dur };
}

/** quanto tempo a(s) fala(s) do trecho ocupam (para o cartão do gancho durar o tempo da sua voz) */
const speechLen = (s) => (!align || !s.fala ? 0 : [].concat(s.fala).reduce((acc, n) => acc + (align[n - 1] ? align[n - 1].end - align[n - 1].start + 0.25 : 0), 0));

function renderTextCard(s, i) {
  const out = path.join(TMP, `corte-${String(i).padStart(2, '0')}.mp4`);
  const dur = Math.max(s.dur ?? 3, speechLen(s) + (s.atraso ?? 0.15) + 0.2);
  const bg = s.fundo && existsSync(at(s.fundo.arq))
    ? ['-ss', String(s.fundo.t ?? 0), '-i', at(s.fundo.arq), '-filter_complex', `[0:v]trim=end_frame=1,scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=30:3,eq=brightness=-0.35,loop=loop=-1:size=1:start=0,fps=${FPS},trim=duration=${dur},setsar=1[v];anullsrc=r=48000:cl=stereo,atrim=0:${dur}[a]`]
    : ['-f', 'lavfi', '-i', `color=c=0x0b0d11:s=${W}x${H}:r=${FPS}:d=${dur}`, '-filter_complex', `[0:v]setsar=1[v];anullsrc=r=48000:cl=stereo,atrim=0:${dur}[a]`];
  run([...bg, '-map', '[v]', '-map', '[a]', '-t', String(dur), ...ENC, out], `cartão ${s.id}`);
  return { file: out, dur };
}

// ---------- 2) voz: alinha cada fala do roteiro com a gravação da narração ----------
const ROTEIRO_NARRACAO = path.join(DIR, cfg.roteiroNarracao ?? 'roteiro-narracao.txt'); // só as falas do narrador (ElevenLabs)
const alignFile = path.join(OUT, 'alinhamento.json');
let align = null;
if (cfg.narracao && existsSync(at(cfg.narracao))) {
  if (!existsSync(alignFile)) {
    const model = process.env.ASR_MODEL;
    if (!model) throw new Error('Para alinhar a narração: ASR_MODEL=<pasta do modelo Parakeet> (veja promo/align-voice.py) ou ponha promo/out/celular/alinhamento.json');
    const r = spawnSync('python3', [path.resolve('promo/align-voice.py'), model, at(cfg.narracao), ROTEIRO_NARRACAO, alignFile], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error('alinhamento falhou');
  }
  align = JSON.parse(readFileSync(alignFile, 'utf8'));
} else console.warn('⚠️  Sem narração (promo/celular/gravacoes/narracao.*): o vídeo sai só com o som do app e a legenda manual (campo "legenda").');

// ---------- 3) linha do tempo (cada fala entra no começo do seu trecho) ----------
const pieces = [];
const segments = [];
let t = 0;
for (const s of cfg.segmentos) {
  const start = t;
  const cuts = [];
  if (s.tipo === 'texto') {
    const p = renderTextCard(s, pieces.length);
    pieces.push(p);
    t += p.dur;
  } else
    for (const c of s.cortes) {
      const p = renderCut(c, pieces.length);
      pieces.push(p);
      cuts.push({ ...c, start: t, end: t + p.dur });
      t += p.dur;
    }
  segments.push({ ...s, start, end: t, cuts });
}
const TOTAL = t;
const list = path.join(TMP, 'lista.txt');
writeFileSync(list, pieces.map((p) => `file '${p.file}'`).join('\n'));
const base = path.join(TMP, 'base.mp4');
run(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', base], 'juntar cortes');

/** [{seg, line, at (no vídeo), words:[[w, ini, fim]] (no vídeo)}] */
const placed = [];
for (const s of segments) {
  if (!s.fala || !align) continue;
  let cursor = s.start + (s.atraso ?? 0.15);
  for (const n of [].concat(s.fala)) {
    const a = align[n - 1];
    if (!a) continue;
    const shift = cursor - a.start;
    placed.push({ seg: s.id, n, from: a.start, to: a.end, at: cursor, words: a.words.map(([w, b, e]) => [w, b + shift, e + shift]) });
    cursor += a.end - a.start + 0.25;
  }
  if (cursor > s.end + 0.05) console.warn(`⚠️  A fala de "${s.id}" (${(cursor - s.start).toFixed(1)} s) passa do trecho (${(s.end - s.start).toFixed(1)} s): aumente os cortes ou encurte a fala.`);
}

// falas com a SUA voz (vídeo de rosto): o som já vem do próprio vídeo; aqui só alinhamos para a legenda
for (const s of segments)
  for (const [k, c] of s.cuts.entries()) {
    if (!c.diz) continue;
    const id = `${s.id}-${k}`;
    const file = path.join(OUT, `alinhamento-${id}.json`);
    if (!existsSync(file)) {
      const model = process.env.ASR_MODEL;
      if (!model) throw new Error(`Para a legenda da sua fala em "${s.id}": ASR_MODEL=<pasta do modelo Parakeet> (veja promo/align-voice.py)`);
      const wav = path.join(TMP, `voz-${id}.wav`);
      const txt = path.join(TMP, `diz-${id}.txt`);
      run(['-ss', String(c.de), '-to', String(c.ate), '-i', at(c.arq), '-vn', '-ac', '1', '-ar', '16000', wav], `voz ${id}`);
      writeFileSync(txt, `${c.diz}\n`);
      const r = spawnSync('python3', [path.resolve('promo/align-voice.py'), model, wav, txt, file], { stdio: 'inherit' });
      if (r.status !== 0) throw new Error(`alinhamento da sua fala (${id}) falhou`);
    }
    const a = JSON.parse(readFileSync(file, 'utf8'))[0];
    if (a) placed.push({ seg: s.id, own: true, at: c.start + a.start, words: a.words.map(([w, b, e]) => [w, c.start + b, c.start + e]) });
  }

// ---------- 4) legenda queimada (ASS) ----------
const ass = (sec) => {
  const cs = Math.max(0, Math.round(sec * 100));
  const h = Math.floor(cs / 360000), m = Math.floor((cs % 360000) / 6000), s = Math.floor((cs % 6000) / 100), c = cs % 100;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
};
const GREEN = '&H0097DC3D&';
const norm = (w) => w.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, '');
const keys = (cfg.verde ?? []).map((k) => norm(k).split(' '));
/** palavras que fazem parte de uma palavra-chave (também as de duas palavras, ex.: "full hd") */
function greenMask(words) {
  const n = words.map((w) => norm(w[0]));
  const mask = n.map(() => false);
  for (let i = 0; i < n.length; i++)
    for (const k of keys) if (k.every((p, j) => n[i + j] === p)) k.forEach((_, j) => (mask[i + j] = true));
  return mask;
}
const events = [];
// títulos de cada trecho (no alto, longe dos botões do Instagram)
for (const s of segments) if (s.titulo) events.push(`Dialogue: 2,${ass(s.start)},${ass(s.end)},Titulo,,0,0,0,,${s.titulo}`);
// título grande por cima do vídeo (ex.: "TEM PRA CELULAR?" sobre o seu rosto), no alto para não tapar o rosto
for (const s of segments) if (s.textoGrande) events.push(`Dialogue: 3,${ass(s.start)},${ass(s.start + (s.textoGrandeAte ?? 2.5))},Gancho,,0,0,0,,{\\an8\\pos(${W / 2},260)\\fad(0,200)}${s.textoGrande}`);
// cartão do gancho
for (const s of segments) if (s.tipo === 'texto') events.push(`Dialogue: 3,${ass(s.start)},${ass(s.end)},Gancho,,0,0,0,,{\\fad(0,120)}${s.texto}`);
// avisos pequenos (ex.: "o celular pede para permitir")
for (const s of segments) for (const c of s.cuts) if (c.aviso) events.push(`Dialogue: 2,${ass(c.start)},${ass(c.end)},Aviso,,0,0,0,,{\\q0}${c.aviso}`);
// rótulos do lado a lado
for (const s of segments)
  for (const c of s.cuts)
    if (c.lado && c.rotulos) {
      events.push(`Dialogue: 2,${ass(c.start)},${ass(c.end)},Rotulo,,0,0,0,,{\\pos(${W / 2},300)}${c.rotulos[0]}`);
      events.push(`Dialogue: 2,${ass(c.start)},${ass(c.end)},Rotulo,,0,0,0,,{\\pos(${W / 2},${H / 2 + 60})}${c.rotulos[1]}`);
    }
// fala palavra a palavra, em blocos de até 3 palavras (o gancho já tem o texto grande: a legenda fica embaixo dele)
for (const p of placed) {
  const mask = greenMask(p.words);
  for (let i = 0; i < p.words.length; ) {
    let j = i, chars = 0;
    while (j < p.words.length && j - i < 3 && chars + p.words[j][0].length <= 20) chars += p.words[j++][0].length + 1;
    if (j === i) j = i + 1;
    const from = p.words[i][1];
    const to = j < p.words.length ? p.words[j][1] : p.words[j - 1][2] + 0.25;
    const txt = p.words.slice(i, j).map(([w], k) => (mask[i + k] ? `{\\c${GREEN}}${w.toUpperCase()}{\\c&H00FFFFFF&}` : w.toUpperCase())).join(' ');
    events.push(`Dialogue: 1,${ass(from)},${ass(Math.max(to, from + 0.2))},Fala,,0,0,0,,{\\fscx92\\fscy92\\t(0,90,\\fscx100\\fscy100)}${txt}`);
    i = j;
  }
}
// legenda manual (sem narração): "legenda": [{ "texto": "...", "de": 0, "ate": 2 }] em segundos do trecho
for (const s of segments) for (const l of s.legenda ?? []) events.push(`Dialogue: 1,${ass(s.start + l.de)},${ass(s.start + l.ate)},Fala,,0,0,0,,${l.texto}`);

const assFile = path.join(TMP, 'legenda.ass');
writeFileSync(
  assFile,
  `[Script Info]
ScriptType: v4.00+
PlayResX: ${W}
PlayResY: ${H}
WrapStyle: 2

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Fala,Inter ExtraBold,112,&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,7,3,2,70,70,560,1
Style: Gancho,Inter ExtraBold,235,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,-2,0,1,9,0,5,60,60,0,1
Style: Titulo,Inter ExtraBold,54,&H00110D0B,&H00110D0B,&H0097DC3D,&H0097DC3D,0,0,0,0,100,100,3,0,3,18,0,8,60,60,200,1
Style: Aviso,Inter SemiBold,50,&H00FFFFFF,&H00FFFFFF,&H00000000,&H96000000,0,0,0,0,100,100,0,0,3,14,0,2,90,90,330,1
Style: Rotulo,Inter ExtraBold,44,&H0097DC3D,&H0097DC3D,&H00000000,&H64000000,0,0,0,0,100,100,2,0,3,12,0,8,60,60,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${events.join('\n')}
`,
);

// ---------- 5) prévia (fotos) ou vídeo final ----------
const previa = process.argv.indexOf('--previa');
if (previa > 0) {
  for (const sec of String(process.argv[previa + 1] ?? '1').split(',').map(Number)) {
    const png = path.join(OUT, `previa-${sec}.png`);
    run(['-i', base, '-vf', `subtitles=${assFile}`, '-ss', String(sec), '-frames:v', '1', png], `prévia ${sec}s`); // -ss depois do -i: a legenda usa o tempo certo
    console.log(`📸 ${path.relative(process.cwd(), png)}`);
  }
  process.exit(0);
}

// mistura: som real do app (baixa sozinho quando você fala) + a sua voz
const mixIn = ['-i', base];
let filter = '[0:a]aresample=48000[app]';
let outA = '[app]';
const narr = placed.filter((p) => !p.own);
if (narr.length) {
  mixIn.push('-i', at(cfg.narracao));
  // cada fala é recortada sem invadir a vizinha (a narração pode vir colada, sem pausa entre as frases)
  const parts = narr.map((p, k) => {
    const prev = align[p.n - 2], next = align[p.n];
    const head = Math.max(0, p.from - 0.08, prev ? prev.end : 0);
    const tail = Math.min(p.to + 0.15, next ? next.start - 0.01 : Infinity);
    const lead = p.from - head;
    const ms = Math.round(Math.max(0, p.at - lead) * 1000);
    return `[1:a]atrim=${head.toFixed(3)}:${tail.toFixed(3)},asetpts=PTS-STARTPTS,aresample=48000,afade=t=in:d=0.015,afade=t=out:st=${Math.max(0, tail - head - 0.04).toFixed(3)}:d=0.04,adelay=${ms}|${ms}[v${k}]`;
  });
  // 1º passo: só a narração numa faixa (num passo só, o ffmpeg podia travar misturando tudo junto)
  const voz = path.join(TMP, 'voz.wav');
  run(['-i', at(cfg.narracao), '-filter_complex', `${parts.join(';').replaceAll('[1:a]', '[0:a]')};${narr.map((_, k) => `[v${k}]`).join('')}amix=inputs=${narr.length}:normalize=0[voz]`, '-map', '[voz]', '-ar', '48000', '-ac', '2', voz], 'narração');
  mixIn.push('-i', voz);
  filter += `;[2:a]apad=whole_dur=${TOTAL},asplit[voz][sc];[app][sc]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=300[appduck];[appduck][voz]amix=inputs=2:normalize=0:duration=first[mix]`;
  outA = '[mix]';
}
const mixed = path.join(TMP, 'audio.wav');
run([...mixIn, '-filter_complex', filter, '-map', outA, '-t', String(TOTAL), '-ar', '48000', '-ac', '2', mixed], 'mistura');
// volume padrão das redes (-14 LUFS) sem estourar
const m = spawnSync('ffmpeg', ['-hide_banner', '-i', mixed, '-af', 'loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
const j = JSON.parse(m.slice(m.lastIndexOf('{'), m.lastIndexOf('}') + 1));
const ln = `loudnorm=I=-14:TP=-1.5:LRA=11:measured_I=${j.input_i}:measured_TP=${j.input_tp}:measured_LRA=${j.input_lra}:measured_thresh=${j.input_thresh}:offset=${j.target_offset}:linear=true`;
const final = path.join(OUT, `${cfg.saida}.mp4`);
run(['-i', base, '-i', mixed, '-map', '0:v', '-map', '1:a', '-vf', `subtitles=${assFile}`, '-af', ln, '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', '-t', String(TOTAL), final], 'vídeo final');
run(['-ss', '1', '-i', final, '-frames:v', '1', '-q:v', '2', path.join(OUT, `${cfg.saida}-capa.jpg`)], 'capa');
console.log(`\n✅ ${path.relative(process.cwd(), final)} (${TOTAL.toFixed(1)} s)`);
for (const s of segments) console.log(`   ${s.id.padEnd(8)} ${s.start.toFixed(1)}–${s.end.toFixed(1)} s`);
