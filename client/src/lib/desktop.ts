/** Recursos que existem só dentro do app de desktop (ver desktop/src/preload.js). */

export type DesktopUpdate =
  | { state: 'checking' | 'none' | 'dev' }
  | { state: 'downloading'; version?: string; percent?: number }
  | { state: 'ready'; version: string }
  | { state: 'error'; message?: string };

export interface OverlaySettings {
  enabled: boolean;
  position: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
  onlySpeaking: boolean;
  opacity: number;
  /** 'game' = só com um jogo aberto; 'always' = sempre em call (fora da janela do Resenha) */
  showWhen?: 'game' | 'always';
}

export interface OverlayState {
  inCall: boolean;
  channel: string;
  people: { id: string; name: string; color: string; avatar: string | null; speaking: boolean; muted: boolean; deafened: boolean; streaming: boolean; me: boolean }[];
}

export interface DesktopSettings {
  closeToTray: boolean;
  openAtLogin: boolean;
  /** só existe a partir do app 0.3.0 */
  overlay?: OverlaySettings;
  /** só existe a partir do app 0.3.4: com um jogo aberto, o Resenha fica atrás do jogo no processador */
  gamePriority?: boolean;
  /** só existe a partir do app 0.3.7: ícone do app escolhido */
  appIconId?: string;
  version: string;
  platform: string;
  update: DesktopUpdate;
}

/** O que o app informa sobre si e o sistema (modo laboratório). Sem nomes de máquina, usuário, monitor ou janela. */
export interface DesktopLabStatus {
  enabled: boolean;
  cpuPriority?: string;
  gpuPriority?: string;
  active?: boolean;
  versions?: { electron?: string; chrome?: string };
  logicalCores?: number;
  totalMemMb?: number;
  system?: { platform: string; release: string; version: string | null; arch: string };
  displays?: { width: number | null; height: number | null; scaleFactor: number | null; refreshHz: number | null; primary: boolean }[];
  gpu?: { active: { vendorId: number | null; deviceId: number | null; driverVersion: string | null; driverVendor: string | null; deviceCount: number } | null; features: Record<string, string> };
  priority?: unknown;
  streaming?: boolean;
  logging?: boolean;
  enableFeatures?: string[];
}

/** Amostra de desempenho do app (só tipos dos processos do próprio Resenha; nulls = não medido). */
export interface DesktopLabSample {
  resenhaCpuPct: number | null;
  resenhaCpuPctOfTotal: number | null;
  totalCpuPct: number | null;
  resenhaMemMb: number | null;
  processCount: number;
  processTypes: string[];
  window: { focused: boolean; minimized: boolean; visible: boolean } | null;
  priority: { at: number; mode: string; lab: unknown; cpuApplied: number; cpuFailed: number; gpuApplied: number; gpuFailed: number; cpuMismatch: number | null; gpuMismatch: number | null; processes: { type: string; cpu: string; cpuOk: boolean; cpuActual: string | null; cpuMatch: boolean | null; gpu: string; gpuOk: boolean | null; gpuActual: string | null; gpuMatch: boolean | null }[] } | null;
  gpuUtilPct: number | null;
}

export type GlobalKeyEvent = { type: 'ptt-down' | 'ptt-up' | 'toggle-mute' | 'toggle-deafen' };

interface DesktopBridge {
  platform: string;
  setGlobalKeys(keys: { ptt: string | null }): void;
  /** a partir do app 0.3.5: prioridade de processador e placa de vídeo para a transmissão */
  setStreaming?(on: boolean): void;
  onGlobalKey(cb: (e: GlobalKeyEvent) => void): () => void;
  setTrayState(state: { muted: boolean; deafened: boolean; inCall: boolean }): void;
  onTrayAction(cb: (action: 'toggle-mute' | 'toggle-deafen' | 'leave-call') => void): () => void;
  getSettings(): Promise<DesktopSettings>;
  setSettings(patch: Partial<Pick<DesktopSettings, 'closeToTray' | 'openAtLogin' | 'gamePriority'>> & { overlay?: Partial<OverlaySettings> }): Promise<DesktopSettings>;
  checkForUpdates(): Promise<DesktopUpdate>;
  installUpdate(): void;
  onUpdate(cb: (u: DesktopUpdate) => void): () => void;
  /** existem a partir do app 0.2.0 */
  onActivity?(cb: (a: { name: string | null }) => void): () => void;
  getActivity?(): Promise<{ name: string | null }>;
  /** música tocando no Spotify do PC (app 0.3.6+) */
  onMusic?(cb: (m: { track: string; artist: string } | null) => void): () => void;
  getMusic?(): Promise<{ track: string; artist: string } | null>;
  /** troca o ícone do app: janela, bandeja e atalhos (app 0.3.7+) */
  setAppIcon?(id: string, png: string): Promise<{ ok: boolean; shortcuts?: number; error?: string }>;
  /** existem a partir do app 0.3.0 (overlay no jogo) */
  setOverlayState?(state: OverlayState): void;
  overlayEvent?(event: { type: 'sound'; id: string; name: string; sound: string; emoji: string | null }): void;
  /** Capture Lab: experimentos locais de prioridade e medição. Só no app aberto em modo laboratório (RESENHA_LAB=1). */
  captureLab?: {
    status(): Promise<DesktopLabStatus>;
    set(patch: { cpuPriority?: 'elevated' | 'normal'; gpuPriority?: 'elevated' | 'normal' }): Promise<{ ok: boolean; error?: string }>;
    reset(): Promise<{ ok: boolean; error?: string }>;
    sample(): Promise<DesktopLabSample | null>;
    /** tipo (monitor/janela) e taxa de atualização da origem escolhida no seletor (sem título nem ids) */
    captureInfo(): Promise<{ type: string | null; refreshHz: number | null } | null>;
    /** histogramas de captura do Chromium: { nome: { samples, mean } }; null = indisponível */
    histograms(): Promise<Record<string, { samples: number; mean: number | null }> | null>;
    /** indícios do backend no log do Chromium (só contagens; exige RESENHA_LAB_LOG=1) */
    logEvidence(): Promise<{ logging: boolean; bytes?: number; lines: number; counts: Record<string, number> | null } | null>;
  };
  /** som do PC na transmissão sem o próprio Resenha (app 0.3.9+) */
  sysAudio?: {
    status(): Promise<{ active: boolean; lastError: string | null }>;
    onData(cb: (chunk: Uint8Array) => void): () => void;
    stop(): void;
  };
}

export const desktop: DesktopBridge | null =
  typeof window !== 'undefined' ? ((window as unknown as { resenhaDesktop?: DesktopBridge }).resenhaDesktop ?? null) : null;

export const isDesktop = !!desktop;

/** Onde baixar o app (página de versões públicas). */
export const DESKTOP_DOWNLOAD_URL = 'https://github.com/Henrique-2203/Data-Engineering/releases/latest';
