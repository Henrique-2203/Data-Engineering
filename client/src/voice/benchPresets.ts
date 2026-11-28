/**
 * Presets do Capture Lab. Cada preset define o MODO esperado e a configuração dos controles; o relatório só é
 * apresentado como aquele preset se o que foi APLICADO e o que foi OBSERVADO corresponderem. Funções puras.
 */
import type { LabConfig } from './captureLab';
import type { CaptureParamCheck } from './captureInfo';

export type ExpectedMode = 'none' | 'capture-only' | 'turbo' | 'webrtc' | 'any';
export interface BenchPreset {
  id: string;
  mode: ExpectedMode;
  cpu: LabConfig['cpuPriority'];
  gpu: LabConfig['gpuPriority'];
  preview: boolean;
  /** o que o operador precisa fazer antes de iniciar */
  help: string;
}

const P = (id: string, mode: ExpectedMode, cpu: LabConfig['cpuPriority'], gpu: LabConfig['gpuPriority'], preview: boolean, help: string): BenchPreset => ({ id, mode, cpu, gpu, preview, help });

export const PRESETS: readonly BenchPreset[] = [
  P('BASELINE', 'none', 'elevated', 'elevated', true, 'Sem captura e sem transmissão: só CPU, memória e estado do app.'),
  P('CAPTURE_ONLY', 'capture-only', 'elevated', 'elevated', true, 'Inicie a captura isolada antes. Prioridades como sempre.'),
  P('CAPTURE_CPU_NORMAL', 'capture-only', 'normal', 'elevated', true, 'Captura isolada, CPU normal e GPU elevada.'),
  P('CAPTURE_GPU_NORMAL', 'capture-only', 'elevated', 'normal', true, 'Captura isolada, CPU elevada e GPU normal.'),
  P('CAPTURE_CPU_GPU_NORMAL', 'capture-only', 'normal', 'normal', true, 'Captura isolada, CPU e GPU normais.'),
  P('TURBO_DEFAULT', 'turbo', 'elevated', 'elevated', true, 'Transmita com o Turbo e alguém assistindo. Tudo como sempre.'),
  P('TURBO_CPU_NORMAL', 'turbo', 'normal', 'elevated', true, 'Turbo com alguém assistindo, CPU normal.'),
  P('TURBO_GPU_NORMAL', 'turbo', 'elevated', 'normal', true, 'Turbo com alguém assistindo, GPU normal.'),
  P('TURBO_PREVIEW_OFF', 'turbo', 'elevated', 'elevated', false, 'Turbo com alguém assistindo, prévia local desligada.'),
  P('WEBRTC_NORMAL', 'webrtc', 'elevated', 'elevated', true, 'Desligue o Turbo (Configurações → Voz e vídeo) e transmita com alguém assistindo.'),
  P('CUSTOM', 'any', 'elevated', 'elevated', true, 'Livre: o relatório registra exatamente o que foi aplicado e observado.'),
];
export const presetById = (id: string) => PRESETS.find((p) => p.id === id) ?? null;

export interface ObservedMode {
  /** quantas amostras tiveram cada transporte ('turbo', 'webrtc', 'capture-only', 'none', 'mixed', 'conflict', ...) */
  transports: Record<string, number>;
  samples: number;
}

export interface PriorityApplication {
  /** o app respondeu 'applied' ao pedido das prioridades? (browser sem app = 'not-desktop') */
  desktopLab: string | null;
  /** chamadas de prioridade que falharam (CPU/GPU) na última aplicação registrada pelo app */
  cpuFailed: number | null;
  gpuFailed: number | null;
  /** prioridades que o app conseguiu RELER depois de aplicar e que não batem com o pedido (null = não verificado) */
  mismatches: number | null;
}

export interface PresetCheck {
  /** o relatório corresponde ao preset escolhido? */
  valid: boolean;
  /** por que NÃO corresponde (vazio quando válido) */
  reasons: string[];
  /** avisos que não invalidam (ex.: prioridade aplicada só em parte) */
  warnings: string[];
  /** o modo que de fato dominou a coleta */
  observedMode: string | null;
}

/** Modo dominante: o transporte presente em pelo menos 90% das amostras; senão 'misto'. */
export function dominantMode(o: ObservedMode): string | null {
  if (!o.samples) return null;
  for (const [k, n] of Object.entries(o.transports)) if (n / o.samples >= 0.9) return k;
  return 'mixed';
}

/**
 * O relatório é do preset escolhido? Confere (1) o modo observado, (2) a configuração APLICADA e (3) se o app aplicou as
 * prioridades pedidas. Um preset de prioridade só é válido no app de desktop em modo laboratório.
 */
export function checkPreset(preset: BenchPreset | null, applied: LabConfig, observed: ObservedMode, prio: PriorityApplication, capture?: CaptureParamCheck): PresetCheck {
  const reasons: string[] = [];
  const warnings: string[] = [];
  const mode = dominantMode(observed);
  if (!preset) return { valid: false, reasons: ['preset desconhecido'], warnings, observedMode: mode };
  if (preset.id !== 'CUSTOM') {
    if (applied.cpuPriority !== preset.cpu) reasons.push(`CPU aplicada "${applied.cpuPriority}" ≠ preset "${preset.cpu}"`);
    if (applied.gpuPriority !== preset.gpu) reasons.push(`GPU aplicada "${applied.gpuPriority}" ≠ preset "${preset.gpu}"`);
    if (applied.preview !== preset.preview) reasons.push(`prévia ${applied.preview ? 'ligada' : 'desligada'} ≠ preset`);
    if (applied.captureHeight !== null || applied.captureFps !== null) reasons.push('resolução/FPS pedidos diferentes do padrão só valem no preset CUSTOM');
    if (preset.mode !== 'any') {
      const expected = preset.mode === 'none' ? 'none' : preset.mode;
      if (mode !== expected) reasons.push(`modo observado "${mode ?? 'sem amostras'}" ≠ esperado "${expected}"`);
    }
    // prioridade diferente do padrão só existe se o app aplicou de verdade
    const changesPriority = preset.cpu === 'normal' || preset.gpu === 'normal';
    if (changesPriority && prio.desktopLab !== 'applied') reasons.push(`as prioridades não foram aplicadas pelo app (resultado: ${prio.desktopLab ?? 'sem resposta'})`);
  }
  // parâmetros de captura: o que o experimento declara tem que ser o que foi ENVIADO à API (vale também para o CUSTOM).
  // Falha interna invalida; limitação do navegador (concedeu outra coisa) é aviso.
  for (const r of capture?.internal ?? []) reasons.push(`captura: ${r}`);
  for (const w of capture?.browser ?? []) warnings.push(`limitação do navegador: ${w}`);
  if ((prio.cpuFailed ?? 0) > 0) warnings.push(`${prio.cpuFailed} chamada(s) de prioridade de CPU falharam`);
  if ((prio.gpuFailed ?? 0) > 0) warnings.push(`${prio.gpuFailed} chamada(s) de prioridade de GPU falharam (a prioridade não vale para esses processos)`);
  if ((prio.mismatches ?? 0) > 0) warnings.push(`${prio.mismatches} processo(s) com prioridade lida diferente da pedida`);
  return { valid: reasons.length === 0, reasons, warnings, observedMode: mode };
}
