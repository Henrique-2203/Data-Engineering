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
  /** alguma restrição veio do Capture Lab (true) ou é o padrão do preset de tela (false), por campo */
  overrides: { height: boolean; fps: boolean };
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

// ---------------------------------------------------------------------------------------------
// Os parâmetros declarados chegaram à captura? (funções PURAS)
// ---------------------------------------------------------------------------------------------

/** O que o experimento DECLARA usar na captura (null = padrão do preset de tela). */
export interface DeclaredCapture {
  height: number | null;
  fps: number | null;
}

/** Resumo da captura em andamento, o que a interface compara com os controles. */
export interface ActiveCapture {
  mode: 'stream' | 'capture-only';
  requestHeight: number | null;
  requestFps: number;
  overrides: { height: boolean; fps: boolean };
  grantedHeight: number | null;
  grantedFps: number | null;
  /** monitor | window | browser | null */
  kind: string | null;
  at: number;
}

const rounded = (n: number) => Math.round(n * 10) / 10;

/**
 * Divergência entre o que os controles declaram e a captura JÁ em andamento (que foi iniciada com outros parâmetros).
 * É a causa de "60 s de um experimento em 720p enquanto a captura continua em 1080p": as restrições só valem quando a
 * captura COMEÇA. Devolve a mensagem (para a interface) ou null se estiver coerente / não houver captura.
 */
export function captureMismatch(declared: DeclaredCapture, active: ActiveCapture | null): string | null {
  if (!active) return null;
  const parts: string[] = [];
  if (declared.height !== null ? declared.height !== active.requestHeight : active.overrides.height)
    parts.push(`resolução: o experimento declara ${declared.height !== null ? `${declared.height}p` : 'o padrão'}, mas a captura foi iniciada com ${active.requestHeight ?? '?'}p${active.overrides.height ? ' (do laboratório)' : ' (padrão)'}`);
  if (declared.fps !== null ? declared.fps !== active.requestFps : active.overrides.fps)
    parts.push(`FPS: o experimento declara ${declared.fps !== null ? declared.fps : 'o padrão'}, mas a captura foi iniciada com ${active.requestFps}${active.overrides.fps ? ' (do laboratório)' : ' (padrão)'}`);
  return parts.length ? `${parts.join('; ')}. As restrições só valem quando a captura COMEÇA: pare e inicie a captura de novo.` : null;
}

export interface CaptureParamCheck {
  /** falhas INTERNAS do Resenha: o declarado não é o que foi enviado à API (invalidam o relatório) */
  internal: string[];
  /** limitações do navegador: o que a API recebeu não é o que a faixa concedeu ou o que os quadros mostram (avisos) */
  browser: string[];
}

/**
 * Compara, na ordem do caminho: declarado → pedido enviado à API → concedido pela faixa (getSettings) → quadros reais.
 * Falha interna = o Resenha não enviou o que declarou. Limitação do navegador = enviou, mas o navegador entregou outra coisa.
 */
export function checkCaptureParams(
  declared: DeclaredCapture,
  start: { request: CaptureRequest | null; grantedHeight: number | null; grantedFps: number | null } | null,
  end: { request: CaptureRequest | null } | null,
  frames: { height: number | null; width: number | null },
): CaptureParamCheck {
  const internal: string[] = [];
  const browser: string[] = [];
  const req = start?.request ?? null;
  if (!req) return { internal, browser };
  if (end?.request && end.request.at !== req.at) internal.push('a captura foi reiniciada durante a coleta (parâmetros podem ter mudado no meio)');
  const wantH = declared.height;
  const wantF = declared.fps;
  if (wantH !== null && req.height !== wantH) internal.push(`resolução declarada ${wantH}p, mas a API recebeu ${req.height ?? 'o padrão'}p`);
  if (wantF !== null && req.fps !== wantF) internal.push(`FPS declarado ${wantF}, mas a API recebeu ${req.fps}`);
  if (wantH === null && req.overrides.height) internal.push(`o preset declara a resolução padrão, mas a captura pediu ${req.height}p do laboratório`);
  if (wantF === null && req.overrides.fps) internal.push(`o preset declara o FPS padrão, mas a captura pediu ${req.fps} do laboratório`);
  // do que a API recebeu para o que o navegador concedeu
  if (start && start.grantedFps !== null && Math.abs(start.grantedFps - req.fps) > 0.5) browser.push(`o navegador concedeu ${rounded(start.grantedFps)} FPS (a API recebeu ${req.fps})`);
  if (start && start.grantedHeight !== null && req.height !== null && start.grantedHeight !== req.height) browser.push(`o navegador concedeu ${start.grantedHeight}p (a API recebeu ${req.height}p)`);
  // do que a faixa concedeu para o que os quadros realmente têm
  if (frames.height !== null && start?.grantedHeight != null && frames.height !== start.grantedHeight) browser.push(`os quadros têm ${frames.height}p, diferente do que a faixa informou (${start.grantedHeight}p)`);
  return { internal, browser };
}
