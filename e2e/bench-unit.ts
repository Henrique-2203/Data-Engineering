// Resumo do gravador do Capture Lab: null x zero, percentis de frame time válidos, cobertura.
// Uso: node --import tsx e2e/bench-unit.ts
import { type BenchSample, fpsSeries, frameIntervals, summarize } from '../client/src/voice/benchSummary';
import { histToSparse, newHist, histAdd } from '../client/src/voice/limits';

let n = 0;
const eq = (a: unknown, b: unknown, m: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`FALHOU: ${m}\n  esperado ${JSON.stringify(b)}\n  veio     ${JSON.stringify(a)}`);
  n++;
};

const base = (o: Partial<BenchSample> & { fps?: number | null; cap?: Partial<BenchSample['capture']> } = {}): BenchSample => ({
  t: 0,
  gapMs: 1000,
  transport: 'turbo',
  source: 'stream',
  capture: { readFps: 60, sourceFps: 60, configuredFps: 60, width: 1920, height: 1080, intervalHist: null, fresh: true, kind: 'window', ...o.cap },
  encode: { fps: o.fps === undefined ? 60 : o.fps, width: 1920, height: 1080, latencyMs: 5, queue: 0, queueMax: 1, droppedEncoderBusy: 0, droppedLayerBusy: 0, codec: 'H.264', requested: 'hardware-preferred', confirmed: null },
  send: { fps: 60, bufferedMaxBytes: 1000, netDrops: 0, mbps: 8, viewers: 1 },
  viewer: { shownFps: 60 },
  process: { totalCpuPct: 50, resenhaCpuPct: 40, resenhaCpuPctOfTotal: 3.3, resenhaMemMb: 800 },
  window: { focused: false, minimized: false, visible: true },
  doc: 'visible',
  priority: null,
  gpuUtilPct: null,
  ...o,
});

// ---- séries de FPS: zero medido conta; ausente fica de fora ----
eq(fpsSeries([60, 60, 0, null, undefined]), { n: 3, avg: 40, min: 0, max: 60, pctAtLeast58: 66.7, pctBelow30: 33.3 }, 'zero medido entra; null/undefined ficam de fora; percentuais sobre as medidas');
eq(fpsSeries([null, undefined]), null, 'sem nenhuma medida = null, nunca 0');
eq(fpsSeries([58, 57.9, 29.9, 30]), { n: 4, avg: 44, min: 29.9, max: 58, pctAtLeast58: 25, pctBelow30: 25 }, 'limites: 58 conta como ≥58; 30 não é < 30');

// ---- percentis de frame time vêm de intervalos individuais, não de médias ----
const h1 = newHist();
for (let i = 0; i < 99; i++) histAdd(h1, 16.6); // 99 quadros a 16 ms (balde 16)
histAdd(h1, 80); // 1 travada de 80 ms
const fi = frameIntervals([base({ cap: { intervalHist: histToSparse(h1) } })]);
eq(fi.frames, 100, 'conta os intervalos individuais');
eq(fi.p50Ms, 17, 'p50 = limite superior do balde de 16 ms');
eq(fi.p99Ms, 17, 'com 1 travada em 100, o p99 ainda é o intervalo normal');
eq(fi.maxMs, 81, 'o maior intervalo (a travada) aparece no máximo');
const h2 = newHist();
for (let i = 0; i < 90; i++) histAdd(h2, 16.6);
for (let i = 0; i < 10; i++) histAdd(h2, 50);
const fi2 = frameIntervals([base({ cap: { intervalHist: histToSparse(h2) } })]);
eq(fi2.p99Ms, 51, '10% de travadas de 50 ms: o p99 enxerga');
eq(fi2.onePercentLowFps, Math.round((1000 / 51) * 10) / 10, '1% low FPS = 1000 / p99');
const hOver = newHist();
histAdd(hOver, 5000);
eq(frameIntervals([base({ cap: { intervalHist: histToSparse(hOver) } })]).maxMs, '>100', 'intervalo maior que o último balde vira ">100"');
eq(frameIntervals([base({ cap: { intervalHist: null } })]), { frames: 0, resolutionMs: 1, p50Ms: null, p95Ms: null, p99Ms: null, maxMs: null, onePercentLowFps: null }, 'sem intervalos: tudo null');
// amostras repetidas do motor (não novas) não entram
eq(frameIntervals([base({ cap: { intervalHist: histToSparse(h1), fresh: false } })]).frames, 0, 'amostra do motor repetida fica fora do histograma');

// ---- resumo completo ----
const samples = [
  base({ t: 1000, cap: { readFps: 60 } }),
  base({ t: 2000, cap: { readFps: 0 }, fps: 0 }), // um segundo de zero medido
  base({ t: 3000, cap: { readFps: null, fresh: false }, fps: null, process: { totalCpuPct: null, resenhaCpuPct: null, resenhaCpuPctOfTotal: null, resenhaMemMb: null }, window: null, gapMs: 2600 }), // sem medida do motor nem do app
  base({ t: 4000, window: { focused: true, minimized: false, visible: true } }),
];
const s = summarize(samples);
eq(s.samples, 4, 'conta as amostras');
eq(s.durationMs, 4000, 'duração = timestamp da última amostra');
eq(s.lateTicks, 1, 'cronômetro atrasado (>1,5 s) é contado');
eq(s.fps.captureRead, fpsSeries([60, 0, 60]), 'a amostra sem medida (stale/null) não vira zero na captura');
eq(s.fps.encoded?.n, 3, 'codificado: 3 medidas (a stale fica fora)');
eq(s.fps.encoded?.min, 0, 'codificado: o zero medido aparece como mínimo');
eq(s.cpu.total, { n: 3, avg: 50, max: 50 }, 'CPU: a amostra sem medida do app fica fora');
eq(s.memoryMb, { n: 3, avg: 800, max: 800 }, 'memória: idem');
eq(s.windowStates, { focused: 1, minimized: 0, background: 2, unknown: 1 }, 'estados da janela (null = o app não informou)');
eq(s.encoderLatencyMs, { n: 3, avg: 5, max: 5 }, 'latência do codificador só das amostras novas');
eq(s.dropped, { encoderBusy: 0, layerBusy: 0, netDrops: 0 }, 'descartes somados (zero MEDIDO é 0, não null)');
eq(summarize([]).fps, { captureRead: null, sourceCadence: null, encoded: null, sent: null, viewerShown: null }, 'coleta vazia: tudo null');
eq(summarize([]).dropped, { encoderBusy: null, layerBusy: null, netDrops: null }, 'coleta vazia: descartes null (não medido), não 0');
eq(summarize(samples).notes.length >= 4, true, 'o resumo avisa o que as médias de 1 s significam');
console.log(`OK: ${n} verificações do resumo do Capture Lab`);
