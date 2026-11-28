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

module.exports = { sourceKind, refreshForSource, describeDisplays, activeGpu, featureStatus, logEvidence };
