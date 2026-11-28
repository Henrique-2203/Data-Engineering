'use strict';
/**
 * Capture Lab (desktop): experimentos de prioridade SÓ neste aparelho e SÓ em memória.
 *
 * - Desligado por padrão: só existe com RESENHA_LAB=1 (ou --capture-lab). Sem isso, tudo aqui recusa.
 * - Nada é gravado em disco: reiniciar o app volta ao comportamento de sempre.
 * - Entrada validada (lista fechada de valores); chaves desconhecidas são ignoradas.
 * - Volta ao padrão sozinho: ao recarregar a página, ao fechar a janela e depois de `maxMs` (20 min).
 * - Só mexe em prioridade dos processos do próprio Resenha (quem decide é planPriority). Nunca tempo real,
 *   nunca administrador, nada global do sistema.
 */
const { LAB_DEFAULT } = require('./priorityPlan');

const VALUES = ['elevated', 'normal'];

function createCaptureLab({ enabled, maxMs = 20 * 60_000, onChange = () => {}, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let state = { ...LAB_DEFAULT };
  let since = null;
  let timer = null;

  const isDefault = () => state.cpuPriority === LAB_DEFAULT.cpuPriority && state.gpuPriority === LAB_DEFAULT.gpuPriority;
  const snapshot = () => ({ enabled: !!enabled, ...state, active: !isDefault(), since });

  function arm() {
    if (timer) clearTimer(timer);
    timer = null;
    if (isDefault()) return;
    timer = setTimer(() => reset('timeout'), maxMs);
    timer?.unref?.();
  }

  function set(patch) {
    if (!enabled) return { ok: false, error: 'lab-disabled', ...snapshot() };
    if (!patch || typeof patch !== 'object') return { ok: false, error: 'invalid', ...snapshot() };
    const next = { ...state };
    for (const key of ['cpuPriority', 'gpuPriority']) {
      if (Object.hasOwn(patch, key)) {
        if (!VALUES.includes(patch[key])) return { ok: false, error: `invalid-${key}`, ...snapshot() };
        next[key] = patch[key];
      }
    }
    const changed = next.cpuPriority !== state.cpuPriority || next.gpuPriority !== state.gpuPriority;
    state = next;
    since = isDefault() ? null : (since ?? Date.now());
    arm();
    if (changed) onChange('set');
    return { ok: true, ...snapshot() };
  }

  /** Volta ao comportamento de sempre (e reaplica as prioridades). Seguro chamar a qualquer hora. */
  function reset(reason = 'reset') {
    const was = !isDefault();
    state = { ...LAB_DEFAULT };
    since = null;
    arm();
    if (was) onChange(reason);
    return { ok: true, ...snapshot() };
  }

  return { get: snapshot, set, reset, current: () => ({ ...state }) };
}

module.exports = { createCaptureLab, VALUES };
