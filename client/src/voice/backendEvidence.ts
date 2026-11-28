/**
 * Qual capturador (WGC, DXGI ou GDI) trabalhou durante a coleta? Função PURA (espelha desktop/src/captureSource.js, que roda no
 * Electron; o cliente não importa o JavaScript do desktop). Só afirma com amostras NOVAS nos histogramas internos do Chromium.
 */
const BACKEND_HISTOGRAMS: Record<string, string[]> = {
  wgc: ['WebRTC.DesktopCapture.Win.WgcCapturerFrameTime'],
  dxgi: ['WebRTC.DesktopCapture.Win.DirectXCapturerFrameTime'],
  gdi: ['WebRTC.DesktopCapture.Win.ScreenGdiCapturerFrameTime', 'WebRTC.DesktopCapture.Win.WindowGdiCapturerFrameTime'],
};
type Hist = Record<string, { samples: number; mean: number | null }>;

export function backendFromHistograms(before: Hist | null | undefined, after: Hist | null | undefined) {
  const delta: Record<string, number> = {};
  for (const [family, names] of Object.entries(BACKEND_HISTOGRAMS)) {
    let d = 0;
    for (const n of names) d += Math.max(0, (after?.[n]?.samples ?? 0) - (before?.[n]?.samples ?? 0));
    delta[family] = d;
  }
  const total = Object.values(delta).reduce((a, b) => a + b, 0);
  const top = Object.entries(delta).sort((a, b) => b[1] - a[1])[0];
  // um capturador "domina" com 95% ou mais das amostras novas (outro pode registrar poucas na inicialização)
  const backend = total === 0 ? null : top[1] / total >= 0.95 ? top[0] : 'mixed';
  return { backend, delta, readable: Object.keys(after ?? {}).length > 0 };
}
