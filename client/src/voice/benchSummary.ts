/**
 * Resumo de uma coleta do Capture Lab. Funções PURAS (sem DOM): testáveis em Node.
 *
 * Regras:
 *  - `null` = não medido; zero só quando medido. Amostras sem medida ficam FORA das médias (não viram zero).
 *  - FPS por segundo são MÉDIAS de 1 s. Por isso "% de amostras ≥ 58 FPS" é "% de segundos", e NÃO é percentil de
 *    frame time. Percentis de frame time vêm do histograma de intervalos individuais entre quadros (baldes de 1 ms).
 */
import { type Stat, histCount, histFromSparse, histMerge, histPercentile, isNum, newHist, stat } from './limits';

export interface BenchSample {
  /** ms desde o início da gravação (relógio monotônico) */
  t: number;
  /** tempo real desde a amostra anterior (detecta cronômetro atrasado); null na primeira */
  gapMs: number | null;
  /** 'turbo' | 'webrtc' | 'sfu' | 'mixed' | 'capture-only' | 'none' */
  transport: string;
  /** 'stream' | 'capture-only' | 'none' */
  source: string;
  capture: {
    /** quadros lidos pelo pipeline no segundo */
    readFps: number | null;
    /** cadência da fonte pelos carimbos dos quadros */
    sourceFps: number | null;
    configuredFps: number | null;
    width: number | null;
    height: number | null;
    intervalHist: [number, number][] | null;
    /** a amostra do motor é nova (não repetida da anterior)? Só as novas entram nas médias do motor. */
    fresh: boolean;
    kind: string | null;
  };
  encode: {
    fps: number | null;
    width: number | null;
    height: number | null;
    /** latência entrada→saída do codificador (não é só tempo de processamento) */
    latencyMs: number | null;
    queue: number | null;
    queueMax: number | null;
    droppedEncoderBusy: number | null;
    droppedLayerBusy: number | null;
    codec: string | null;
    /** o que foi PEDIDO: 'hardware-preferred' | 'software' */
    requested: string | null;
    /** o que foi CONFIRMADO: só 'software' (quando foi preciso pedir software). Hardware nunca é confirmado pelo navegador. */
    confirmed: string | null;
  };
  send: { fps: number | null; bufferedMaxBytes: number | null; netDrops: number | null; mbps: number | null; viewers: number | null };
  viewer: { shownFps: number | null };
  process: { totalCpuPct: number | null; resenhaCpuPct: number | null; resenhaCpuPctOfTotal: number | null; resenhaMemMb: number | null };
  window: { focused: boolean; minimized: boolean; visible: boolean } | null;
  doc: string | null;
  priority: unknown;
  gpuUtilPct: number | null;
}

export interface Series {
  n: number;
  avg: number;
  min: number;
  max: number;
  /** % das amostras (segundos) com pelo menos 58 FPS */
  pctAtLeast58: number;
  /** % das amostras (segundos) abaixo de 30 FPS */
  pctBelow30: number;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/** Resumo de uma série de FPS por segundo (média de 1 s por amostra). null = nenhuma medida. */
export function fpsSeries(values: readonly (number | null | undefined)[]): Series | null {
  const v = values.filter(isNum);
  const s = stat(v);
  if (!s) return null;
  return { n: s.n, avg: s.avg, min: s.min, max: s.max, pctAtLeast58: r1((v.filter((x) => x >= 58).length / v.length) * 100), pctBelow30: r1((v.filter((x) => x < 30).length / v.length) * 100) };
}

export interface FrameIntervalSummary {
  /** intervalos individuais contados */
  frames: number;
  /** resolução dos percentis (baldes de 1 ms): o valor é o limite SUPERIOR do balde */
  resolutionMs: 1;
  p50Ms: number | null;
  p95Ms: number | null;
  p99Ms: number | null;
  /** maior intervalo observado; null com 0 intervalos; ">100" quando passou do último balde */
  maxMs: number | string | null;
  /** FPS equivalente aos 1% piores intervalos (1000 / p99); null sem intervalos */
  onePercentLowFps: number | null;
}

export function frameIntervals(samples: readonly BenchSample[]): FrameIntervalSummary {
  const h = newHist();
  for (const s of samples) if (s.capture.fresh && s.capture.intervalHist) histMerge(h, histFromSparse(s.capture.intervalHist));
  const frames = histCount(h);
  let max: number | string | null = null;
  for (let i = h.length - 1; i >= 0; i--) {
    if (h[i]) {
      max = i === h.length - 1 ? '>100' : i + 1;
      break;
    }
  }
  const p99 = histPercentile(h, 99);
  return { frames, resolutionMs: 1, p50Ms: histPercentile(h, 50), p95Ms: histPercentile(h, 95), p99Ms: p99, maxMs: max, onePercentLowFps: p99 ? r1(1000 / p99) : null };
}

const avgMax = (values: readonly (number | null | undefined)[]): { n: number; avg: number; max: number } | null => {
  const s = stat(values);
  return s ? { n: s.n, avg: s.avg, max: s.max } : null;
};

export interface BenchSummary {
  samples: number;
  durationMs: number;
  /** amostras cujo cronômetro atrasou mais de 1,5 s (a coleta perdeu resolução temporal nesses pontos) */
  lateTicks: number;
  /** amostras com a janela do Resenha em primeiro plano / minimizada / em segundo plano (null = o app não informou) */
  windowStates: { focused: number; minimized: number; background: number; unknown: number };
  fps: { captureRead: Series | null; sourceCadence: Series | null; encoded: Series | null; sent: Series | null; viewerShown: Series | null };
  frameInterval: FrameIntervalSummary;
  cpu: { total: { n: number; avg: number; max: number } | null; resenha: { n: number; avg: number; max: number } | null; resenhaOfTotal: { n: number; avg: number; max: number } | null };
  memoryMb: { n: number; avg: number; max: number } | null;
  encoderLatencyMs: { n: number; avg: number; max: number } | null;
  /** quadros descartados somados (cada amostra é uma taxa por segundo de 1 s) */
  dropped: { encoderBusy: number | null; layerBusy: number | null; netDrops: number | null };
  queueMax: number | null;
  bufferedMaxBytes: number | null;
  mbps: { n: number; avg: number; max: number } | null;
  notes: string[];
}

export function summarize(samples: readonly BenchSample[]): BenchSummary {
  const fresh = samples.filter((s) => s.capture.fresh);
  const sum = (vals: (number | null)[]) => {
    const v = vals.filter(isNum);
    return v.length ? v.reduce((a, b) => a + b, 0) : null;
  };
  const max = (vals: (number | null)[]) => {
    const v = vals.filter(isNum);
    return v.length ? Math.max(...v) : null;
  };
  const states = { focused: 0, minimized: 0, background: 0, unknown: 0 };
  for (const s of samples) {
    if (!s.window) states.unknown++;
    else if (s.window.minimized) states.minimized++;
    else if (s.window.focused) states.focused++;
    else states.background++;
  }
  return {
    samples: samples.length,
    durationMs: samples.length ? Math.round(samples[samples.length - 1].t) : 0,
    lateTicks: samples.filter((s) => isNum(s.gapMs) && s.gapMs > 1500).length,
    windowStates: states,
    fps: {
      captureRead: fpsSeries(fresh.map((s) => s.capture.readFps)),
      sourceCadence: fpsSeries(fresh.map((s) => s.capture.sourceFps)),
      encoded: fpsSeries(fresh.map((s) => s.encode.fps)),
      sent: fpsSeries(fresh.map((s) => s.send.fps)),
      viewerShown: fpsSeries(samples.map((s) => s.viewer.shownFps)),
    },
    frameInterval: frameIntervals(samples),
    cpu: { total: avgMax(samples.map((s) => s.process.totalCpuPct)), resenha: avgMax(samples.map((s) => s.process.resenhaCpuPct)), resenhaOfTotal: avgMax(samples.map((s) => s.process.resenhaCpuPctOfTotal)) },
    memoryMb: avgMax(samples.map((s) => s.process.resenhaMemMb)),
    encoderLatencyMs: avgMax(fresh.map((s) => s.encode.latencyMs)),
    dropped: { encoderBusy: sum(fresh.map((s) => s.encode.droppedEncoderBusy)), layerBusy: sum(fresh.map((s) => s.encode.droppedLayerBusy)), netDrops: sum(fresh.map((s) => s.send.netDrops)) },
    queueMax: max(fresh.map((s) => s.encode.queueMax)),
    bufferedMaxBytes: max(samples.map((s) => s.send.bufferedMaxBytes)),
    mbps: avgMax(samples.map((s) => s.send.mbps)),
    notes: [
      'FPS por amostra são médias de 1 segundo: "% ≥ 58" e "% < 30" são percentuais de SEGUNDOS, não de quadros.',
      'Percentis de intervalo entre quadros vêm de intervalos individuais (histograma de 1 ms), não de médias de 1 s.',
      'null = não medido; zero só quando medido. Amostras do motor repetidas (não novas) ficam fora das médias.',
      'Este resumo mede o Resenha. O FPS do jogo não é medido pelo Resenha (informe o valor observado à mão, se quiser).',
    ],
  };
}

export type { Stat };
