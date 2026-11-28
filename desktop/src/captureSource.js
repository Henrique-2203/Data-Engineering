'use strict';
/**
 * O que o app sabe da origem de captura escolhida no seletor e do sistema. Funções PURAS (sem Electron): testáveis em Node.
 * Nunca sai título de janela, nome de programa, nome do monitor nem id de dispositivo: só tipo e números.
 */

/** 'screen:<n>:0' -> monitor; 'window:<n>:0' -> janela; qualquer outra coisa -> null. */
function sourceKind(id) {
  if (typeof id !== 'string') return null;
  if (id.startsWith('screen:')) return 'monitor';
  if (id.startsWith('window:')) return 'window';
  return null;
}

/** Taxa de atualização (Hz) do monitor da origem. Só para monitor: uma janela pode estar em qualquer tela (null). */
function refreshForSource(source, displays) {
  if (sourceKind(source?.id) !== 'monitor') return null;
  const want = String(source.display_id ?? '');
  const d = displays.find((x) => String(x.id) === want) ?? (displays.length === 1 ? displays[0] : null);
  return d && typeof d.displayFrequency === 'number' && d.displayFrequency > 0 ? d.displayFrequency : null;
}

/** Monitores sem nome: só tamanho, escala e taxa de atualização. */
function describeDisplays(displays) {
  return displays.map((d) => ({
    width: d.size?.width ?? null,
    height: d.size?.height ?? null,
    scaleFactor: d.scaleFactor ?? null,
    refreshHz: typeof d.displayFrequency === 'number' && d.displayFrequency > 0 ? d.displayFrequency : null,
    primary: !!d.primary,
  }));
}

/** Dispositivo de GPU ativo (ids numéricos e versão do driver; sem nome de máquina). null se não informado. */
function activeGpu(info) {
  const list = Array.isArray(info?.gpuDevice) ? info.gpuDevice : [];
  const d = list.find((x) => x.active) ?? list[0];
  if (!d) return null;
  return {
    vendorId: typeof d.vendorId === 'number' ? d.vendorId : null,
    deviceId: typeof d.deviceId === 'number' ? d.deviceId : null,
    driverVersion: typeof d.driverVersion === 'string' ? d.driverVersion.slice(0, 40) : null,
    driverVendor: typeof d.driverVendor === 'string' ? d.driverVendor.slice(0, 40) : null,
    deviceCount: list.length,
  };
}

/** Só valores de texto curtos do status das funções de GPU (ex.: video_encode: 'enabled'). */
function featureStatus(status) {
  const out = {};
  for (const [k, v] of Object.entries(status ?? {})) if (typeof v === 'string' && /^[a-z0-9_]{1,40}$/.test(k)) out[k] = v.slice(0, 40);
  return out;
}

/** Palavras que, se aparecerem no log do Chromium, são INDÍCIO do backend usado. Indício não é prova. */
const EVIDENCE = {
  wgc: /wgc|windows ?graphics ?capture|GraphicsCapture/i,
  dxgi: /dxgi.?(duplicat|output)|desktop ?duplication/i,
  gdi: /screen_capturer_win_gdi|ScreenCapturerWinGdi|\bGDI\b.*capt/i,
  mediaFoundation: /MediaFoundation.*(encod|MFT)|MFT.*encod/i,
  d3d11: /D3D11/i,
};

/** Conta linhas do log por palavra de indício. NUNCA devolve o conteúdo das linhas. */
function logEvidence(text) {
  const counts = Object.fromEntries(Object.keys(EVIDENCE).map((k) => [k, 0]));
  let lines = 0;
  for (const line of String(text).split(/\r?\n/)) {
    if (!line) continue;
    lines++;
    for (const [k, re] of Object.entries(EVIDENCE)) if (re.test(line)) counts[k]++;
  }
  return { lines, counts };
}

/**
 * Histogramas internos do Chromium que SÓ recebem amostras quando o capturador correspondente está rodando
 * (nomes confirmados no binário do Electron 44.9.0 para Windows). São acumulados desde que o app abriu: por isso o
 * backend é inferido pela DIFERENÇA entre antes e depois da coleta.
 */
const BACKEND_HISTOGRAMS = {
  wgc: ['WebRTC.DesktopCapture.Win.WgcCapturerFrameTime'],
  dxgi: ['WebRTC.DesktopCapture.Win.DirectXCapturerFrameTime'],
  gdi: ['WebRTC.DesktopCapture.Win.ScreenGdiCapturerFrameTime', 'WebRTC.DesktopCapture.Win.WindowGdiCapturerFrameTime'],
};
const HISTOGRAM_NAMES = [...Object.values(BACKEND_HISTOGRAMS).flat(), 'WebRTC.DesktopCapture.Win.DesktopCapturerImpl', 'Media.VideoCaptureManager.DesktopCaptureImplementationAndType', 'WebRTC.DesktopCapture.FrameRate.Screen', 'WebRTC.DesktopCapture.FrameRate.Window', 'WebRTC.DesktopCapture.RefreshRate.Screen', 'WebRTC.DesktopCapture.RefreshRate.Window'];

/**
 * Lê o texto de chrome://histograms e devolve { nome: { samples, mean } } só dos histogramas de captura que nos interessam.
 * Formato esperado por linha de cabeçalho: "Histogram: <nome> recorded <N> samples, mean = <m> ...". Nunca devolve o texto.
 * NÃO verificado num Electron real: se o formato for outro, devolve {} (e o backend fica "não identificado").
 */
function parseHistograms(text) {
  const out = {};
  const re = /Histogram:\s+([A-Za-z0-9_.]+)\s+recorded\s+(\d+)\s+samples?(?:,\s*mean\s*=\s*(-?[\d.]+))?/g;
  let m;
  while ((m = re.exec(String(text)))) {
    if (!HISTOGRAM_NAMES.includes(m[1])) continue;
    out[m[1]] = { samples: Number(m[2]), mean: m[3] !== undefined ? Number(m[3]) : null };
  }
  return out;
}

/**
 * Qual capturador trabalhou ENTRE as duas leituras? Só afirma quando uma família teve amostras novas e as outras não.
 * Não é prova absoluta (histogramas são agregados), mas é evidência do que rodou, não do que foi pedido.
 */
function backendFromHistograms(before, after) {
  const delta = {};
  for (const [family, names] of Object.entries(BACKEND_HISTOGRAMS)) {
    let d = 0;
    for (const n of names) d += Math.max(0, (after?.[n]?.samples ?? 0) - (before?.[n]?.samples ?? 0));
    delta[family] = d;
  }
  const total = Object.values(delta).reduce((a, b) => a + b, 0);
  const top = Object.entries(delta).sort((a, b) => b[1] - a[1])[0];
  const seen = Object.keys(after ?? {}).length > 0;
  // um capturador "domina" quando tem 95% ou mais das amostras novas (outro pode registrar poucas na inicialização)
  const backend = total === 0 ? null : top[1] / total >= 0.95 ? top[0] : 'mixed';
  return { backend, delta, readable: seen };
}

module.exports = { parseHistograms, backendFromHistograms, HISTOGRAM_NAMES, sourceKind, refreshForSource, describeDisplays, activeGpu, featureStatus, logEvidence };
