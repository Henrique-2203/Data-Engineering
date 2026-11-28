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

  // ---- 1080p60, 720p60, e encerrar para iniciar outra com parâmetros diferentes ----
  const stopProbe = async () => {
    await eq.page.getByRole('button', { name: 'Parar captura isolada' }).click();
    await h.waitFor(async () => !(await sent()).request, 5000, 'captura isolada parou');
  };
  const startProbe = async (height, fps) => {
    await pick('Resolução pedida à captura', height === null ? '' : String(height));
    await pick('FPS pedido à captura', fps === null ? '' : String(fps));
    await eq.page.getByRole('button', { name: 'Iniciar captura isolada' }).click();
    await h.waitFor(async () => (await sent()).request, 8000, 'captura isolada iniciou');
    return sent();
  };
  const expectSent = (r, height, fps, label) => {
    assert(r.request.height === height && r.request.fps === fps, `${label}: pedido ${height}p${fps} (veio ${r.request.height}p${r.request.fps})`);
    assert(r.api.frameRate.max === fps && r.api.height.ideal === height, `${label}: a API recebeu ${height}p${fps} (${JSON.stringify(r.api)})`);
    assert(r.track.frameRate === fps && r.track.height === height, `${label}: a faixa concedeu ${height}p${fps} (${JSON.stringify(r.track)})`);
  };
  await stopProbe();
  expectSent(await startProbe(1080, 60), 1080, 60, '1080p60');
  step('1080p60 chega à API de captura');
  await stopProbe();
  expectSent(await startProbe(720, 60), 720, 60, '720p60');
  step('720p60 chega à API de captura');
  await stopProbe();
  expectSent(await startProbe(1080, 30), 1080, 30, 'depois de encerrar, 1080p30');
  await stopProbe();
  const def = await startProbe(null, null);
  assert(def.request.overrides.height === false && def.request.overrides.fps === false, `sem escolha no painel a captura usa o padrão e diz isso (${JSON.stringify(def.request.overrides)})`);
  step('encerrar e iniciar outra captura com parâmetros diferentes (ou o padrão) funciona sempre');

  // ---- mudar os controles com uma captura já existente: aviso na hora e a coleta é bloqueada ----
  await stopProbe();
  await startProbe(720, 60);
  await pick('Resolução pedida à captura', '1080');
  await pick('FPS pedido à captura', '30');
  await eq.page.getByLabel('Preset da coleta').selectOption('CUSTOM');
  const alert1 = eq.page.getByRole('alert').filter({ hasText: 'As restrições só valem quando a captura COMEÇA' });
  await alert1.waitFor({ timeout: 4000 });
  assert(/1080p/.test(await alert1.textContent()) && /720p/.test(await alert1.textContent()), `o aviso diz declarado x iniciado (${await alert1.textContent()})`);
  assert(await eq.page.getByRole('button', { name: /Iniciar coleta/ }).isDisabled(), 'e o botão de coleta fica bloqueado');
  // a trava vale também por baixo da interface (a coleta recusa mesmo sem o botão)
  await eq.page.evaluate(() => window.__resenhaBench.start({ preset: 'CUSTOM', label: '', durationSec: 30 }));
  await eq.page.getByText(/A captura em andamento não tem os parâmetros declarados/).waitFor({ timeout: 4000 });
  assert(!(await eq.page.evaluate(() => window.__resenhaLab.getState().applied)), 'a coleta recusada não aplicou nem deixou experimento ligado');
  step('mudar os controles com captura existente: aviso claro, botão bloqueado e a coleta recusa (sem rodar 60 s com parâmetros errados)');

  // ---- preset sem parâmetros de captura declarados com captura iniciada com parâmetros do laboratório ----
  await eq.page.getByLabel('Preset da coleta').selectOption('CAPTURE_ONLY');
  await eq.page.evaluate(() => window.__resenhaBench.start({ preset: 'CAPTURE_ONLY', label: '', durationSec: 30 }));
  await eq.page.getByRole('status').filter({ hasText: /o experimento declara o padrão, mas a captura foi iniciada com 720p \(do laboratório\)/ }).waitFor({ timeout: 4000 });
  step('CAPTURE_ONLY declara o padrão: captura iniciada com 720p do laboratório é recusada');

  // ---- coleta válida: declarado = enviado à API = concedido; nome do arquivo identifica tudo ----
  await stopProbe();
  await startProbe(1080, 30);
  const runCustom = async ({ during } = {}) => {
    await eq.page.getByLabel('Preset da coleta').selectOption('CUSTOM');
    await eq.page.getByRole('button', { name: /Iniciar coleta/ }).click();
    if (during) {
      await sleep(2500);
      await during();
    }
    await eq.page.getByText(/Coleta concluída/).waitFor({ timeout: 30000 });
    const [download] = await Promise.all([eq.page.waitForEvent('download'), eq.page.getByRole('button', { name: 'Exportar JSON' }).click()]);
    const text = readFileSync(await download.path(), 'utf8');
    await eq.page.getByRole('button', { name: 'Descartar' }).click();
    return { rep: JSON.parse(text), text, file: download.suggestedFilename() };
  };
  await pick('Resolução pedida à captura', '1080');
  await pick('FPS pedido à captura', '30');
  const ok = await runCustom();
  assert(ok.rep.presetCheck.valid && ok.rep.capture.check.internal.length === 0 && ok.rep.capture.check.browser.length === 0, `coleta válida: declarado = enviado = concedido (${JSON.stringify([ok.rep.presetCheck, ok.rep.capture.check])})`);
  assert(ok.rep.config.applied.captureHeight === 1080 && ok.rep.config.applied.captureFps === 30 && ok.rep.capture.start.request.fps === 30 && ok.rep.capture.start.request.height === 1080 && ok.rep.capture.start.track.settings.frameRate === 30, 'o relatório registra declarado, enviado e concedido iguais');
  assert(/^resenha-capture-lab-CUSTOM-MONITOR-1080P30-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.json$/.test(ok.file), `nome do arquivo identifica preset, origem, resolução e FPS (${ok.file})`);
  assert(!/screen:\d|window:\d/.test(ok.text) && !/"(deviceId|groupId)"/.test(ok.text), 'sem ids de origem nem títulos de janela');
  step('coleta válida: declarado = enviado à API = concedido, e o arquivo se chama CUSTOM-MONITOR-1080P30');

  // ---- captura reiniciada NO MEIO da coleta com outros parâmetros: relatório inválido ----
  await pick('Resolução pedida à captura', '1080');
  await pick('FPS pedido à captura', '30');
  const restarted = await runCustom({
    during: async () => {
      await eq.page.evaluate(async () => {
        window.__resenhaVoice.stopCaptureOnly('teste');
        await window.__resenhaVoice.startCaptureOnly({ captureHeight: 720, captureFps: 60 });
      });
    },
  });
  assert(!restarted.rep.presetCheck.valid && restarted.rep.presetCheck.reasons.some((r) => /reiniciada durante a coleta/.test(r)), `captura reiniciada no meio: relatório INVÁLIDO (${JSON.stringify(restarted.rep.presetCheck.reasons)})`);
  assert(/-INVALIDO-/.test(restarted.file), `arquivo marcado como inválido (${restarted.file})`);
  step('captura reiniciada no meio da coleta: relatório inválido com o motivo');

  // ---- limitação legítima do navegador: aviso, não invalida ----
  await stopProbe().catch(() => {});
  await eq.page.evaluate(() => (window.__grantOverride = { height: 720, frameRate: 30 }));
  await startProbe(1080, 30);
  await pick('Resolução pedida à captura', '1080');
  await pick('FPS pedido à captura', '30');
  const limited = await runCustom();
  assert(limited.rep.presetCheck.valid && limited.rep.capture.check.internal.length === 0, `o Resenha enviou o declarado: não é falha interna (${JSON.stringify(limited.rep.capture.check)})`);
  assert(limited.rep.capture.check.browser.some((w) => /concedeu 720p/.test(w)) && limited.rep.presetCheck.warnings.some((w) => /limitação do navegador/.test(w)), `mas o navegador concedeu outra resolução: aviso de limitação (${JSON.stringify(limited.rep.presetCheck.warnings)})`);
  await eq.page.evaluate(() => (window.__grantOverride = null));
  step('limitação do navegador (concedeu outra resolução) vira aviso, separada da falha interna');

  console.log('\nTUDO CERTO (parâmetros do Capture Lab)');
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  await h.close();
}
