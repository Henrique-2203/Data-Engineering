'use strict';
/**
 * Amostra de desempenho dos processos do Resenha para o gravador do Capture Lab.
 *
 * Barata (uma leitura por segundo, sem subprocessos) e SEM identificar nada de terceiros: só tipos dos
 * processos do próprio Resenha ('Browser', 'GPU', 'Tab'...), nunca nomes de janelas ou de outros programas.
 *
 * CPU vem da diferença do tempo de CPU ACUMULADO (cumulativeCPUUsage) entre duas leituras, não do
 * percentCPU do Electron (que depende de quem chamou getAppMetrics antes e é recalculado a cada chamada,
 * inclusive pela rotina de prioridades). Na primeira leitura não há com o que comparar: vem null.
 */
function createSampler({ getMetrics, cpuTimes, cores, now = () => performance.now() }) {
  let prev = null; // { at, byPid: Map<pid, cumulativeSeconds>, cpu: {idle,total} }

  return function sample() {
    const at = now();
    const metrics = getMetrics();
    const byPid = new Map();
    let memKb = 0;
    let memKnown = false;
    for (const m of metrics) {
      if (typeof m.cpu?.cumulativeCPUUsage === 'number') byPid.set(m.pid, m.cpu.cumulativeCPUUsage);
      if (typeof m.memory?.workingSetSize === 'number') {
        memKb += m.memory.workingSetSize;
        memKnown = true;
      }
    }
    const t = cpuTimes();
    let resenhaCpuPct = null; // % de UM núcleo (soma dos processos): 100 = um núcleo inteiro
    let totalCpuPct = null; // % do processador inteiro
    if (prev) {
      const dt = (at - prev.at) / 1000;
      if (dt > 0.2) {
        let used = 0;
        let comparable = false;
        for (const [pid, cum] of byPid) {
          const before = prev.byPid.get(pid);
          if (before !== undefined) {
            used += Math.max(0, cum - before);
            comparable = true;
          }
        }
        if (comparable) resenhaCpuPct = Math.round((used / dt) * 1000) / 10;
        const dTotal = t.total - prev.cpu.total;
        const dIdle = t.idle - prev.cpu.idle;
        if (dTotal > 0) totalCpuPct = Math.round((1 - dIdle / dTotal) * 1000) / 10;
      }
    }
    prev = { at, byPid, cpu: t };
    return {
      resenhaCpuPct,
      resenhaCpuPctOfTotal: resenhaCpuPct === null || !cores ? null : Math.round((resenhaCpuPct / cores) * 10) / 10,
      totalCpuPct,
      resenhaMemMb: memKnown ? Math.round(memKb / 1024) : null,
      processCount: metrics.length,
      processTypes: [...new Set(metrics.map((m) => m.type))].sort(),
    };
  };
}

module.exports = { createSampler };
