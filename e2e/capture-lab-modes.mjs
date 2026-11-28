// Capture Lab: exclusividade entre captura isolada e transmissão real, presets coerentes, baseline sem captura,
// instrumentação da track, liberação de recursos. Tela sintética (canvas): prova o encanamento, NÃO o desempenho do Windows.
// Uso: npm run build && node e2e/capture-lab-modes.mjs
import { readFileSync } from 'node:fs';
import { assert, sleep, startHarness, step } from './_turbo-harness.mjs';

const h = await startHarness({ port: 3201, names: ['equipe', 'bia'], tag: 'capture-modes-', env: { PLATFORM_ADMINS: 'equipe' } });
try {
  const [equipeU, biaU] = h.users;
  const eq = await h.open(equipeU.token, { streamer: true, ls: { 'resenha.lab.bench': JSON.stringify({ countdown: 1, seconds: 6 }) } });
  const bia = await h.open(biaU.token);
  const sample = (page) =>
    page.evaluate(async () => {
      const s = await window.__resenhaVoice.benchEngineSample();
      return { source: s.source, transport: s.transport, hasProbe: !!s.probe, hasTurbo: !!s.turbo };
    });
  const live = (page) =>
    page.evaluate(() => {
      const v = window.__resenhaVoice;
      return { probe: !!v.probe, probeStream: !!v.probeStream, screenStream: !!v.screenStream, turbo: !!v.turbo, probeActive: window.__resenhaLab.getState().probeActive };
    });

  // ---- REPRODUÇÃO: captura isolada ligada e depois a transmissão real ----
  assert(await eq.page.evaluate(() => window.__resenhaVoice.startCaptureOnly()), 'captura isolada iniciou');
  await sleep(1500);
  await eq.page.evaluate(() => window.__resenhaVoice.startScreen());
  await h.watch(bia.page);
  await h.waitFor(async () => (await h.viewerState(bia.page)).turboRecv > 0, 15000, 'bia recebe pelo turbo');
  await sleep(2500);
  const s = await sample(eq.page);
  const l = await live(eq.page);
  console.log('  estado depois de captura isolada + transmissão:', JSON.stringify({ ...s, ...l }));
  assert(l.screenStream && l.turbo, 'a transmissão real está ativa');
  assert(!l.probe && !l.probeStream && !l.probeActive, `a captura isolada foi liberada ao iniciar a transmissão (${JSON.stringify(l)})`);
  assert(s.source === 'stream' && s.transport === 'turbo' && s.hasTurbo && !s.hasProbe, `as métricas vêm da transmissão real, não da captura isolada (${JSON.stringify(s)})`);
  step('captura isolada + transmissão: exclusividade e fonte de métricas corretas');
  // ---- Turbo -> captura isolada: recusa enquanto transmite (nada alocado); depois de parar, funciona e libera tudo ----
  const refused = await eq.page.evaluate(async () => ({ ok: await window.__resenhaVoice.startCaptureOnly(), probe: !!window.__resenhaVoice.probe, probeStream: !!window.__resenhaVoice.probeStream }));
  assert(refused.ok === false && !refused.probe && !refused.probeStream, `captura isolada recusada durante a transmissão, sem alocar nada (${JSON.stringify(refused)})`);
  await eq.page.evaluate(() => window.__resenhaVoice.stopScreen());
  await sleep(500);
  assert(await eq.page.evaluate(() => window.__resenhaVoice.startCaptureOnly()), 'depois de parar a transmissão, a captura isolada inicia');
  await eq.page.evaluate(() => (window.__tr = window.__resenhaVoice.probeStream.getTracks()));
  const rel = await eq.page.evaluate(() => window.__resenhaVoice.stopCaptureOnly('teste'));
  assert(rel && rel.tracksStopped === 1 && rel.tracksEnded && rel.readerCancelled && rel.timerCleared && rel.priorityReleased, `parar registra o que liberou (${JSON.stringify(rel)})`);
  assert(await eq.page.evaluate(() => window.__tr.every((t) => t.readyState === 'ended')), 'a faixa terminou de fato');
  assert((await sample(eq.page)).source === 'none', 'depois de liberar, a fonte é "none"');
  step('Turbo → captura isolada: recusa sem alocar; parar libera faixa, leitor, cronômetro e prioridade e registra isso');

  // ---- painel: coletas por preset ----
  await eq.page.getByRole('button', { name: /^Denúncias/ }).click();
  await eq.page.getByRole('tab', { name: 'Saúde' }).click();
  await eq.page.getByText('Capture Lab (só neste aparelho)').waitFor();
  const runBench = async (presetId, { label = '', during, wantDone = true } = {}) => {
    await eq.page.getByLabel('Preset da coleta').selectOption(presetId);
    await eq.page.getByLabel('Anotação da coleta').fill(label);
    await eq.page.getByRole('button', { name: /Iniciar coleta/ }).click();
    if (during) {
      await sleep(3500);
      await during();
    }
    if (!wantDone) return null;
    await eq.page.getByText(/Coleta concluída/).waitFor({ timeout: 30000 });
    const [download] = await Promise.all([eq.page.waitForEvent('download'), eq.page.getByRole('button', { name: 'Exportar JSON' }).click()]);
    const text = readFileSync(await download.path(), 'utf8');
    await eq.page.getByRole('button', { name: 'Descartar' }).click();
    return { rep: JSON.parse(text), text, file: download.suggestedFilename() };
  };

  // BASELINE: sem nenhuma captura, mas com CPU/memória/estado do app
  const base = await runBench('BASELINE', { label: 'sem captura' });
  assert(base.rep.preset === 'BASELINE' && base.rep.presetCheck.valid && base.rep.mode.observed === 'none', `BASELINE roda sem captura e é válido (${JSON.stringify(base.rep.presetCheck)})`);
  assert(base.rep.samples.length === 6 && base.rep.samples.every((x) => x.transport === 'none' && x.source === 'none' && x.capture.readFps === null && x.encode.fps === null), 'BASELINE: nenhuma métrica de captura/codificação inventada (null)');
  assert(base.rep.summary.fps.captureRead === null && base.rep.summary.fps.encoded === null, 'BASELINE: resumo de FPS é null, não 0');
  assert(base.rep.releases.labRestored && !base.rep.releases.captureOnlyStillActive && !base.rep.releases.streamStillActive, `registra o que foi liberado (${JSON.stringify(base.rep.releases)})`);
  step('BASELINE sem captura: válido, modo "none", métricas de captura null, liberações registradas');

  // CAPTURE_ONLY: valida modo e registra a faixa de verdade
  await eq.page.getByRole('button', { name: 'Iniciar captura isolada' }).click();
  await h.waitFor(async () => (await sample(eq.page)).source === 'capture-only', 8000, 'captura isolada ligada');
  await sleep(1500);
  const co = await runBench('CAPTURE_ONLY');
  assert(co.rep.presetCheck.valid && co.rep.mode.observed === 'capture-only' && co.rep.samples.every((x) => x.transport === 'capture-only'), `CAPTURE_ONLY: modo observado confere em todas as amostras (${JSON.stringify(co.rep.mode)})`);
  const cap = co.rep.capture.start;
  assert(cap.request && cap.request.mode === 'capture-only' && cap.request.fps === 60 && cap.request.constraints.frameRate.ideal === 60, `registra o que foi PEDIDO (${JSON.stringify(cap.request)})`);
  assert(cap.track && cap.track.readyState === 'live' && cap.track.settings.width === 1280 && cap.track.settings.height === 720 && cap.track.muted === false, `registra o que a FAIXA informou (${JSON.stringify(cap.track?.settings)})`);
  assert(cap.kind === 'monitor' && cap.kindFrom === 'track', `tipo da origem registrado (${cap.kind}/${cap.kindFrom})`);
  assert(co.rep.samples.every((x) => x.capture.kind === 'monitor' && x.capture.configuredFps === 60), 'cada amostra tem tipo da origem e FPS pedido (antes vinham null)');
  assert(co.rep.samples.slice(1).every((x) => x.capture.readWaitMs && x.capture.procMs && x.capture.arrivalHist), 'espera pelo quadro, tempo de tratamento e chegada ao JS medidos');
  assert(co.rep.summary.arrivalInterval.frames > 100 && co.rep.summary.loop.procAvgMs !== null, `resumo traz intervalos de chegada e do loop (${JSON.stringify(co.rep.summary.loop)})`);
  assert(!/"(deviceId|groupId)"/.test(co.text) && !/screen:\d|window:\d/.test(co.text), 'o relatório não traz ids de dispositivo nem de origem');
  assert(co.rep.hardware.used === 'unknown' && co.rep.hardware.requested === null, `captura isolada não codifica: hardware sem evidência (${JSON.stringify(co.rep.hardware)})`);
  // preset de captura isolada com a transmissão ligada é recusado antes de iniciar
  await eq.page.getByRole('button', { name: 'Parar captura isolada' }).click();
  step('CAPTURE_ONLY: modo observado, pedido x faixa, tipo da origem, intervalos de chegada e do loop; sem ids; hardware sem evidência');

  // TURBO_DEFAULT válido; depois um com a transmissão parando no meio = INVÁLIDO
  await eq.page.evaluate(() => window.__resenhaVoice.startScreen());
  await h.waitFor(async () => (await h.viewerState(bia.page)).turboRecv > 0, 15000, 'bia volta ao turbo');
  await eq.page.getByLabel('Preset da coleta').selectOption('CAPTURE_ONLY');
  await eq.page.getByRole('button', { name: /Iniciar coleta/ }).click();
  await eq.page.getByText(/pare a transmissão e inicie a captura isolada/i).waitFor({ timeout: 5000 });
  const td = await runBench('TURBO_DEFAULT');
  assert(td.rep.presetCheck.valid && td.rep.mode.observed === 'turbo' && td.rep.samples.every((x) => x.transport === 'turbo'), `TURBO_DEFAULT: transporte turbo registrado em todas as amostras (${JSON.stringify(td.rep.mode)})`);
  // WebCodecs nunca informa hardware: "hardware" jamais é declarado em uso; só dá para confirmar SOFTWARE (aqui o Chromium de teste
  // não tem encoder de hardware, então o Turbo pede software e isso é confirmável). Com hardware pedido o uso fica "unknown".
  assert(td.rep.hardware.used !== 'hardware' && (td.rep.hardware.requested === 'software' ? td.rep.hardware.used === 'software' : td.rep.hardware.requested === 'hardware-preferred' && td.rep.hardware.used === 'unknown'), `Turbo: hardware nunca é declarado em uso (${JSON.stringify(td.rep.hardware)})`);
  assert(td.rep.backend.requestedFeatures === null && td.rep.backend.identified === null, 'fora do app: backend nem solicitado nem identificado (null)');
  step('TURBO_DEFAULT: válido, transporte turbo em todas as amostras, hardware pedido sem confirmação, backend não identificado');

  const broken = await runBench('TURBO_DEFAULT', { during: () => eq.page.evaluate(() => window.__resenhaVoice.stopScreen()) });
  assert(!broken.rep.presetCheck.valid && broken.rep.presetCheck.reasons.some((r) => /modo observado/.test(r)), `a transmissão parou no meio: o relatório NÃO vale como TURBO_DEFAULT (${JSON.stringify(broken.rep.presetCheck)})`);
  assert(/-INVALIDO-/.test(broken.file), `o arquivo é marcado como inválido (${broken.file})`);
  assert(broken.rep.mode.observed === 'mixed' && broken.rep.mode.samplesPerMode.turbo > 0 && broken.rep.mode.samplesPerMode.none > 0, `modo observado "misto" com a contagem por modo (${JSON.stringify(broken.rep.mode)})`);
  step('relatório que não corresponde ao preset sai marcado INVÁLIDO, com o motivo e a contagem real por modo');

  // prioridade pedida sem o app aplicar: inválido (no navegador não existe o app)
  await eq.page.evaluate(() => window.__resenhaVoice.startScreen());
  await h.waitFor(async () => (await h.viewerState(bia.page)).turboRecv > 0, 15000, 'bia no turbo de novo');
  const cpu = await runBench('TURBO_CPU_NORMAL');
  assert(cpu.rep.config.requested.cpuPriority === 'normal' && cpu.rep.config.desktopLab === 'not-desktop', `solicitado x resultado nativo separados (${JSON.stringify(cpu.rep.config)})`);
  assert(!cpu.rep.presetCheck.valid && cpu.rep.presetCheck.reasons.some((r) => /não foram aplicadas pelo app/.test(r)), `sem o app, a prioridade não foi aplicada e o relatório NÃO vale como TURBO_CPU_NORMAL (${JSON.stringify(cpu.rep.presetCheck.reasons)})`);
  step('prioridade pedida mas não aplicada pelo app: relatório inválido (solicitado ≠ aplicado)');

  // CUSTOM com resolução/FPS pedidos: valem na próxima captura e ficam registrados
  await eq.page.evaluate(() => window.__resenhaVoice.stopScreen());
  await eq.page.evaluate(() => window.__resenhaLab.setState({ selected: { cpuPriority: 'elevated', gpuPriority: 'elevated', preview: true, captureHeight: 720, captureFps: 30 }, applied: true }));
  assert(await eq.page.evaluate(() => window.__resenhaVoice.startCaptureOnly()), 'captura isolada com 720p/30 pedidos');
  const req = await eq.page.evaluate(() => window.__resenhaVoice.captureDescribe.request);
  assert(req.fps === 30 && req.height === 720 && req.constraints.frameRate.max === 30 && req.constraints.height.ideal === 720, `o pedido registra 720p/30 FPS (${JSON.stringify(req)})`);
  await eq.page.evaluate(() => window.__resenhaVoice.stopCaptureOnly('teste'));
  await eq.page.evaluate(() => window.__resenhaLab.setState({ selected: { cpuPriority: 'elevated', gpuPriority: 'elevated', preview: true, captureHeight: null, captureFps: null }, applied: false }));
  step('comparação de captura: 720p/30 pedidos ficam registrados e voltam ao padrão depois');

  // ---- vazamentos ----
  const leaks = await eq.page.evaluate(() => {
    const v = window.__resenhaVoice;
    return { probe: !!v.probe, probeStream: !!v.probeStream, screen: !!v.screenStream, turbo: !!v.turbo, statsTimer: v.turboStatsTimer !== null, perf: v.perfTimer !== null, pending: v.turboPending.size, applied: window.__resenhaLab.getState().applied, active: window.__resenhaLab.getState().probeActive };
  });
  assert(Object.values(leaks).every((x) => x === false || x === 0), `nada ficou ligado no fim: faixas, leitor, cronômetros, canais, experimento (${JSON.stringify(leaks)})`);
  step('sem vazamentos: nenhuma faixa, leitor, cronômetro, canal ou experimento restou');

  console.log('\nTUDO CERTO (modos do Capture Lab)');
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  await h.close();
}
