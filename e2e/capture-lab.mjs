// Capture Lab (navegador): padrão inalterado, prévia local, captura isolada (sem transmitir), gravador com
// restauração ao terminar/cancelar, exportação JSON local e restrição à equipe.
// As prioridades de CPU/GPU do app de desktop são testadas em e2e/desktop-lab-unit.mjs (Node) — aqui não há Electron.
// A "tela" é uma animação num canvas: prova o encanamento, NÃO prova FPS de jogo real.
// Uso: npm run build && node e2e/capture-lab.mjs
import { readFileSync } from 'node:fs';
import { assert, sleep, startHarness, step } from './_turbo-harness.mjs';

const h = await startHarness({ port: 3199, names: ['equipe', 'bia'], tag: 'capture-lab-', env: { PLATFORM_ADMINS: 'equipe' } });
try {
  const [equipeU, biaU] = h.users;
  const bench = JSON.stringify({ countdown: 1, seconds: 6 });
  const eq = await h.open(equipeU.token, { streamer: true, ls: { 'resenha.lab.bench': bench } });
  const bia = await h.open(biaU.token);
  const lab = (page) => page.evaluate(() => ({ ...window.__resenhaLab.getState(), desktopInfo: undefined }));
  const eng = (page) => page.evaluate(async () => {
    const s = await window.__resenhaVoice.benchEngineSample();
    return { source: s.source, transport: s.transport, previewOn: s.previewOn, lab: s.lab, probe: s.probe, turboAt: s.turbo?.at ?? null };
  });
  const DEFAULT = { cpuPriority: 'elevated', gpuPriority: 'elevated', preview: true, captureHeight: null, captureFps: null };

  // ---- 1) padrão: sem experimento nada muda ----
  let l = await lab(eq.page);
  assert(!l.applied && JSON.stringify(l.selected) === JSON.stringify(DEFAULT), `padrão = comportamento de sempre (${JSON.stringify(l)})`);
  assert(JSON.stringify((await eng(eq.page)).lab) === JSON.stringify(DEFAULT), 'o motor enxerga a configuração padrão');
  step('padrão: nenhum experimento aplicado, prévia ligada, prioridades "elevadas" (como sempre)');

  // ---- 2) restrito à equipe: usuário comum não tem o painel nem o endpoint ----
  assert((await bia.page.getByText('Capture Lab').count()) === 0, 'usuário comum não vê o Capture Lab');
  assert((await h.api('/admin/call-health', null, biaU.token)).status === 404, 'usuário comum não acessa o painel de saúde (404)');
  assert((await bia.page.evaluate(() => !!window.resenhaDesktop?.captureLab)) === false, 'fora do app de desktop não existe ponte de laboratório');
  step('usuário comum: sem painel, sem endpoint, sem ponte de laboratório');

  // ---- 3) precisa de algo para medir ----
  await eq.page.getByRole('button', { name: /^Denúncias/ }).click();
  await eq.page.getByRole('tab', { name: 'Saúde' }).click();
  await eq.page.getByText('Capture Lab (só neste aparelho)').waitFor();
  await eq.page.getByLabel('Preset da coleta').selectOption('TURBO_DEFAULT');
  await eq.page.getByRole('button', { name: /Iniciar coleta/ }).click();
  await eq.page.getByText(/Comece a transmitir/).waitFor({ timeout: 5000 });
  step('preset de transmissão sem transmitir: recusa com aviso claro (o BASELINE, sim, roda sem captura)');

  // ---- 4) captura isolada: lê e descarta; ninguém recebe nada ----
  const callBtn = eq.page.getByRole('button', { name: 'Iniciar captura isolada' });
  await callBtn.click();
  await h.waitFor(async () => (await eng(eq.page)).source === 'capture-only', 8000, 'captura isolada iniciada');
  await sleep(3500);
  const co = await eng(eq.page);
  assert(co.transport === 'capture-only' && co.probe && co.probe.readFps >= 20, `captura isolada lê quadros (${JSON.stringify(co.probe)})`);
  assert(co.probe.intervalHist.length > 0 && co.probe.intervalMs && co.probe.timestampCadenceFps > 20, 'e mede o intervalo entre quadros');
  assert(!co.previewOn, 'captura isolada não tem prévia');
  const iso = await eq.page.evaluate(() => {
    const v = window.__resenhaVoice;
    return { screenStream: !!v.screenStream, turbo: !!v.turbo, watchers: v.screenWatchers.size, pending: v.turboPending.size, sfu: !!v.sfuPub };
  });
  assert(!iso.screenStream && !iso.turbo && iso.watchers === 0 && !iso.sfu, `captura isolada não cria transmissão, codificador nem espectadores (${JSON.stringify(iso)})`);
  // o outro lado não vê "transmitindo": nenhum botão de assistir
  await bia.page.waitForTimeout(500);
  assert((await bia.page.getByRole('button', { name: 'Assistir transmissão' }).count()) === 0, 'quem está na call não vê transmissão nenhuma');
  assert((await bia.page.evaluate(() => window.__resenhaVoice.turboRecv.size)) === 0, 'e não recebe vídeo');
  const liveVoice = await h.api('/admin/call-health?days=1', null, equipeU.token);
  assert(liveVoice.live.streaming === 0, `o servidor também não conta transmissão (${JSON.stringify(liveVoice.live)})`);
  // parar libera tudo
  await eq.page.evaluate(() => (window.__tracks = window.__resenhaVoice.probeStream.getTracks()));
  await eq.page.getByRole('button', { name: 'Parar captura isolada' }).click();
  const freed = await eq.page.evaluate(() => ({ probe: window.__resenhaVoice.probe, stream: window.__resenhaVoice.probeStream, ended: window.__tracks.every((t) => t.readyState === 'ended'), active: window.__resenhaLab.getState().probeActive }));
  assert(freed.probe === null && freed.stream === null && freed.ended && !freed.active, `parar a captura isolada libera leitor, faixas e estado (${JSON.stringify(freed)})`);
  step('captura isolada: lê e descarta quadros, não transmite nem cria codificador/espectadores, ninguém vê nada, e libera tudo ao parar');

  // ---- 5) transmissão normal + prévia local controlável (bia assiste e não é afetada) ----
  await eq.page.getByRole('button', { name: 'Sala de voz' }).first().click().catch(() => {});
  await eq.page.evaluate(() => window.__resenhaVoice.startScreen());
  await h.waitFor(async () => (await eng(eq.page)).source === 'stream', 8000, 'transmissão iniciada');
  await bia.page.getByRole('button', { name: 'Assistir transmissão' }).click();
  await h.waitFor(async () => (await h.viewerState(bia.page)).turboRecv > 0, 15000, 'bia recebe pelo turbo');
  assert((await eng(eq.page)).previewOn === true, 'com o padrão, a prévia local aparece');
  await eq.page.evaluate(() => window.__resenhaLab.setState({ selected: { cpuPriority: 'elevated', gpuPriority: 'elevated', preview: false, captureHeight: null, captureFps: null }, applied: true }));
  await h.waitFor(async () => (await eng(eq.page)).previewOn === false, 4000, 'prévia desligada na hora');
  const fpsPreviewOff = await h.shownFps(bia.page, 2500);
  assert(fpsPreviewOff >= 30, `quem assiste continua recebendo normalmente com a prévia desligada (${fpsPreviewOff} FPS)`);
  await eq.page.evaluate(() => window.__resenhaLab.setState({ selected: { cpuPriority: 'elevated', gpuPriority: 'elevated', preview: true, captureHeight: null, captureFps: null }, applied: false }));
  await h.waitFor(async () => (await eng(eq.page)).previewOn === true, 4000, 'prévia volta');
  step('prévia local: desliga e volta na hora, sem afetar quem assiste');

  // ---- 6) coleta completa com restauração e exportação ----
  const select = (label, value) => eq.page.getByLabel(label).selectOption(value);
  await eq.page.getByRole('button', { name: /^Denúncias/ }).click().catch(() => {});
  await eq.page.getByRole('tab', { name: 'Saúde' }).click().catch(() => {});
  await select('Preset da coleta', 'TURBO_PREVIEW_OFF'); // o preset configura a prévia sozinho
  assert(!(await eq.page.getByLabel('Mostrar a prévia local da minha transmissão').isChecked()), 'escolher o preset desmarcou a prévia');
  await eq.page.getByLabel('Anotação da coleta').fill('teste local');
  await eq.page.getByRole('button', { name: /Iniciar coleta/ }).click();
  await h.waitFor(async () => (await lab(eq.page)).applied === true && (await eng(eq.page)).previewOn === false, 5000, 'o experimento escolhido vale durante a coleta');
  assert(await eq.page.getByRole('button', { name: 'Cancelar coleta' }).isVisible(), 'durante a coleta o botão vira "Cancelar"');
  assert(await eq.page.getByLabel('Prioridade de CPU').isDisabled(), 'e os controles ficam travados');
  // com outra janela na frente a coleta continua
  await bia.page.bringToFront();
  await eq.page.getByText(/Coleta concluída/).waitFor({ timeout: 25000 });
  l = await lab(eq.page);
  assert(!l.applied && JSON.stringify(l.selected) === JSON.stringify(DEFAULT), `ao terminar, tudo volta ao padrão (${JSON.stringify(l)})`);
  assert((await eng(eq.page)).previewOn === true, 'e a prévia local volta');
  const [download] = await Promise.all([eq.page.waitForEvent('download'), (async () => {
    await eq.page.getByLabel('FPS do jogo observado').fill('144');
    await eq.page.getByRole('button', { name: 'Exportar JSON' }).click();
  })()]);
  const file = download.suggestedFilename();
  assert(/^resenha-capture-lab-TURBO_PREVIEW_OFF-MONITOR-720P60-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.json$/.test(file), `nome do arquivo identifica preset, origem, resolução e FPS (${file})`);
  const rep = JSON.parse(readFileSync(await download.path(), 'utf8'));
  assert(rep.schema === 'resenha-capture-lab/2' && rep.preset === 'TURBO_PREVIEW_OFF' && rep.label === 'teste local' && rep.samples.length === 6, `relatório v2 com preset, anotação e 6 amostras (${rep.preset}/${rep.label}/${rep.samples.length})`);
  assert(rep.presetCheck.valid && rep.mode.observed === 'turbo', `o relatório confere com o preset e o modo observado é turbo (${JSON.stringify(rep.presetCheck)})`);
  assert(rep.config.requested.preview === false && rep.config.applied.preview === false && rep.config.applied.cpuPriority === 'elevated', 'separa configuração solicitada e aplicada');
  assert(rep.manual.gameFps === 144, `FPS do jogo informado à mão (${JSON.stringify(rep.manual)})`);
  const s0 = rep.samples[2];
  assert(s0.capture.readFps >= 30 && s0.capture.width === 1280 && s0.encode.fps >= 30 && s0.encode.codec, `amostra com captura, resolução e codificação (${JSON.stringify(s0.capture).slice(0, 160)})`);
  assert(rep.samples.every((x, i) => i === 0 || x.t > rep.samples[i - 1].t), 'timestamps monotônicos crescentes');
  // sem app de desktop: CPU/memória/janela/GPU são null, NUNCA zero
  assert(rep.samples.every((x) => x.process.totalCpuPct === null && x.process.resenhaMemMb === null && x.window === null && x.gpuUtilPct === null), 'métricas do app ausentes ficam null (não 0)');
  assert(rep.summary.cpu.total === null && rep.summary.memoryMb === null, 'o resumo também: null, não 0');
  assert(rep.summary.fps.encoded.n >= 4 && rep.summary.frameInterval.frames > 100 && rep.summary.frameInterval.p50Ms >= 15 && rep.summary.frameInterval.p50Ms <= 20, `resumo: FPS e percentis de intervalo entre quadros (${JSON.stringify(rep.summary.frameInterval)})`);
  assert(rep.environment.chromium && rep.environment.logicalCores > 0, 'ambiente: versões e hardware');
  const text = readFileSync(await download.path(), 'utf8');
  const hit = text.match(/\b\d{1,3}(\.\d{1,3}){3}\b/) ?? text.match(/\btoken\b|bearer|password|\bsenha\b|authorization/i);
  assert(!hit, `o arquivo não tem IP, token nem credencial (casou: ${hit?.[0]} em "${hit ? text.slice(Math.max(0, hit.index - 40), hit.index + 30).replace(/\s+/g, ' ') : ''}")`);
  assert(!/"(equipe|bia)"|Equipe|Bia/.test(text), 'nem nomes de pessoas');
  step('coleta: aplica o experimento, continua com outra janela na frente, restaura ao terminar e exporta JSON local sem dados pessoais');

  // ---- 7) cancelar restaura e descarta ----
  await eq.page.getByRole('button', { name: 'Descartar' }).click();
  await select('Preset da coleta', 'CUSTOM');
  await eq.page.getByLabel('Mostrar a prévia local da minha transmissão').uncheck();
  await eq.page.getByRole('button', { name: /Iniciar coleta/ }).click();
  await h.waitFor(async () => (await lab(eq.page)).applied === true, 5000, 'experimento aplicado');
  await sleep(2500);
  await eq.page.getByRole('button', { name: 'Cancelar coleta' }).click();
  await h.waitFor(async () => (await lab(eq.page)).applied === false && (await eng(eq.page)).previewOn === true, 5000, 'cancelar restaura o padrão');
  assert((await eq.page.getByText('Exportar JSON').count()) === 0, 'cancelar descarta as amostras (nada para exportar)');
  assert((await eq.page.getByRole('button', { name: /Iniciar coleta/ }).isVisible()), 'e o botão volta a "Iniciar coleta"');
  step('cancelar a coleta: restaura o padrão, descarta as amostras e libera os controles');

  // ---- 8) o turbo continua funcionando depois de parar e reiniciar (sem regressão) ----
  await eq.page.evaluate(() => window.__resenhaVoice.stopScreen());
  await sleep(2500);
  await eq.page.evaluate(() => window.__resenhaVoice.startScreen());
  await h.waitFor(async () => (await h.viewerState(bia.page)).turboRecv > 0 && (await h.viewerState(bia.page)).videoPlaying, 15000, 'bia volta ao turbo depois do reinício');
  const sn = await eq.page.evaluate(() => window.__resenhaVoice.transportSnapshot());
  assert(sn.length === 1 && sn[0].mode === 'turbo' && sn[0].state === 'active' && !sn[0].rtcVideo, `turbo ativo sem vídeo duplicado depois do reinício (${JSON.stringify(sn)})`);
  step('turbo continua funcionando depois de parar e reiniciar');

  console.log('\nTUDO CERTO (Capture Lab)');
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  await h.close();
}
