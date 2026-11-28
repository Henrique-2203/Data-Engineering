// Capture Lab no desktop: plano de prioridade, estado do laboratório e amostrador (Node puro, sem Electron).
// Uso: node e2e/desktop-lab-unit.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { planPriority, LAB_DEFAULT } = require('../desktop/src/priorityPlan.js');
const { createCaptureLab } = require('../desktop/src/captureLab.js');
const { createSampler } = require('../desktop/src/labSample.js');

let n = 0;
const eq = (a, b, m) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`FALHOU: ${m}\n  esperado ${JSON.stringify(b)}\n  veio     ${JSON.stringify(a)}`);
  n++;
};
const ok = (c, m) => eq(!!c, true, m);

const TYPES = ['Browser', 'GPU', 'Tab', 'Utility', 'Zygote', 'Pepper Plugin'];
const procs = TYPES.map((type, i) => ({ pid: 100 + i, type }));

// ---- 1) sem experimento, o comportamento é EXATAMENTE o de antes (cópia da regra antiga) ----
const legacy = (mode, type) => {
  const critical = type === 'GPU' || type === 'Tab' || type === 'Utility';
  let cpu = 'normal';
  if (mode === 'game') cpu = 'below_normal';
  if (mode === 'stream' && critical) cpu = 'above_normal';
  return { cpu, gpu: mode === 'stream' && critical ? 'high' : 'normal' };
};
for (const mode of ['normal', 'game', 'stream']) {
  for (const p of planPriority({ mode, processes: procs })) eq({ cpu: p.cpu, gpu: p.gpu }, legacy(mode, p.type), `padrão idêntico ao antigo: ${mode}/${p.type}`);
  for (const p of planPriority({ mode, lab: LAB_DEFAULT, processes: procs })) eq({ cpu: p.cpu, gpu: p.gpu }, legacy(mode, p.type), `lab padrão idêntico: ${mode}/${p.type}`);
}

// ---- 2) cada controle muda SÓ o seu componente ----
const stream = (lab) => planPriority({ mode: 'stream', lab, processes: procs });
const crit = (plan) => plan.filter((p) => ['GPU', 'Tab', 'Utility'].includes(p.type));
const cpuNormal = stream({ cpuPriority: 'normal', gpuPriority: 'elevated' });
ok(cpuNormal.every((p) => p.cpu === 'normal'), 'CPU normal: nenhum processo acima do normal');
ok(crit(cpuNormal).every((p) => p.gpu === 'high'), 'CPU normal NÃO mexe na GPU (continua alta)');
const gpuNormal = stream({ cpuPriority: 'elevated', gpuPriority: 'normal' });
ok(gpuNormal.every((p) => p.gpu === 'normal'), 'GPU normal: nenhum processo com GPU alta');
ok(crit(gpuNormal).every((p) => p.cpu === 'above_normal'), 'GPU normal NÃO mexe na CPU (continua acima do normal)');
const both = stream({ cpuPriority: 'normal', gpuPriority: 'normal' });
ok(both.every((p) => p.cpu === 'normal' && p.gpu === 'normal'), 'os dois normais: tudo normal');
ok(!stream({ cpuPriority: 'elevated', gpuPriority: 'elevated' }).some((p) => p.cpu === 'realtime' || p.cpu === 'high' || p.gpu === 'realtime'), 'nunca tempo real');
// restauração: parar a transmissão (mode normal) devolve tudo ao normal, com ou sem experimento
for (const lab of [LAB_DEFAULT, { cpuPriority: 'normal', gpuPriority: 'normal' }]) ok(planPriority({ mode: 'normal', lab, processes: procs }).every((p) => p.cpu === 'normal' && p.gpu === 'normal'), 'parar a transmissão restaura tudo ao normal');
// em jogo (sem transmitir) o experimento não muda nada
eq(planPriority({ mode: 'game', lab: both, processes: procs }).map((p) => p.cpu), planPriority({ mode: 'game', processes: procs }).map((p) => p.cpu), 'sem transmitir, o experimento não interfere');

// ---- 3) estado do laboratório ----
const calls = [];
const off = createCaptureLab({ enabled: false, onChange: (r) => calls.push(r) });
eq(off.set({ cpuPriority: 'normal' }).ok, false, 'desligado (sem RESENHA_LAB): recusa');
eq(off.set({ cpuPriority: 'normal' }).error, 'lab-disabled', 'motivo da recusa');
eq(off.current(), { ...LAB_DEFAULT }, 'desligado: nada muda');
eq(calls.length, 0, 'desligado: nada é reaplicado');

let fire = null;
const timers = [];
const lab = createCaptureLab({ enabled: true, maxMs: 1000, onChange: (r) => calls.push(r), setTimer: (fn) => (timers.push(fn), { unref() {} }), clearTimer: () => {} });
eq(lab.get().active, false, 'começa no padrão (inativo)');
eq(lab.set({ cpuPriority: 'banana' }).ok, false, 'valor inválido recusado');
eq(lab.current(), { ...LAB_DEFAULT }, 'valor inválido não altera o estado');
eq(lab.set(null).ok, false, 'entrada nula recusada');
eq(lab.set({ cpuPriority: 'normal', evil: 'x', __proto__: { gpuPriority: 'normal' } }).ok, true, 'chaves desconhecidas são ignoradas');
eq(lab.current(), { cpuPriority: 'normal', gpuPriority: 'elevated' }, 'só a chave válida mudou; a GPU segue independente');
eq(lab.get().active, true, 'ativo depois de mudar');
lab.set({ gpuPriority: 'normal' });
eq(lab.current(), { cpuPriority: 'normal', gpuPriority: 'normal' }, 'GPU muda sem desfazer a CPU');
const before = calls.length;
lab.set({ gpuPriority: 'normal' });
eq(calls.length, before, 'repetir o mesmo valor não reaplica');
lab.reset('cancelar');
eq(lab.current(), { ...LAB_DEFAULT }, 'reset volta ao padrão');
eq(lab.get().active, false, 'reset: inativo');
ok(calls.includes('cancelar'), 'reset reaplica as prioridades (onChange)');
eq(lab.reset('de novo').ok, true, 'reset repetido é seguro');
// expira sozinho
lab.set({ cpuPriority: 'normal' });
ok(timers.length > 0, 'ao ativar, arma o limite de tempo');
timers[timers.length - 1]();
eq(lab.get().active, false, 'depois do limite de tempo volta ao padrão sozinho');
ok(calls.includes('timeout'), 'e reaplica');

// ---- 4) amostrador ----
let clock = 0;
let metrics = [
  { pid: 1, type: 'Browser', cpu: { cumulativeCPUUsage: 10 }, memory: { workingSetSize: 102400 } },
  { pid: 2, type: 'GPU', cpu: { cumulativeCPUUsage: 5 }, memory: { workingSetSize: 51200 } },
];
let cpu = { idle: 0, total: 0 };
const sampler = createSampler({ getMetrics: () => metrics, cpuTimes: () => cpu, cores: 12, now: () => clock });
const s0 = sampler();
eq([s0.resenhaCpuPct, s0.totalCpuPct], [null, null], 'primeira leitura: CPU null (sem base de comparação), não zero');
eq(s0.resenhaMemMb, 150, 'memória somada dos processos do Resenha (MB)');
eq(s0.processTypes, ['Browser', 'GPU'], 'só TIPOS de processo do Resenha');
clock = 1000;
metrics = metrics.map((m) => ({ ...m, cpu: { cumulativeCPUUsage: m.cpu.cumulativeCPUUsage + 0.5 } })); // 1 s de relógio, 1,0 s de CPU somando os dois
cpu = { idle: 600, total: 1000 };
const s1 = sampler();
eq(s1.resenhaCpuPct, 100, 'CPU do Resenha = tempo de CPU acumulado / tempo real (100 = um núcleo)');
eq(s1.resenhaCpuPctOfTotal, 8.3, 'normalizado pelo total de núcleos lógicos (12)');
eq(s1.totalCpuPct, 40, 'CPU total do sistema pela diferença dos contadores');
clock = 2000;
metrics = [{ pid: 9, type: 'Tab', cpu: {}, memory: {} }];
const s2 = sampler();
eq([s2.resenhaCpuPct, s2.resenhaMemMb], [null, null], 'processo novo / métrica ausente: null, não zero');
ok(!JSON.stringify(s2).match(/title|name|exe/i), 'a amostra não carrega nomes de janelas nem de programas');
clock = 2050;
eq(sampler().resenhaCpuPct, null, 'intervalo curto demais não vira percentual enganoso');

console.log(`OK: ${n} verificações do Capture Lab no desktop`);
