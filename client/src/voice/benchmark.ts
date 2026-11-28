/**
 * Gravador de desempenho do Capture Lab: coleta por 30, 60 ou 120 s (com contagem regressiva), amostrando ~1x por
 * segundo, e exporta um JSON LOCAL. Nada é enviado para lugar nenhum. Não grava áudio, vídeo, imagens, mensagens,
 * tokens, IPs nem nomes de janelas/programas.
 *
 * Funciona com a janela do Resenha minimizada ou sem foco (o app de desktop desliga a limitação de segundo plano;
 * o campo `gapMs` de cada amostra mostra se algum cronômetro atrasou).
 *
 * Identificação de uma coleta (modelo v2): PRESET (o que se pretendia medir) + RÓTULO livre (anotação do operador) são
 * separados da configuração SOLICITADA, da APLICADA, do resultado nativo e do modo REALMENTE observado. O relatório só
 * é válido como aquele preset se tudo corresponder (`presetCheck`).
 */
import { create } from 'zustand';
import { desktop, type DesktopLabSample } from '../lib/desktop';
import { voice } from './engine';
import { LAB_DEFAULT, type LabConfig, applyLab, restoreLab, useCaptureLab } from './captureLab';
import { type BenchSample, type BenchSummary, type PriorityByType, priorityByType, summarize } from './benchSummary';
import { gpuName } from './diagnostics';
import { isNum } from './limits';
import { type PresetCheck, PRESETS, checkPreset, presetById } from './benchPresets';
import { backendFromHistograms } from './backendEvidence';
import { type CaptureRequest, captureMismatch, checkCaptureParams } from './captureInfo';
import { type HwEvidence, hardwareEvidence } from './hardware';

export type BenchPhase = 'idle' | 'countdown' | 'recording' | 'done' | 'error';
export const BENCH_DURATIONS = [30, 60, 120] as const;
export const COUNTDOWN_SECONDS = 5;
export const BENCH_PRESETS = PRESETS.map((p) => p.id);

/** O que foi liberado ao terminar ou cancelar a coleta. */
export interface ReleaseRecord {
  labRestored: boolean;
  /** resposta do app ao pedido de voltar ao padrão ('ok' | 'not-desktop' | 'refused' | 'error') */
  desktopReset: string;
  timersCleared: boolean;
  /** recursos que continuam ativos DEPOIS (a coleta não é dona deles): captura isolada / transmissão */
  captureOnlyStillActive: boolean;
  streamStillActive: boolean;
  how: 'finished' | 'cancelled' | 'failed';
}

export interface BenchReport {
  schema: 'resenha-capture-lab/2';
  /** preset escolhido (BASELINE, CAPTURE_ONLY, TURBO_DEFAULT, ..., CUSTOM). Mantido também como `name` por compatibilidade. */
  preset: string;
  name: string;
  /** anotação livre do operador (não define o experimento) */
  label: string;
  startedAt: string;
  requestedDurationSec: number;
  countdownSec: number;
  config: {
    /** o que o preset/operador pediu */
    requested: LabConfig;
    /** o que ficou aplicado de fato no Resenha */
    applied: LabConfig;
    /** resposta do app de desktop ao pedido das prioridades */
    desktopLab: string | null;
    /** resultado nativo por tipo de processo do Resenha (aplicação e leitura de volta); null fora do app */
    nativePriority: PriorityByType[] | null;
  };
  /** modo/transporte realmente observado durante a coleta */
  mode: { expected: string; observed: string | null; samplesPerMode: Record<string, number> };
  /** a coleta corresponde ao preset? Se não, NÃO deve ser lida como esse preset */
  presetCheck: PresetCheck;
  /** o que foi pedido à captura e o que a faixa informou, no início e no fim; `check` compara declarado → API → faixa → quadros */
  capture: { start: unknown; end: unknown; check: { internal: string[]; browser: string[] } };
  /** hardware: pedido x suportado x confirmado (null/unknown quando não há evidência) */
  hardware: HwEvidence;
  /** backend de captura: o que foi SOLICITADO (flags) e o que foi IDENTIFICADO (só com indício no log) */
  backend: {
    requestedFeatures: string[] | null;
    /** capturador que RODOU durante a coleta ('wgc' | 'dxgi' | 'gdi' | 'mixed'), só com amostras novas nos histogramas do Chromium; null = não identificado */
    identified: string | null;
    /** de onde veio a identificação */
    identifiedBy: 'histograms' | 'log' | null;
    histogramDelta: Record<string, number> | null;
    evidence: { logging: boolean; lines: number; counts: Record<string, number> | null } | null;
    note: string;
  };
  environment: Record<string, unknown>;
  releases: ReleaseRecord;
  /** o Resenha não mede o FPS do jogo: o operador pode informar o que observou */
  manual: { gameFps: number | null; note: string };
  events: { tMs: number; ev: string; detail?: Record<string, string | number | boolean | null> }[];
  samples: BenchSample[];
  summary: BenchSummary;
}

interface BenchState {
  phase: BenchPhase;
  preset: string;
  label: string;
  durationSec: number;
  remainingSec: number;
  samples: number;
  error: string | null;
  report: BenchReport | null;
  /** o que a última coleta (terminada ou cancelada) liberou */
  lastRelease: ReleaseRecord | null;
}
const IDLE: BenchState = { phase: 'idle', preset: 'BASELINE', label: '', durationSec: 60, remainingSec: 0, samples: 0, error: null, report: null, lastRelease: null };
export const useBench = create<BenchState>(() => ({ ...IDLE }));
const set = useBench.setState;
const keep = () => ({ lastRelease: useBench.getState().lastRelease });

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
  const ua = navigator.userAgent;
  return {
    site,
    desktop: desk?.version ?? null,
    electron: info?.versions?.electron ?? null,
    chromium: info?.versions?.chrome ?? /Chrome\/([\d.]+)/.exec(ua)?.[1] ?? null,
    os: /Windows NT 10/.test(ua) ? 'Windows 10/11' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : /Mac OS/.test(ua) ? 'Mac' : 'outro',
    // versão e build reais do Windows (o app informa os.release() = "10.0.<build>"); null fora do app
    osRelease: info?.system?.release ?? null,
    osVersion: info?.system?.version ?? null,
    arch: info?.system?.arch ?? null,
    logicalCores: info?.logicalCores ?? navigator.hardwareConcurrency ?? null,
    memoryGb: info?.totalMemMb ? Math.round((info.totalMemMb / 1024) * 10) / 10 : (nav.deviceMemory ?? null),
    gpu: gpuName(),
    gpuDriver: info?.gpu?.active ?? null,
    gpuFeatureStatus: info?.gpu?.features ?? null,
    // monitores: só tamanho, escala e taxa de atualização (sem nomes); a origem escolhida vem no bloco `capture`
    displays: info?.displays ?? null,
    screen: `${screen.width}x${screen.height}`,
    devicePixelRatio: window.devicePixelRatio,
  };
}

/** Junta, num instante, o que o motor mediu e o que o app de desktop mediu. */
async function takeSample(t: number, gapMs: number | null, last: { turboAt: number; probeAt: number; bytes: number | null; bytesT: number }): Promise<{ sample: BenchSample; priority: DesktopLabSample['priority'] }> {
  const [eng, dsk] = await Promise.all([voice.benchEngineSample(), desktop?.captureLab?.sample().catch(() => null) ?? Promise.resolve(null as DesktopLabSample | null)]);
  const tb = eng.turbo;
  const pr = eng.probe;
  const wr = eng.webrtc;
  const conflict = eng.source === 'conflict';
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
  const req = eng.capture?.request ?? null;
  const trk = eng.capture?.track ?? null;
  const sample: BenchSample = {
    t: Math.round(t),
    gapMs: gapMs === null ? null : Math.round(gapMs),
    transport: eng.transport,
    source: eng.source,
    capture: {
      readFps: pr ? pr.readFps : tb ? tb.captureFps : wr ? wr.captureFps : null,
      timestampCadenceFps: pr ? pr.timestampCadenceFps : null,
      // FPS PEDIDO ao navegador (não o que a faixa informa nem o medido)
      configuredFps: req ? req.fps : tb ? tb.configuredFps : null,
      width: pr ? pr.width : tb ? tb.srcWidth || null : (eng.captureSource?.width ?? null),
      height: pr ? pr.height : tb ? tb.srcHeight || null : (eng.captureSource?.height ?? null),
      intervalHist: pr ? pr.intervalHist : tb ? tb.captureIntervalHist : null,
      arrivalHist: pr ? pr.arrivalHist : tb ? tb.captureArrivalHist : null,
      readWaitMs: pr ? pr.readWaitMs : tb ? tb.readWaitMs : null,
      procMs: pr ? pr.procMs : tb ? tb.loopProcMs : null,
      track: trk ? { readyState: trk.readyState, muted: trk.muted } : null,
      fresh: conflict ? false : fresh,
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
  return { sample, priority: dsk?.priority ?? null };
}

export interface BenchOptions {
  /** preset (BASELINE, CAPTURE_ONLY, TURBO_DEFAULT, ..., CUSTOM) */
  preset: string;
  /** anotação livre; não define o experimento */
  label?: string;
  durationSec: number;
}

/** Valida o rótulo (vai no arquivo exportado): letras, números, espaço, _ e - (até 60). */
export const validLabel = (n: string) => /^[A-Za-z0-9 _-]{0,60}$/.test(n);

export async function startBench(opts: BenchOptions): Promise<void> {
  if (run || useBench.getState().phase === 'countdown' || useBench.getState().phase === 'recording') return;
  const ov = testOverride();
  const preset = presetById(opts.preset);
  const label = (opts.label ?? '').trim();
  const fail = (error: string) => set({ ...IDLE, ...keep(), phase: 'error', preset: opts.preset, label, durationSec: opts.durationSec, error });
  if (!preset) return fail('Preset desconhecido.');
  if (!validLabel(label)) return fail('Anotação inválida: use letras, números, espaço, _ e - (até 60).');
  const durationSec = ov.seconds && ov.seconds >= 3 && ov.seconds <= 120 ? ov.seconds : (BENCH_DURATIONS as readonly number[]).includes(opts.durationSec) ? opts.durationSec : 60;
  const countdown = ov.countdown !== undefined && ov.countdown >= 0 && ov.countdown <= COUNTDOWN_SECONDS ? ov.countdown : COUNTDOWN_SECONDS;
  // o que precisa estar ligado ANTES: cada preset exige o seu modo (evita coleta rotulada com o modo errado)
  const now0 = await voice.benchEngineSample();
  const needs: Record<string, string> = { none: 'none', 'capture-only': 'capture-only', turbo: 'stream', webrtc: 'stream' };
  const need = needs[preset.mode];
  if (need === 'none' && now0.source !== 'none') return fail('BASELINE é sem captura: pare a transmissão e a captura isolada antes.');
  if (need === 'capture-only' && now0.source !== 'capture-only') return fail(now0.source === 'stream' ? 'Este preset é de captura isolada: pare a transmissão e inicie a captura isolada.' : 'Inicie a captura isolada antes de começar este preset.');
  if (need === 'stream' && now0.source !== 'stream') return fail(now0.source === 'capture-only' ? 'Este preset é de transmissão: pare a captura isolada e transmita com alguém assistindo.' : 'Comece a transmitir (com alguém assistindo) antes de iniciar este preset.');
  if (preset.mode === 'any' && now0.source === 'conflict') return fail('Captura isolada e transmissão estão ativas ao mesmo tempo (inconsistente): pare uma delas.');
  // As restrições de resolução/FPS só valem quando a captura COMEÇA. Se a captura em andamento foi iniciada com outros parâmetros que
  // os declarados, a coleta NÃO começa (antes: 60 s "em 720p" capturando 1080p, sem aviso).
  const declaredCfg = preset.id === 'CUSTOM' ? useCaptureLab.getState().selected : { captureHeight: null, captureFps: null };
  const active = useCaptureLab.getState().activeCapture;
  const mismatch = need !== 'none' ? captureMismatch({ height: declaredCfg.captureHeight, fps: declaredCfg.captureFps }, active) : null;
  if (mismatch) return fail(`A captura em andamento não tem os parâmetros declarados: ${mismatch}`);

  const mine = { cancelled: false, timer: null as ReturnType<typeof setTimeout> | null, wake: null as (() => void) | null };
  run = mine;
  set({ ...IDLE, ...keep(), phase: 'countdown', preset: preset.id, label, durationSec, remainingSec: countdown, report: null });
  // presets (menos CUSTOM) definem os controles; CUSTOM usa o que está escolhido no painel
  const requested: LabConfig = preset.id === 'CUSTOM' ? { ...useCaptureLab.getState().selected } : { ...LAB_DEFAULT, cpuPriority: preset.cpu, gpuPriority: preset.gpu, preview: preset.preview };
  const desktopLab = await applyLab(requested); // o experimento escolhido vale só durante a coleta
  const applied: LabConfig = { ...useCaptureLab.getState().selected };
  const env = await environment();
  const events: BenchReport['events'] = [{ tMs: 0, ev: 'lab-applied', detail: { cpu: applied.cpuPriority, gpu: applied.gpuPriority, preview: applied.preview, desktop: desktopLab } }];
  const finish = async (how: ReleaseRecord['how']): Promise<ReleaseRecord> => {
    if (run === mine) run = null;
    if (mine.timer) clearTimeout(mine.timer);
    mine.timer = null;
    mine.wake = null;
    const desktopReset = await restoreLab(); // sempre: terminou, cancelou ou falhou, volta ao comportamento de sempre
    const rel: ReleaseRecord = { labRestored: !useCaptureLab.getState().applied, desktopReset, timersCleared: mine.timer === null && run !== mine, captureOnlyStillActive: voice.captureOnlyActive, streamStillActive: !!voice.streamInfo.target, how };
    set({ lastRelease: rel });
    return rel;
  };
  try {
    // contagem regressiva: dá tempo de voltar ao jogo
    for (let s = countdown; s > 0 && !mine.cancelled; s--) {
      set({ remainingSec: s });
      await wait(1000);
    }
    if (mine.cancelled) {
      await finish('cancelled');
      return set({ ...IDLE, ...keep() });
    }
    const wall = new Date();
    const t0 = performance.now();
    const samples: BenchSample[] = [];
    const last = { turboAt: 0, probeAt: 0, bytes: null as number | null, bytesT: t0 };
    let prevT: number | null = null;
    let prevWin: string | null = null;
    let lastPriority: DesktopLabSample['priority'] = null;
    const captureStart = voice.captureDescribe;
    const histBefore = await desktop?.captureLab?.histograms().catch(() => null);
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
      const { sample, priority } = await takeSample(nowT - t0, prevT === null ? null : nowT - prevT, last);
      if (priority) lastPriority = priority;
      prevT = nowT;
      samples.push(sample);
      const ws = sample.window ? (sample.window.minimized ? 'minimizada' : sample.window.focused ? 'em primeiro plano' : 'em segundo plano') : null;
      if (ws && ws !== prevWin) events.push({ tMs: sample.t, ev: 'window-state', detail: { state: ws } });
      prevWin = ws;
      if (sample.source === 'conflict') events.push({ tMs: sample.t, ev: 'conflict', detail: { what: 'captura isolada e transmissão ativas juntas' } });
      set({ samples: samples.length, remainingSec: durationSec - k });
    }
    if (mine.cancelled) {
      await finish('cancelled');
      return set({ ...IDLE, ...keep() });
    }
    events.push(
      ...voice.transportEvents
        .filter((e) => e.at >= wall.getTime())
        .map((e) => ({ tMs: e.at - wall.getTime(), ev: e.ev, ...(e.detail ? { detail: e.detail } : {}) })),
    );
    const summary = summarize(samples);
    const byType = priorityByType(lastPriority);
    const prioCheck = {
      desktopLab,
      cpuFailed: lastPriority ? lastPriority.cpuFailed : null,
      gpuFailed: lastPriority ? lastPriority.gpuFailed : null,
      mismatches: lastPriority && (lastPriority.cpuMismatch !== null || lastPriority.gpuMismatch !== null) ? (lastPriority.cpuMismatch ?? 0) + (lastPriority.gpuMismatch ?? 0) : null,
    };
    const capEnd = voice.captureDescribe;
    const lastFrame = [...samples].reverse().find((s) => s.capture.height !== null);
    const capCheck = checkCaptureParams(
      { height: applied.captureHeight, fps: applied.captureFps },
      captureStart ? { request: captureStart.request, grantedHeight: captureStart.track?.settings?.height ?? null, grantedFps: captureStart.track?.settings?.frameRate ?? null } : null,
      capEnd ? { request: capEnd.request } : null,
      { height: lastFrame?.capture.height ?? null, width: lastFrame?.capture.width ?? null },
    );
    const presetCheck = checkPreset(preset, applied, { transports: summary.modes, samples: samples.length }, prioCheck, preset.mode === 'none' ? undefined : capCheck);
    const info = await desktop?.captureLab?.status().catch(() => null);
    const lastTb = [...samples].reverse().find((s) => s.transport !== 'none');
    const lastEng = lastTb ?? samples[samples.length - 1];
    const wrImpl = lastEng?.transport === 'webrtc' || lastEng?.transport === 'sfu' ? await voice.screenSendStats().catch(() => null) : null;
    const hardware = hardwareEvidence({
      transport: lastEng?.transport ?? 'none',
      turboHardware: lastEng?.encode.confirmed === 'software' ? false : null,
      webrtcImplementation: wrImpl?.encoderImpl ?? null,
      webrtcPowerEfficient: wrImpl?.powerEfficient ?? null,
      featureVideoEncode: info?.gpu?.features?.video_encode ?? null,
    });
    const ev = await desktop?.captureLab?.logEvidence().catch(() => null);
    const counts = ev?.counts ?? null;
    // O backend só é "identificado" por EVIDÊNCIA do que rodou, nunca porque a flag foi pedida:
    // 1) histogramas do Chromium (amostras novas durante a coleta); 2) palavras no log (indício mais fraco).
    const histAfter = await desktop?.captureLab?.histograms().catch(() => null);
    const hist = histBefore && histAfter ? backendFromHistograms(histBefore, histAfter) : null;
    const only = counts ? Object.entries({ wgc: counts.wgc, dxgi: counts.dxgi, gdi: counts.gdi }).filter(([, n]) => n > 0) : [];
    const identified = hist?.backend ?? (only.length === 1 ? only[0][0] : null);
    const identifiedBy: 'histograms' | 'log' | null = hist?.backend ? 'histograms' : only.length === 1 ? 'log' : null;
    const flags = await readFlags();
    const report: BenchReport = {
      schema: 'resenha-capture-lab/2',
      preset: preset.id,
      name: preset.id,
      label,
      startedAt: wall.toISOString(),
      requestedDurationSec: durationSec,
      countdownSec: countdown,
      config: { requested, applied, desktopLab, nativePriority: byType },
      mode: { expected: preset.mode, observed: presetCheck.observedMode, samplesPerMode: summary.modes },
      presetCheck,
      capture: { start: captureStart, end: capEnd, check: capCheck },
      hardware,
      backend: {
        requestedFeatures: flags,
        identified,
        identifiedBy,
        histogramDelta: hist ? hist.delta : null,
        evidence: ev ? { logging: ev.logging, lines: ev.lines, counts: ev.counts } : null,
        note: 'requestedFeatures são as flags PEDIDAS na linha de comando e NÃO provam o backend. identified vem dos histogramas do Chromium (amostras novas durante a coleta) ou, mais fraco, de palavras no log (RESENHA_LAB_LOG=1). null = não identificado. Nada disso foi validado num Electron real.',
      },
      environment: env,
      releases: await finish('finished'),
      manual: { gameFps: null, note: '' },
      events,
      samples,
      summary,
    };
    set({ phase: 'done', remainingSec: 0, report });
  } catch (err) {
    await finish('failed');
    set({ ...IDLE, ...keep(), phase: 'error', preset: preset.id, label, durationSec, error: `A coleta falhou: ${(err as Error).message}` });
  }
}

/** Flags `enable-features` pedidas ao Chromium pelo app (null fora do app). Só nomes de funcionalidades. */
async function readFlags(): Promise<string[] | null> {
  const info = (await desktop?.captureLab?.status().catch(() => null)) as { enableFeatures?: string[] } | null | undefined;
  return info?.enableFeatures ?? null;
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
  const desktopReset = await restoreLab();
  set({ ...IDLE, lastRelease: { labRestored: !useCaptureLab.getState().applied, desktopReset, timersCleared: true, captureOnlyStillActive: voice.captureOnlyActive, streamStillActive: !!voice.streamInfo.target, how: 'cancelled' } });
}

/** FPS que o operador observou no jogo (o Resenha não mede o FPS do jogo). null = não informado. */
export function setManual(gameFps: number | null, note: string) {
  const rep = useBench.getState().report;
  if (!rep) return;
  const v = gameFps !== null && Number.isFinite(gameFps) && gameFps >= 0 && gameFps <= 1000 ? Math.round(gameFps * 10) / 10 : null;
  set({ report: { ...rep, manual: { gameFps: v, note: note.slice(0, 300) } } });
}

/**
 * Nome do arquivo: preset, origem (MONITOR/JANELA/ABA), resolução e FPS que a captura REALMENTE pediu, e data/hora.
 * Ex.: resenha-capture-lab-CUSTOM-MONITOR-1080P30-2026-11-28T16-00-00.json. Sem títulos de janela nem dados pessoais.
 */
export function reportFilename(rep: BenchReport) {
  const start = rep.capture.start as { request?: CaptureRequest | null; kind?: string | null } | null;
  const kind = { monitor: 'MONITOR', window: 'JANELA', browser: 'ABA' }[start?.kind ?? ''];
  const req = start?.request;
  const res = req ? `${req.height ? `${req.height}P` : ''}${req.fps}` : '';
  const bad = rep.presetCheck.valid ? '' : '-INVALIDO';
  const parts = [rep.preset, kind, res].filter(Boolean).join('-');
  return `resenha-capture-lab-${parts}${bad}-${rep.startedAt.replace(/[:.]/g, '-').slice(0, 19)}.json`;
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

// leitura para o console e para os testes automáticos (mesmo padrão de __resenhaVoice)
(globalThis as { __resenhaBench?: unknown }).__resenhaBench = { start: (o: BenchOptions) => startBench(o), store: useBench };

export function dismissBench() {
  if (!run) set({ ...IDLE, ...keep() });
}
