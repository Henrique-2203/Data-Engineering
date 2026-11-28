/**
 * Descrição segura da faixa de captura de tela (Capture Lab). Funções PURAS, testáveis em Node.
 *
 * Só entram campos numéricos/enumerados conhecidos. NUNCA: deviceId, groupId, label (podem trazer o título da
 * janela), nomes de arquivos, tokens. `null` = o navegador não informou.
 */

export interface CaptureRequest {
  /** o que o Resenha PEDIU ao navegador (não o que veio) */
  width: number | null;
  height: number | null;
  fps: number;
  /** restrições enviadas (ideal/max), só números */
  constraints: { frameRate?: { ideal?: number; max?: number }; width?: { ideal?: number; max?: number }; height?: { ideal?: number; max?: number } };
  mode: 'stream' | 'capture-only';
  /** relógio de parede (ms) de quando a captura foi pedida */
  at: number;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && /^[A-Za-z0-9_-]{1,24}$/.test(v) ? v : null);

/** Faixa/intervalo de um valor numérico (capabilities): só min/max numéricos. */
function range(v: unknown): { min: number | null; max: number | null } | null {
  if (!v || typeof v !== 'object') return null;
  const r = v as { min?: unknown; max?: unknown };
  return { min: num(r.min), max: num(r.max) };
}

export interface TrackInfo {
  readyState: string | null;
  muted: boolean | null;
  enabled: boolean | null;
  contentHint: string | null;
  /** getSettings() filtrado */
  settings: { width: number | null; height: number | null; frameRate: number | null; aspectRatio: number | null; displaySurface: string | null; cursor: string | null; resizeMode: string | null } | null;
  /** getConstraints() filtrado (ideal/max numéricos) */
  constraints: { width: number | null; height: number | null; frameRate: number | null } | null;
  /** getCapabilities() filtrado, quando o navegador implementa */
  capabilities: { width: { min: number | null; max: number | null } | null; height: { min: number | null; max: number | null } | null; frameRate: { min: number | null; max: number | null } | null } | null;
}

/** Um valor de constraint pode ser número ou {ideal,max,exact,min}: guarda o número mais informativo. */
function cnum(v: unknown): number | null {
  if (typeof v === 'number') return num(v);
  if (v && typeof v === 'object') {
    const o = v as { exact?: unknown; ideal?: unknown; max?: unknown };
    return num(o.exact) ?? num(o.ideal) ?? num(o.max);
  }
  return null;
}

type TrackLike = Pick<MediaStreamTrack, 'readyState' | 'muted' | 'enabled' | 'contentHint' | 'getSettings'> & Partial<Pick<MediaStreamTrack, 'getConstraints' | 'getCapabilities'>>;

export function describeTrack(track: TrackLike | null | undefined): TrackInfo | null {
  if (!track) return null;
  const safe = <T,>(f: (() => T) | undefined): T | null => {
    try {
      return f ? f() : null;
    } catch {
      return null;
    }
  };
  const s = safe(() => track.getSettings()) as Record<string, unknown> | null;
  const c = safe(() => track.getConstraints?.()) as Record<string, unknown> | null;
  const cap = safe(() => track.getCapabilities?.()) as Record<string, unknown> | null;
  return {
    readyState: str(track.readyState),
    muted: typeof track.muted === 'boolean' ? track.muted : null,
    enabled: typeof track.enabled === 'boolean' ? track.enabled : null,
    contentHint: str(track.contentHint) ?? (track.contentHint === '' ? '' : null),
    settings: s ? { width: num(s.width), height: num(s.height), frameRate: num(s.frameRate), aspectRatio: num(s.aspectRatio), displaySurface: str(s.displaySurface), cursor: str(s.cursor), resizeMode: str(s.resizeMode) } : null,
    constraints: c ? { width: cnum(c.width), height: cnum(c.height), frameRate: cnum(c.frameRate) } : null,
    capabilities: cap ? { width: range(cap.width), height: range(cap.height), frameRate: range(cap.frameRate) } : null,
  };
}

/**
 * Tipo da origem: monitor, janela ou aba. O navegador (displaySurface) é a fonte preferida; no app de desktop o
 * Electron costuma NÃO preencher displaySurface, então o app informa o tipo da origem escolhida no seletor.
 */
export function surfaceKind(info: TrackInfo | null, desktopKind: string | null): { kind: string | null; from: 'track' | 'desktop' | null } {
  const t = info?.settings?.displaySurface ?? null;
  if (t === 'monitor' || t === 'window' || t === 'browser') return { kind: t, from: 'track' };
  if (desktopKind === 'monitor' || desktopKind === 'window') return { kind: desktopKind, from: 'desktop' };
  return { kind: null, from: null };
}

/** Os valores pedidos chegaram à faixa? (compara PEDIDO x EFETIVO, sem afirmar nada além disso) */
export function requestVsActual(req: CaptureRequest | null, info: TrackInfo | null) {
  const s = info?.settings;
  if (!req || !s) return { fpsGranted: null, widthGranted: null, heightGranted: null };
  return {
    // frameRate informado pela faixa é o que o navegador ACEITOU; não é cadência medida
    fpsGranted: s.frameRate === null ? null : s.frameRate,
    widthGranted: s.width,
    heightGranted: s.height,
  };
}
