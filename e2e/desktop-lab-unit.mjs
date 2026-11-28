// Capture Lab no desktop: plano de prioridade, estado do laboratório e amostrador (Node puro, sem Electron).
// Uso: node e2e/desktop-lab-unit.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { planPriority, LAB_DEFAULT } = require('../desktop/src/priorityPlan.js');
const { createCaptureLab } = require('../desktop/src/captureLab.js');
const { createSampler } = require('../desktop/src/labSample.js');
const { cpuPriorityName } = require('../desktop/src/priorityPlan.js');
const capSrc = require('../desktop/src/captureSource.js');
const os = require('node:os');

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

// ---- 5) leitura de prioridade (verificação do que foi aplicado) ----
const K = os.constants.priority;
eq([cpuPriorityName(K.PRIORITY_ABOVE_NORMAL, K), cpuPriorityName(K.PRIORITY_NORMAL, K), cpuPriorityName(K.PRIORITY_BELOW_NORMAL, K)], ['above_normal', 'normal', 'below_normal'], 'valor numérico -> nome da prioridade');
eq(cpuPriorityName(K.PRIORITY_HIGH, K), 'other', 'prioridade fora do plano vira "other"');
eq(cpuPriorityName(undefined, K), null, 'não deu para ler: null');
// o plano é conferível: o processo atual (Node) aceita mudar a própria prioridade e reler o valor
const prio0 = os.getPriority(process.pid);
try {
  os.setPriority(process.pid, K.PRIORITY_BELOW_NORMAL);
  eq(cpuPriorityName(os.getPriority(process.pid), K), 'below_normal', 'aplicar e reler a prioridade de CPU confirma o valor (no sistema de testes)');
} finally {
  os.setPriority(process.pid, prio0); // restaura
}
eq(os.getPriority(process.pid), prio0, 'a prioridade do teste foi restaurada');

// ---- 6) origem da captura e sistema (sem títulos, nomes nem ids) ----
eq([capSrc.sourceKind('screen:0:0'), capSrc.sourceKind('window:42:0'), capSrc.sourceKind('abc'), capSrc.sourceKind(undefined)], ['monitor', 'window', null, null], 'tipo da origem pelo id do seletor');
const displays = [{ id: 11, displayFrequency: 60, size: { width: 1280, height: 720 }, scaleFactor: 1, primary: false, label: 'Monitor Secreto' }, { id: 22, displayFrequency: 180, size: { width: 1920, height: 1080 }, scaleFactor: 1.25, primary: true, label: 'Outro Monitor' }];
eq(capSrc.refreshForSource({ id: 'screen:1:0', display_id: '22' }, displays), 180, 'taxa de atualização do monitor escolhido');
eq(capSrc.refreshForSource({ id: 'window:9:0', display_id: '' }, displays), null, 'janela: taxa desconhecida (null), não chute');
eq(capSrc.refreshForSource({ id: 'screen:1:0', display_id: '999' }, displays), null, 'monitor não encontrado entre vários: null');
eq(capSrc.refreshForSource({ id: 'screen:1:0', display_id: '999' }, [displays[1]]), 180, 'um único monitor: ele mesmo');
const dd = capSrc.describeDisplays(displays);
eq(dd[1], { width: 1920, height: 1080, scaleFactor: 1.25, refreshHz: 180, primary: true }, 'monitor descrito só com números');
ok(!/Secreto|Outro Monitor|label/i.test(JSON.stringify(dd)), 'sem nomes de monitor');
eq(capSrc.activeGpu({ gpuDevice: [{ vendorId: 4098, deviceId: 5000, driverVersion: '31.0.1', driverVendor: 'X', active: false }, { vendorId: 4098, deviceId: 6000, driverVersion: '32.0.2', driverVendor: 'Y', active: true }] }), { vendorId: 4098, deviceId: 6000, driverVersion: '32.0.2', driverVendor: 'Y', deviceCount: 2 }, 'GPU ativa com versão do driver');
eq(capSrc.activeGpu({}), null, 'sem informação de GPU: null');
eq(capSrc.featureStatus({ video_encode: 'enabled', webgl: 'enabled_on', 'bad key!': 'x', obj: { a: 1 } }), { video_encode: 'enabled', webgl: 'enabled_on' }, 'status das funções de GPU: só textos curtos de chaves conhecidas');
const ev = capSrc.logEvidence('[1:2] WgcCapturerWin: started\n[1:2] nada\nD3D11 device ok\nMediaFoundation encoder MFT ready\n');
eq([ev.lines, ev.counts.wgc, ev.counts.dxgi, ev.counts.d3d11, ev.counts.mediaFoundation], [4, 1, 0, 1, 1], 'indício no log só por contagem');
ok(!('text' in ev) && !JSON.stringify(ev).includes('started'), 'a evidência nunca devolve o conteúdo das linhas');
eq(capSrc.logEvidence('').lines, 0, 'log vazio');

// ---- 7) histogramas de captura: backend pelo que RODOU, não pelo que foi pedido ----
const H = 'WebRTC.DesktopCapture.Win.';
const page = `Histogram: ${H}WgcCapturerFrameTime recorded 1200 samples, mean = 3.4 (flags = 0x41)\n0 -O (1200 = 100.0%)\nHistogram: Outro.Qualquer recorded 5 samples, mean = 1\nHistogram: ${H}DirectXCapturerFrameTime recorded 3 samples, mean = 2.0\n`;
const hp = capSrc.parseHistograms(page);
eq(Object.keys(hp).sort(), [`${H}DirectXCapturerFrameTime`, `${H}WgcCapturerFrameTime`], 'só histogramas de captura conhecidos; o resto é ignorado');
eq(hp[`${H}WgcCapturerFrameTime`], { samples: 1200, mean: 3.4 }, 'amostras e média');
eq(capSrc.parseHistograms('texto sem o formato esperado'), {}, 'formato desconhecido: {} (não inventa)');
eq(capSrc.backendFromHistograms({}, {}).backend, null, 'sem amostras novas: não identificado');
eq(capSrc.backendFromHistograms({ [`${H}WgcCapturerFrameTime`]: { samples: 200 } }, hp).backend, 'wgc', 'WGC domina (1000 novas contra 3 de DXGI)');
eq(capSrc.backendFromHistograms({}, { [`${H}DirectXCapturerFrameTime`]: { samples: 500 } }).backend, 'dxgi', 'só DXGI recebeu amostras');
eq(capSrc.backendFromHistograms({}, { [`${H}ScreenGdiCapturerFrameTime`]: { samples: 10 } }).backend, 'gdi', 'só GDI recebeu amostras');
eq(capSrc.backendFromHistograms({}, { [`${H}WgcCapturerFrameTime`]: { samples: 100 }, [`${H}DirectXCapturerFrameTime`]: { samples: 100 } }).backend, 'mixed', 'dois capturadores trabalhando: misto');
eq(capSrc.backendFromHistograms(hp, hp).backend, null, 'acumulado antigo não conta: só a diferença');
eq(capSrc.backendFromHistograms(null, null).readable, false, 'sem leitura: readable=false');

console.log(`OK: ${n} verificações do Capture Lab no desktop`);
