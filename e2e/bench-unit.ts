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
  capture: { readFps: 60, timestampCadenceFps: 60, configuredFps: 60, width: 1920, height: 1080, intervalHist: null, arrivalHist: null, readWaitMs: null, procMs: null, track: null, fresh: true, kind: 'window', ...o.cap },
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
eq(summarize([]).fps, { captureRead: null, timestampCadence: null, encoded: null, sent: null, viewerShown: null }, 'coleta vazia: tudo null');
eq(summarize([]).dropped, { encoderBusy: null, layerBusy: null, netDrops: null }, 'coleta vazia: descartes null (não medido), não 0');
eq(summarize(samples).notes.length >= 4, true, 'o resumo avisa o que as médias de 1 s significam');
console.log(`OK: ${n} verificações do resumo do Capture Lab`);

// ---------------------------------------------------------------------------------------------
// Fase 2.2: presets, descrição da faixa, hardware, resultado nativo das prioridades
// ---------------------------------------------------------------------------------------------
import { PRESETS, checkPreset, dominantMode, presetById } from '../client/src/voice/benchPresets';
import { describeTrack, surfaceKind } from '../client/src/voice/captureInfo';
import { classifyImplementation, hardwareEvidence } from '../client/src/voice/hardware';
import { priorityByType } from '../client/src/voice/benchSummary';
import { LAB_DEFAULT } from '../client/src/voice/captureLab';

eq(PRESETS.map((p) => p.id), ['BASELINE', 'CAPTURE_ONLY', 'CAPTURE_CPU_NORMAL', 'CAPTURE_GPU_NORMAL', 'CAPTURE_CPU_GPU_NORMAL', 'TURBO_DEFAULT', 'TURBO_CPU_NORMAL', 'TURBO_GPU_NORMAL', 'TURBO_PREVIEW_OFF', 'WEBRTC_NORMAL', 'CUSTOM'], 'lista de presets pedida');
eq(presetById('CAPTURE_CPU_GPU_NORMAL') && [presetById('CAPTURE_CPU_GPU_NORMAL')!.cpu, presetById('CAPTURE_CPU_GPU_NORMAL')!.gpu], ['normal', 'normal'], 'cada preset configura CPU/GPU');
eq(presetById('TURBO_PREVIEW_OFF')!.preview, false, 'TURBO_PREVIEW_OFF desliga a prévia');
const okApp = { desktopLab: 'applied', cpuFailed: 0, gpuFailed: 0, mismatches: 0 };
const obs = (m: Record<string, number>) => ({ transports: m, samples: Object.values(m).reduce((a, b) => a + b, 0) });
const A = (o: Partial<typeof LAB_DEFAULT> = {}) => ({ ...LAB_DEFAULT, ...o });
eq(dominantMode(obs({ turbo: 60 })), 'turbo', 'modo dominante');
eq(dominantMode(obs({ turbo: 50, none: 10 })), 'mixed', 'sem 90% num modo = misto');
eq(dominantMode({ transports: {}, samples: 0 }), null, 'sem amostras: null');
// o caso do operador: nome CPU_NORMAL com CPU elevada, nome GPU_NORMAL com tudo normal — agora é detectado
eq(checkPreset(presetById('CAPTURE_CPU_NORMAL'), A({ cpuPriority: 'elevated', gpuPriority: 'normal' }), obs({ 'capture-only': 60 }), okApp).valid, false, 'CAPTURE_CPU_NORMAL com CPU elevada NÃO é válido');
eq(checkPreset(presetById('CAPTURE_GPU_NORMAL'), A({ cpuPriority: 'normal', gpuPriority: 'normal' }), obs({ 'capture-only': 60 }), okApp).valid, false, 'CAPTURE_GPU_NORMAL com a CPU também normal NÃO é válido');
eq(checkPreset(presetById('CAPTURE_CPU_GPU_NORMAL'), A({ cpuPriority: 'normal', gpuPriority: 'normal' }), obs({ 'capture-only': 60 }), okApp).valid, true, 'CAPTURE_CPU_GPU_NORMAL com os dois normais é válido');
eq(checkPreset(presetById('TURBO_DEFAULT'), A(), obs({ 'capture-only': 60 }), okApp).reasons[0], 'modo observado "capture-only" ≠ esperado "turbo"', 'o bug do relatório: TURBO_DEFAULT observado como capture-only é inválido');
eq(checkPreset(presetById('TURBO_DEFAULT'), A(), obs({ turbo: 60 }), okApp).valid, true, 'TURBO_DEFAULT com turbo observado é válido');
eq(checkPreset(presetById('BASELINE'), A(), obs({ none: 60 }), okApp).valid, true, 'BASELINE sem captura é válido');
eq(checkPreset(presetById('BASELINE'), A(), obs({ turbo: 60 }), okApp).valid, false, 'BASELINE com transmissão não é BASELINE');
eq(checkPreset(presetById('WEBRTC_NORMAL'), A(), obs({ turbo: 60 }), okApp).valid, false, 'WEBRTC_NORMAL observado como turbo é inválido');
eq(checkPreset(presetById('TURBO_PREVIEW_OFF'), A({ preview: true }), obs({ turbo: 60 }), okApp).valid, false, 'prévia ligada não é TURBO_PREVIEW_OFF');
eq(checkPreset(presetById('TURBO_CPU_NORMAL'), A({ cpuPriority: 'normal' }), obs({ turbo: 60 }), { ...okApp, desktopLab: 'not-desktop' }).valid, false, 'prioridade pedida mas o app não aplicou: inválido');
eq(checkPreset(presetById('TURBO_CPU_NORMAL'), A({ cpuPriority: 'normal' }), obs({ turbo: 60 }), okApp).valid, true, 'prioridade aplicada pelo app: válido');
eq(checkPreset(presetById('TURBO_DEFAULT'), A({ captureFps: 30 }), obs({ turbo: 60 }), okApp).valid, false, 'FPS/resolução pedidos diferentes só valem em CUSTOM');
eq(checkPreset(presetById('CUSTOM'), A({ captureFps: 30, cpuPriority: 'normal' }), obs({ turbo: 30, none: 30 }), { ...okApp, desktopLab: 'not-desktop' }).valid, true, 'CUSTOM registra o que foi e é sempre "válido" como CUSTOM');
const warn = checkPreset(presetById('TURBO_GPU_NORMAL'), A({ gpuPriority: 'normal' }), obs({ turbo: 60 }), { ...okApp, gpuFailed: 2, mismatches: 1 });
eq([warn.valid, warn.warnings.length], [true, 2], 'falhas parciais de prioridade viram aviso, não invalidam');
eq(checkPreset(null, A(), obs({ turbo: 1 }), okApp).valid, false, 'preset desconhecido é inválido');

// ---- descrição da faixa: só campos conhecidos, nada de ids/títulos ----
const fakeTrack = (extra: Record<string, unknown> = {}) => ({
  readyState: 'live' as const,
  muted: false,
  enabled: true,
  contentHint: 'motion',
  getSettings: () => ({ width: 1920, height: 1080, frameRate: 60, aspectRatio: 1.7777, displaySurface: 'monitor', cursor: 'always', deviceId: 'screen:1:0', groupId: 'g', label: 'Título Secreto da Janela', ...extra }),
  getConstraints: () => ({ frameRate: { ideal: 60, max: 60 }, width: { ideal: 1920 }, height: 1080, deviceId: 'x' }),
  getCapabilities: () => ({ width: { min: 1, max: 3840 }, height: { min: 1, max: 2160 }, frameRate: { min: 1, max: 120 }, deviceId: 'y' }),
});
const d1 = describeTrack(fakeTrack() as never)!;
eq(d1.settings, { width: 1920, height: 1080, frameRate: 60, aspectRatio: 1.7777, displaySurface: 'monitor', cursor: 'always', resizeMode: null }, 'settings filtradas (resizeMode ausente = null)');
eq(d1.constraints, { width: 1920, height: 1080, frameRate: 60 }, 'constraints reduzidas ao número mais informativo');
eq(d1.capabilities, { width: { min: 1, max: 3840 }, height: { min: 1, max: 2160 }, frameRate: { min: 1, max: 120 } }, 'capabilities só min/max');
eq(/deviceId|groupId|Secreto|screen:1/.test(JSON.stringify(d1)), false, 'nada de deviceId, groupId, label/título da janela');
eq(describeTrack(null), null, 'sem faixa: null');
eq(describeTrack({ ...fakeTrack(), getCapabilities: undefined, getConstraints: () => { throw new Error('x'); } } as never)!.capabilities, null, 'API ausente/que lança: null, nunca erro');
eq(describeTrack(fakeTrack({ frameRate: undefined, displaySurface: undefined }) as never)!.settings!.frameRate, null, 'campo ausente = null (não 0)');
eq(surfaceKind(d1, null), { kind: 'monitor', from: 'track' }, 'tipo da origem pela faixa');
eq(surfaceKind(describeTrack(fakeTrack({ displaySurface: undefined }) as never), 'window'), { kind: 'window', from: 'desktop' }, 'sem displaySurface (Electron), o app informa o tipo');
eq(surfaceKind(describeTrack(fakeTrack({ displaySurface: undefined }) as never), null), { kind: null, from: null }, 'sem nenhuma informação: null');

// ---- hardware: pedido x suportado x usado ----
eq(hardwareEvidence({ transport: 'turbo', turboHardware: null, featureVideoEncode: 'enabled' }).used, 'unknown', 'Turbo com hardware pedido: uso NUNCA é confirmado');
eq(hardwareEvidence({ transport: 'turbo', turboHardware: null, featureVideoEncode: 'enabled' }).supported, 'gpu-feature-enabled', 'suporte vem do status das funções de GPU, e é só suporte');
eq(hardwareEvidence({ transport: 'turbo', turboHardware: false }).used, 'software', 'software pedido = software confirmado');
eq(hardwareEvidence({ transport: 'webrtc', turboHardware: null, webrtcImplementation: 'MediaFoundationVideoEncodeAccelerator' }).used, 'hardware', 'WebRTC com encoder de hardware informado');
eq(hardwareEvidence({ transport: 'webrtc', turboHardware: null, webrtcImplementation: 'OpenH264' }).used, 'software', 'WebRTC com OpenH264 = software');
eq(hardwareEvidence({ transport: 'webrtc', turboHardware: null, webrtcImplementation: 'EstranhoDesconhecido' }).used, 'unknown', 'implementação desconhecida = unknown');
eq(hardwareEvidence({ transport: 'webrtc', turboHardware: null, webrtcPowerEfficient: true }).used, 'hardware', 'powerEfficientEncoder=true indica hardware');
eq(hardwareEvidence({ transport: 'webrtc', turboHardware: null }).used, 'unknown', 'sem informação do WebRTC: unknown');
eq(hardwareEvidence({ transport: 'capture-only', turboHardware: null }).requested, null, 'captura isolada não codifica');
eq(classifyImplementation(null), 'unknown', 'sem nome: unknown');

// ---- resultado nativo das prioridades por tipo de processo ----
const pr = {
  at: 1, mode: 'stream', lab: null, cpuApplied: 4, cpuFailed: 0, gpuApplied: 2, gpuFailed: 2, cpuMismatch: 0, gpuMismatch: 2,
  processes: [
    { type: 'GPU', cpu: 'above_normal', cpuOk: true, cpuActual: 'above_normal', cpuMatch: true, gpu: 'high', gpuOk: true, gpuActual: 'high', gpuMatch: true },
    { type: 'Tab', cpu: 'above_normal', cpuOk: true, cpuActual: 'above_normal', cpuMatch: true, gpu: 'high', gpuOk: false, gpuActual: 'normal', gpuMatch: false },
    { type: 'Tab', cpu: 'above_normal', cpuOk: true, cpuActual: null, cpuMatch: null, gpu: 'high', gpuOk: false, gpuActual: null, gpuMatch: null },
  ],
};
const by = priorityByType(pr as never)!;
eq(by.find((x) => x.type === 'Tab'), { type: 'Tab', processes: 2, cpuAppliedOk: 2, cpuFailed: 0, cpuMatchesRead: 1, gpuAppliedOk: 0, gpuFailed: 2, gpuMatchesRead: 0 }, 'Tab: GPU falhou nos dois e a leitura de volta confirma que não vale');
eq(by.find((x) => x.type === 'GPU')!.gpuAppliedOk, 1, 'GPU: aplicou');
eq(priorityByType(null), null, 'fora do app: null');
import { backendFromHistograms } from '../client/src/voice/backendEvidence';
const HW = 'WebRTC.DesktopCapture.Win.';
eq(backendFromHistograms({}, { [`${HW}WgcCapturerFrameTime`]: { samples: 900, mean: 3 }, [`${HW}DirectXCapturerFrameTime`]: { samples: 20, mean: 2 } }).backend, 'wgc', 'cliente: WGC domina (≥95%)');
eq(backendFromHistograms({}, { [`${HW}WgcCapturerFrameTime`]: { samples: 50, mean: 3 }, [`${HW}DirectXCapturerFrameTime`]: { samples: 50, mean: 2 } }).backend, 'mixed', 'cliente: sem dominante = misto');
eq(backendFromHistograms(null, undefined), { backend: null, delta: { wgc: 0, dxgi: 0, gdi: 0 }, readable: false }, 'cliente: sem leitura = não identificado');
// ---------------------------------------------------------------------------------------------
// Fase 2.2.1: parâmetros declarados x enviados à API x concedidos x quadros
// ---------------------------------------------------------------------------------------------
import { type ActiveCapture, type CaptureRequest, captureMismatch, checkCaptureParams } from '../client/src/voice/captureInfo';
const req = (o: Partial<CaptureRequest> = {}): CaptureRequest => ({ width: 1920, height: 1080, fps: 60, constraints: {}, mode: 'capture-only', at: 1000, overrides: { height: false, fps: false }, ...o });
const act = (o: Partial<ActiveCapture> = {}): ActiveCapture => ({ mode: 'capture-only', requestHeight: 1080, requestFps: 60, overrides: { height: false, fps: false }, grantedHeight: 1080, grantedFps: 60, kind: 'monitor', at: 1000, ...o });
// o caso do operador: painel em 1080p30 (ou 720p), captura iniciada com o padrão 1080p60
eq(captureMismatch({ height: 1080, fps: 30 }, act())?.includes('FPS: o experimento declara 30, mas a captura foi iniciada com 60'), true, 'FPS declarado 30 x captura em 60: divergência apontada');
eq(captureMismatch({ height: 720, fps: 60 }, act())?.includes('resolução: o experimento declara 720p, mas a captura foi iniciada com 1080p'), true, '720p declarado x captura em 1080p: divergência apontada');
eq(captureMismatch({ height: 720, fps: 60 }, act())?.includes('FPS'), false, 'só o campo que diverge é citado');
eq(captureMismatch({ height: 720, fps: 60 }, act())?.endsWith('pare e inicie a captura de novo.'), true, 'a mensagem diz o que fazer');
eq(captureMismatch({ height: 1080, fps: 60 }, act({ overrides: { height: true, fps: true } })), null, 'declarado igual ao pedido: ok');
eq(captureMismatch({ height: null, fps: null }, act()), null, 'declara o padrão e a captura usa o padrão: ok');
eq(captureMismatch({ height: null, fps: null }, act({ requestHeight: 720, overrides: { height: true, fps: false } }))?.includes('declara o padrão'), true, 'declara o padrão mas a captura usou 720p do laboratório: divergência');
eq(captureMismatch({ height: 720, fps: 30 }, null), null, 'sem captura em andamento não há divergência');
// declarado -> API -> faixa -> quadros
const okStart = { request: req({ height: 1080, fps: 30, overrides: { height: true, fps: true } }), grantedHeight: 1080, grantedFps: 30 };
eq(checkCaptureParams({ height: 1080, fps: 30 }, okStart, { request: okStart.request }, { height: 1080, width: 1920 }), { internal: [], browser: [] }, 'tudo coerente: sem falhas nem avisos');
eq(checkCaptureParams({ height: 1080, fps: 30 }, { request: req(), grantedHeight: 1080, grantedFps: 60 }, null, { height: 1080, width: 1920 }).internal, ['FPS declarado 30, mas a API recebeu 60'], 'FPS declarado 30 mas a API recebeu 60: FALHA INTERNA');
eq(checkCaptureParams({ height: 720, fps: 60 }, { request: req(), grantedHeight: 1080, grantedFps: 60 }, null, { height: 1080, width: 1920 }).internal[0], 'resolução declarada 720p, mas a API recebeu 1080p', '720p declarado mas a API recebeu 1080p: FALHA INTERNA');
eq(checkCaptureParams({ height: null, fps: null }, { request: req({ height: 720, overrides: { height: true, fps: false } }), grantedHeight: 720, grantedFps: 60 }, null, { height: 720, width: 1280 }).internal.length, 1, 'declara o padrão mas a captura pediu 720p do laboratório: falha interna');
// limitações do navegador: enviou o declarado, o navegador entregou outra coisa
const lim = checkCaptureParams({ height: 1080, fps: 30 }, { request: okStart.request, grantedHeight: 720, grantedFps: 30 }, null, { height: 720, width: 1280 });
eq([lim.internal.length, lim.browser.length], [0, 1], 'navegador concedeu 720p ao pedido de 1080p: aviso, NÃO falha interna');
eq(checkCaptureParams({ height: 1080, fps: 30 }, { request: okStart.request, grantedHeight: 1080, grantedFps: 25 }, null, { height: 1080, width: 1920 }).browser[0], 'o navegador concedeu 25 FPS (a API recebeu 30)', 'FPS concedido diferente do enviado: limitação do navegador');
eq(checkCaptureParams({ height: 1080, fps: 30 }, { request: okStart.request, grantedHeight: 1080, grantedFps: 30 }, null, { height: 900, width: 1600 }).browser[0], 'os quadros têm 900p, diferente do que a faixa informou (1080p)', 'quadros diferentes da faixa: limitação do navegador');
eq(checkCaptureParams({ height: 1080, fps: 30 }, okStart, { request: { ...okStart.request, at: 2000 } }, { height: 1080, width: 1920 }).internal[0], 'a captura foi reiniciada durante a coleta (parâmetros podem ter mudado no meio)', 'captura reiniciada no meio: falha interna');
eq(checkCaptureParams({ height: 1080, fps: 30 }, null, null, { height: null, width: null }), { internal: [], browser: [] }, 'sem captura: nada a comparar');
eq(checkCaptureParams({ height: null, fps: null }, { request: req(), grantedHeight: null, grantedFps: null }, null, { height: null, width: null }), { internal: [], browser: [] }, 'faixa sem getSettings: nunca vira acusação (null)');
// presets: falha interna invalida mesmo com tudo mais certo; navegador só avisa; CUSTOM também é validado
const capBad = checkCaptureParams({ height: 1080, fps: 30 }, { request: req(), grantedHeight: 1080, grantedFps: 60 }, null, { height: 1080, width: 1920 });
eq(checkPreset(presetById('CUSTOM'), A({ captureFps: 30, captureHeight: 1080 }), obs({ 'capture-only': 60 }), okApp, capBad).valid, false, 'CUSTOM com falha interna de captura é INVÁLIDO (antes ficava válido)');
eq(checkPreset(presetById('CUSTOM'), A({ captureFps: 30, captureHeight: 1080 }), obs({ 'capture-only': 60 }), okApp, lim).valid, true, 'CUSTOM com só limitação do navegador segue válido');
eq(checkPreset(presetById('CUSTOM'), A({ captureFps: 30, captureHeight: 1080 }), obs({ 'capture-only': 60 }), okApp, lim).warnings.some((w) => w.startsWith('limitação do navegador')), true, '...com aviso de limitação');
eq(checkPreset(presetById('CAPTURE_ONLY'), A(), obs({ 'capture-only': 60 }), okApp, capBad).reasons.some((r) => r.startsWith('captura:')), true, 'presets comuns também invalidam por falha interna de captura');
console.log(`OK: ${n} verificações (resumo, presets, faixa, hardware, prioridades, parâmetros de captura)`);
