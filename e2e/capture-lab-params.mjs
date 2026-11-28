// Capture Lab: os parâmetros pedidos no painel (resolução e FPS) CHEGAM à API de captura, e uma coleta nunca é
// apresentada como válida se a captura foi feita com outros parâmetros. Tela sintética (canvas): prova o encanamento.
// Uso: npm run build && node e2e/capture-lab-params.mjs
import { readFileSync } from 'node:fs';
import { assert, sleep, startHarness, step } from './_turbo-harness.mjs';

const h = await startHarness({ port: 3203, names: ['equipe', 'bia'], tag: 'capture-params-', env: { PLATFORM_ADMINS: 'equipe' } });
try {
  const [equipeU] = h.users;
  const eq = await h.open(equipeU.token, { streamer: true, ls: { 'resenha.lab.bench': JSON.stringify({ countdown: 1, seconds: 4 }) } });
  await eq.page.getByRole('button', { name: /^Denúncias/ }).click();
  await eq.page.getByRole('tab', { name: 'Saúde' }).click();
  await eq.page.getByText('Capture Lab (só neste aparelho)').waitFor();

  const pick = (label, value) => eq.page.getByLabel(label).selectOption(value);
  /** o que o motor diz que PEDIU e o que de fato chegou na API getDisplayMedia */
  const sent = () => eq.page.evaluate(() => ({ request: window.__resenhaVoice.captureDescribe?.request ?? null, api: window.__lastConstraints, track: window.__resenhaVoice.captureDescribe?.track?.settings ?? null }));

  // ---- REPRODUÇÃO do fluxo do operador: escolhe 1080p30 no painel e inicia a captura isolada ----
  await pick('Resolução pedida à captura', '1080');
  await pick('FPS pedido à captura', '30');
  await eq.page.getByRole('button', { name: 'Iniciar captura isolada' }).click();
  await h.waitFor(async () => (await sent()).request, 8000, 'captura isolada iniciou');
  const a = await sent();
  console.log('  pedido ao navegador:', JSON.stringify({ requestFps: a.request.fps, requestHeight: a.request.height, apiFps: a.api?.frameRate, apiHeight: a.api?.height, trackFps: a.track?.frameRate, trackHeight: a.track?.height }));
  assert(a.request.fps === 30 && a.request.height === 1080, `a captura isolada iniciada pelo painel pede o que o painel mostra: 1080p30 (veio ${a.request.height}p${a.request.fps})`);
  assert(a.api.frameRate.ideal === 30 && a.api.frameRate.max === 30 && a.api.height.ideal === 1080, `e o valor chegou à API getDisplayMedia (${JSON.stringify(a.api)})`);
  assert(a.track.frameRate === 30 && a.track.height === 1080, `e a faixa concedida confere (${JSON.stringify(a.track)})`);
  step('1080p30 escolhido no painel chega à API de captura');

  console.log('\nTUDO CERTO (parâmetros do Capture Lab)');
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  await h.close();
}
