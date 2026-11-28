/**
 * Capture Lab (cliente): experimentos A/B da transmissão, SÓ neste aparelho, desligados por padrão.
 *
 * Nada aqui vai para o servidor nem para outros usuários. O estado fica só em memória (recarregar a página
 * volta ao comportamento de sempre; no app de desktop o Electron também zera as prioridades ao recarregar).
 * `LAB_DEFAULT` é exatamente o comportamento de produção.
 */
import { create } from 'zustand';
import { desktop, type DesktopLabStatus } from '../lib/desktop';
import type { ActiveCapture } from './captureInfo';

export type LabPriority = 'elevated' | 'normal';
export interface LabConfig {
  /** 'elevated' = comportamento atual (processos de captura/codificação acima do normal no processador) */
  cpuPriority: LabPriority;
  /** 'elevated' = comportamento atual (prioridade ALTA no agendador da placa de vídeo) */
  gpuPriority: LabPriority;
  /** mostrar a prévia local da própria transmissão */
  preview: boolean;
  /** comparação de captura: altura/FPS PEDIDOS no próximo início de captura (null = o que o preset de tela escolhe, como sempre) */
  captureHeight: 720 | 1080 | null;
  captureFps: 30 | 60 | null;
}
export const LAB_DEFAULT: LabConfig = { cpuPriority: 'elevated', gpuPriority: 'elevated', preview: true, captureHeight: null, captureFps: null };

/** O que o app de desktop respondeu ao aplicar as prioridades. */
export type DesktopLabResult = 'applied' | 'not-desktop' | 'lab-disabled' | 'refused' | 'error';

export type DesktopLabInfo = DesktopLabStatus;

interface LabState {
  /** o que está escolhido nos controles */
  selected: LabConfig;
  /** o experimento está valendo agora? (false = comportamento de sempre) */
  applied: boolean;
  desktopResult: DesktopLabResult | null;
  desktopInfo: DesktopLabInfo | null;
  /** captura isolada em andamento (nada é codificado nem enviado) */
  probeActive: boolean;
  /** a captura em andamento (transmissão OU captura isolada): o que foi pedido e o que a faixa concedeu; null = nenhuma */
  activeCapture: ActiveCapture | null;
}

export const useCaptureLab = create<LabState>(() => ({ selected: { ...LAB_DEFAULT }, applied: false, desktopResult: null, desktopInfo: null, probeActive: false, activeCapture: null }));
// leitura para o console e para os testes automáticos (mesmo padrão de __resenhaVoice)
(globalThis as { __resenhaLab?: typeof useCaptureLab }).__resenhaLab = useCaptureLab;

/** Configuração em vigor: a do experimento aplicado, ou a de sempre. */
export const effectiveLab = (): LabConfig => {
  const s = useCaptureLab.getState();
  return s.applied ? s.selected : LAB_DEFAULT;
};

export const selectLab = (patch: Partial<LabConfig>) => useCaptureLab.setState((s) => ({ selected: { ...s.selected, ...patch } }));

export async function refreshDesktopInfo(): Promise<DesktopLabInfo | null> {
  if (!desktop?.captureLab) {
    useCaptureLab.setState({ desktopInfo: null });
    return null;
  }
  try {
    const info = await desktop.captureLab.status();
    useCaptureLab.setState({ desktopInfo: info });
    return info;
  } catch {
    useCaptureLab.setState({ desktopInfo: null });
    return null;
  }
}

/** Aplica o experimento escolhido (prioridades no desktop e prévia local na hora). */
export async function applyLab(cfg: LabConfig = useCaptureLab.getState().selected): Promise<DesktopLabResult> {
  let result: DesktopLabResult = 'not-desktop';
  if (desktop?.captureLab) {
    try {
      const r = await desktop.captureLab.set({ cpuPriority: cfg.cpuPriority, gpuPriority: cfg.gpuPriority });
      result = r.ok ? 'applied' : r.error === 'lab-disabled' ? 'lab-disabled' : 'refused';
    } catch {
      result = 'error';
    }
  }
  useCaptureLab.setState({ selected: { ...cfg }, applied: true, desktopResult: result });
  return result;
}

/** Resultado do pedido de reset ao app de desktop. */
export type DesktopResetResult = 'ok' | 'not-desktop' | 'refused' | 'error';

/** Volta ao comportamento de sempre (prioridades e prévia). Seguro chamar a qualquer hora. Devolve o que o app respondeu. */
export async function restoreLab(): Promise<DesktopResetResult> {
  useCaptureLab.setState({ selected: { ...LAB_DEFAULT }, applied: false });
  let result: DesktopResetResult = 'not-desktop';
  if (desktop?.captureLab) {
    try {
      const r = await desktop.captureLab.reset();
      result = r.ok ? 'ok' : 'refused';
    } catch {
      result = 'error'; // app antigo ou fechando
    }
  }
  useCaptureLab.setState({ desktopResult: null });
  return result;
}
