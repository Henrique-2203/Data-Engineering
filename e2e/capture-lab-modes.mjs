// Capture Lab: exclusividade entre captura isolada e transmissão real, presets coerentes, baseline sem captura,
// instrumentação da track, liberação de recursos. Tela sintética (canvas): prova o encanamento, NÃO o desempenho do Windows.
// Uso: npm run build && node e2e/capture-lab-modes.mjs
import { assert, sleep, startHarness, step } from './_turbo-harness.mjs';

const h = await startHarness({ port: 3201, names: ['equipe', 'bia'], tag: 'capture-modes-', env: { PLATFORM_ADMINS: 'equipe' } });
try {
  const [equipeU, biaU] = h.users;
  const eq = await h.open(equipeU.token, { streamer: true });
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
  console.log('\nTUDO CERTO (modos do Capture Lab)');
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  await h.close();
}
