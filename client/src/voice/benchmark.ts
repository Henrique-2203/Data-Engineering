/**
 * Gravador de desempenho do Capture Lab: coleta por 30, 60 ou 120 s (com contagem regressiva), amostrando ~1x por
 * segundo, e exporta um JSON LOCAL. Nada é enviado para lugar nenhum. Não grava áudio, vídeo, imagens, mensagens,
 * tokens, IPs nem nomes de janelas/programas.
 *
 * Funciona com a janela do Resenha minimizada ou sem foco (o app de desktop desliga a limitação de segundo plano;
 * o campo `gapMs` de cada amostra mostra se algum cronômetro atrasou).
 */
import { create } from 'zustand';
import { desktop, type DesktopLabSample } from '../lib/desktop';
import { voice } from './engine';
import { type LabConfig, applyLab, restoreLab, useCaptureLab } from './captureLab';
import { type BenchSample, type BenchSummary, summarize } from './benchSummary';
import { gpuName } from './diagnostics';
import { isNum } from './limits';

export type BenchPhase = 'idle' | 'countdown' | 'recording' | 'done' | 'error';
export const BENCH_NAMES = ['BASELINE', 'CAPTURE_ONLY', 'ENCODE_ONLY', 'TURBO_DEFAULT', 'CPU_NORMAL', 'GPU_NORMAL', 'PREVIEW_OFF', 'WEBRTC_NORMAL'] as const;
export const BENCH_DURATIONS = [30, 60, 120] as const;
export const COUNTDOWN_SECONDS = 5;

export interface BenchReport {
  schema: 'resenha-capture-lab/1';
  name: string;
  /** hora do relógio em que a gravação começou (só para identificar o arquivo) */
  startedAt: string;
  requestedDurationSec: number;
  countdownSec: number;
  /** experimento aplicado durante a coleta (restaurado ao terminar ou cancelar) */
  config: LabConfig;
  /** o que o app de desktop respondeu ao aplicar as prioridades */
  desktopLab: string | null;
  environment: Record<string, string | number | null>;
  /** o Resenha não mede o FPS do jogo: o operador pode informar o que observou */
  manual: { gameFps: number | null; note: string };
  events: { tMs: number; ev: string; detail?: Record<string, string | number | boolean | null> }[];
  samples: BenchSample[];
  summary: BenchSummary;
}

interface BenchState {
  phase: BenchPhase;
  name: string;
  durationSec: number;
  remainingSec: number;
  samples: number;
  error: string | null;
  report: BenchReport | null;
}
const IDLE: BenchState = { phase: 'idle', name: 'BASELINE', durationSec: 60, remainingSec: 0, samples: 0, error: null, report: null };
export const useBench = create<BenchState>(() => ({ ...IDLE }));
const set = useBench.setState;

/** Só os testes automáticos encurtam a coleta (ex.: {"countdown":1,"seconds":8}). */
function testOverride(): { countdown?: number; seconds?: number } {
  try {
    return JSON.parse(localStorage.getItem('resenha.lab.bench') || '{}');
  } catch {
    return {};
  }
}

let run: { cancelled: boolean; timer: ReturnType<typeof setTimeout> | null; wake: (() => void) | null } | null = null;
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function environment(): Promise<BenchReport['environment']> {
  const info = await desktop?.captureLab?.status().catch(() => null);
  const desk = desktop ? await desktop.getSettings().catch(() => null) : null;
  const site = await fetch('/api/version', { cache: 'no-store' })
    .then((r) => r.json())
    .then((j: { version?: string }) => j.version ?? null)
    .catch(() => null);
  const nav = navigator as Navigator & { deviceMemory?: number };
  return {
    site,
    desktop: desk?.version ?? null,
    electron: info?.versions?.electron ?? null,
    chromium: info?.versions?.chrome ?? /Chrome\/([\d.]+)/.exec(navigator.userAgent)?.[1] ?? null,
    os: /Windows NT 10/.test(navigator.userAgent) ? 'Windows 10/11' : /Windows/.test(navigator.userAgent) ? 'Windows' : /Linux/.test(navigator.userAgent) ? 'Linux' : /Mac OS/.test(navigator.userAgent) ? 'Mac' : 'outro',
    logicalCores: info?.logicalCores ?? navigator.hardwareConcurrency ?? null,
    memoryGb: info?.totalMemMb ? Math.round((info.totalMemMb / 1024) * 10) / 10 : (nav.deviceMemory ?? null),
    gpu: gpuName(),
    screen: `${screen.width}x${screen.height}`,
    devicePixelRatio: window.devicePixelRatio,
  };
}

/** Junta, num instante, o que o motor mediu e o que o app de desktop mediu. */
async function takeSample(t: number, gapMs: number | null, last: { turboAt: number; probeAt: number; bytes: number | null; bytesT: number }): Promise<BenchSample> {
  const [eng, dsk] = await Promise.all([voice.benchEngineSample(), desktop?.captureLab?.sample().catch(() => null) ?? Promise.resolve(null as DesktopLabSample | null)]);
  const tb = eng.turbo;
  const pr = eng.probe;
  const wr = eng.webrtc;
  // o motor mede 1x/s com cronômetro próprio: só conta como nova se a amostra mudou desde a última leitura
  const turboFresh = !!tb && tb.at !== last.turboAt;
  const probeFresh = !!pr && pr.at !== last.probeAt;
  if (tb) last.turboAt = tb.at;
  if (pr) last.probeAt = pr.at;
  const fresh = turboFresh || probeFresh || (!!wr && !tb && !pr);
  const viewers = tb?.viewers ?? [];
  const shown = viewers.map((v) => v.shownFps).filter(isNum);
  const now = performance.now();
  let mbps: number | null = tb ? tb.viewers.reduce((a, v) => Math.max(a, v.mbps), 0) : null;
  if (wr) {
    if (last.bytes !== null && now > last.bytesT && wr.bytesSent >= last.bytes) mbps = Math.round((((wr.bytesSent - last.bytes) * 8) / ((now - last.bytesT) / 1000) / 1e6) * 100) / 100;
    last.bytes = wr.bytesSent;
    last.bytesT = now;
  }
  const hw = tb?.hardware;
  return {
    t: Math.round(t),
    gapMs: gapMs === null ? null : Math.round(gapMs),
    transport: eng.transport,
    source: eng.source,
    capture: {
      readFps: pr ? pr.readFps : tb ? tb.captureFps : wr ? wr.captureFps : null,
      sourceFps: pr ? pr.sourceFps : null,
      configuredFps: tb ? tb.configuredFps : null,
      width: pr ? pr.width : tb ? tb.srcWidth || null : (eng.captureSource?.width ?? null),
      height: pr ? pr.height : tb ? tb.srcHeight || null : (eng.captureSource?.height ?? null),
      intervalHist: pr ? pr.intervalHist : tb ? tb.captureIntervalHist : null,
      fresh,
      kind: eng.captureSource?.kind ?? null,
    },
    encode: {
      fps: tb ? tb.encodeFps : wr ? wr.fps : null,
      width: tb ? tb.width : wr ? wr.width : null,
      height: tb ? tb.height : wr ? wr.height : null,
      latencyMs: tb ? tb.encoderLatencyMs : null,
      queue: tb ? tb.encodeQueue : null,
      queueMax: tb ? tb.encodeQueueMax : null,
      droppedEncoderBusy: tb ? tb.dropped.encoderBusy : null,
      droppedLayerBusy: tb ? tb.dropped.layerBusy : null,
      codec: tb ? tb.codec : (wr?.codec ?? null),
      requested: tb ? (hw === false ? 'software' : 'hardware-preferred') : null,
      confirmed: hw === false ? 'software' : null,
    },
    send: {
      fps: tb ? (viewers.length ? Math.min(...viewers.map((v) => v.fps)) : null) : wr ? wr.fps : null,
      bufferedMaxBytes: tb && viewers.length ? Math.max(...viewers.map((v) => v.buffered)) : null,
      netDrops: tb ? viewers.reduce((a, v) => a + v.netDrops, 0) : null,
      mbps,
      viewers: tb ? viewers.length : null,
    },
    viewer: { shownFps: shown.length ? Math.min(...shown) : null },
    process: { totalCpuPct: dsk?.totalCpuPct ?? null, resenhaCpuPct: dsk?.resenhaCpuPct ?? null, resenhaCpuPctOfTotal: dsk?.resenhaCpuPctOfTotal ?? null, resenhaMemMb: dsk?.resenhaMemMb ?? null },
    window: dsk?.window ?? null,
    doc: typeof document !== 'undefined' ? document.visibilityState : null,
    priority: dsk?.priority ?? null,
    gpuUtilPct: dsk?.gpuUtilPct ?? null,
  };
}

export interface BenchOptions {
  name: string;
  durationSec: number;
}

/** Valida o nome (vai no arquivo exportado): letras, números, _ e -. */
export const validBenchName = (n: string) => /^[A-Za-z0-9_-]{1,40}$/.test(n);

export async function startBench(opts: BenchOptions): Promise<void> {
  if (run || useBench.getState().phase === 'countdown' || useBench.getState().phase === 'recording') return;
  const ov = testOverride();
  const name = opts.name.trim().toUpperCase();
  if (!validBenchName(name)) return set({ phase: 'error', error: 'Nome inválido: use letras, números, _ e - (até 40).' });
  const durationSec = ov.seconds && ov.seconds >= 3 && ov.seconds <= 120 ? ov.seconds : (BENCH_DURATIONS as readonly number[]).includes(opts.durationSec) ? opts.durationSec : 60;
  const countdown = ov.countdown !== undefined && ov.countdown >= 0 && ov.countdown <= COUNTDOWN_SECONDS ? ov.countdown : COUNTDOWN_SECONDS;
  // precisa existir algo para medir: transmissão ou captura isolada em andamento
  const probeEng = await voice.benchEngineSample();
  if (probeEng.source === 'none') return set({ ...IDLE, phase: 'error', name, durationSec, error: 'Comece a transmitir (ou a captura isolada) antes de iniciar a coleta.' });

  const mine = { cancelled: false, timer: null as ReturnType<typeof setTimeout> | null, wake: null as (() => void) | null };
  run = mine;
  set({ ...IDLE, phase: 'countdown', name, durationSec, remainingSec: countdown, report: null });
  const config = { ...useCaptureLab.getState().selected };
  const desktopLab = await applyLab(config); // o experimento escolhido vale só durante a coleta
  const env = await environment();
  const events: BenchReport['events'] = [{ tMs: 0, ev: 'lab-applied', detail: { cpu: config.cpuPriority, gpu: config.gpuPriority, preview: config.preview, desktop: desktopLab } }];
  const finish = async (cancelled: boolean) => {
    if (run === mine) run = null;
    await restoreLab(); // sempre: terminou ou cancelou, volta ao comportamento de sempre
    return cancelled;
  };
  try {
    // contagem regressiva: dá tempo de voltar ao jogo
    for (let s = countdown; s > 0 && !mine.cancelled; s--) {
      set({ remainingSec: s });
      await wait(1000);
    }
    if (mine.cancelled) {
      await finish(true);
      return set({ ...IDLE });
    }
    const wall = new Date();
    const t0 = performance.now();
    const samples: BenchSample[] = [];
    const last = { turboAt: 0, probeAt: 0, bytes: null as number | null, bytesT: t0 };
    let prevT: number | null = null;
    let prevWin: string | null = null;
    set({ phase: 'recording', remainingSec: durationSec, samples: 0 });
    for (let k = 1; k <= durationSec && !mine.cancelled; k++) {
      // alinhado ao relógio monotônico (sem acumular deriva)
      const delay = t0 + k * 1000 - performance.now();
      await new Promise<void>((r) => {
        mine.wake = r;
        mine.timer = setTimeout(r, Math.max(0, delay));
      });
      if (mine.cancelled) break;
      const nowT = performance.now();
      const sample = await takeSample(nowT - t0, prevT === null ? null : nowT - prevT, last);
      prevT = nowT;
      samples.push(sample);
      const ws = sample.window ? (sample.window.minimized ? 'minimizada' : sample.window.focused ? 'em primeiro plano' : 'em segundo plano') : null;
      if (ws && ws !== prevWin) events.push({ tMs: sample.t, ev: 'window-state', detail: { state: ws } });
      prevWin = ws;
      set({ samples: samples.length, remainingSec: durationSec - k });
    }
    if (mine.cancelled) {
      await finish(true);
      return set({ ...IDLE });
    }
    events.push(
      ...voice.transportEvents
        .filter((e) => e.at >= wall.getTime())
        .map((e) => ({ tMs: e.at - wall.getTime(), ev: e.ev, ...(e.detail ? { detail: e.detail } : {}) })),
    );
    const report: BenchReport = {
      schema: 'resenha-capture-lab/1',
      name,
      startedAt: wall.toISOString(),
      requestedDurationSec: durationSec,
      countdownSec: countdown,
      config,
      desktopLab,
      environment: env,
      manual: { gameFps: null, note: '' },
      events,
      samples,
      summary: summarize(samples),
    };
    await finish(false);
    set({ phase: 'done', remainingSec: 0, report });
  } catch (err) {
    await finish(true);
    set({ ...IDLE, phase: 'error', name, durationSec, error: `A coleta falhou: ${(err as Error).message}` });
  }
}

/** Cancela a coleta (contagem ou gravação), descarta as amostras e restaura as configurações. */
export async function cancelBench(): Promise<void> {
  const r = run;
  if (!r) return;
  r.cancelled = true;
  if (r.timer) clearTimeout(r.timer);
  r.wake?.(); // acorda a espera do próximo segundo (senão ela ficaria pendente para sempre)
  // dá a vez para a coleta terminar; a restauração abaixo é idempotente e garante o fim mesmo se ela já passou
  await wait(50);
  if (run === r) run = null;
  await restoreLab();
  set({ ...IDLE });
}

/** FPS que o operador observou no jogo (o Resenha não mede o FPS do jogo). null = não informado. */
export function setManual(gameFps: number | null, note: string) {
  const rep = useBench.getState().report;
  if (!rep) return;
  const v = gameFps !== null && Number.isFinite(gameFps) && gameFps >= 0 && gameFps <= 1000 ? Math.round(gameFps * 10) / 10 : null;
  set({ report: { ...rep, manual: { gameFps: v, note: note.slice(0, 300) } } });
}

export function reportFilename(rep: BenchReport) {
  return `resenha-capture-lab-${rep.name}-${rep.startedAt.replace(/[:.]/g, '-').slice(0, 19)}.json`;
}

/** Baixa o relatório como arquivo LOCAL (nada é enviado). */
export function exportBench(): boolean {
  const rep = useBench.getState().report;
  if (!rep) return false;
  const url = URL.createObjectURL(new Blob([JSON.stringify(rep, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = reportFilename(rep);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return true;
}

export function dismissBench() {
  if (!run) set({ ...IDLE });
}
