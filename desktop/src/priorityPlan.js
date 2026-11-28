'use strict';
/**
 * Decide a prioridade de cada processo do Resenha. Função PURA (sem Electron, sem Windows): testável em Node.
 *
 * mode: 'normal' | 'game' (jogo aberto, sem transmitir) | 'stream' (transmitindo)
 * lab:  experimento do Capture Lab { cpuPriority, gpuPriority }, cada um 'elevated' (comportamento de sempre)
 *       ou 'normal'. Sem experimento, os dois são 'elevated': o Resenha se comporta exatamente como antes.
 *
 * Só processos DO RESENHA entram (`processes` vem de app.getAppMetrics()). Nunca prioridade de tempo real.
 */
const CRITICAL_TYPES = new Set(['GPU', 'Tab', 'Utility']);

const LAB_DEFAULT = Object.freeze({ cpuPriority: 'elevated', gpuPriority: 'elevated' });

function planPriority({ mode, lab = LAB_DEFAULT, processes }) {
  return processes.map((p) => {
    const critical = CRITICAL_TYPES.has(p.type);
    let cpu = 'normal';
    if (mode === 'game') cpu = 'below_normal';
    if (mode === 'stream' && critical && lab.cpuPriority !== 'normal') cpu = 'above_normal';
    const gpu = mode === 'stream' && critical && lab.gpuPriority !== 'normal' ? 'high' : 'normal';
    return { pid: p.pid, type: p.type, cpu, gpu };
  });
}

/** Converte o valor numérico de os.getPriority() no nome usado pelo plano ('above_normal' | 'normal' | 'below_normal' | 'other'). */
function cpuPriorityName(value, constants) {
  if (typeof value !== 'number') return null;
  if (value === constants.PRIORITY_ABOVE_NORMAL) return 'above_normal';
  if (value === constants.PRIORITY_NORMAL) return 'normal';
  if (value === constants.PRIORITY_BELOW_NORMAL) return 'below_normal';
  return 'other';
}

module.exports = { planPriority, LAB_DEFAULT, CRITICAL_TYPES, cpuPriorityName };
