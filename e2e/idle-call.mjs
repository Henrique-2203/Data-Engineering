// Proteção contra chamadas abandonadas, no servidor e no navegador de verdade (prazos encurtados por variáveis; a regra com os prazos
// reais está em idle-call-unit.ts). Uso: npm run build && node e2e/idle-call.mjs   (em partes: --regras, --tela, --fundo, --rede; e: xvfb-run -a node e2e/idle-call.mjs --electron)
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { io } from 'socket.io-client';
import { tempDir } from './_tmp.mjs';

const require = createRequire(import.meta.url);
const { chromium, devices, _electron } = require('playwright');
// partes independentes, para rodar ao mesmo tempo (cada uma com seu servidor): regras (só conexão), tela, fundo (segundo plano, reinício e
// celular), rede (confirmação perdida ou atrasada), electron. Sem nada: tudo menos o electron, em sequência
const ELECTRON = process.argv.includes('--electron');
const part = ['--regras', '--tela', '--fundo', '--rede'].findIndex((x) => process.argv.includes(x));
const REGRAS = !ELECTRON && (part < 0 || part === 0);
const TELA = !ELECTRON && (part < 0 || part === 1);
const FUNDO = !ELECTRON && (part < 0 || part === 2);
const REDE = !ELECTRON && (part < 0 || part === 3);
const PORT = ELECTRON ? 3322 : 3340 + part;
const BASE = `http://localhost:${PORT}`;
const shots = path.resolve('e2e/screenshots');
mkdirSync(shots, { recursive: true });
const step = (m) => console.log(`✓ ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (c, m) => {
  if (!c) throw new Error(`FALHOU: ${m}`);
};
const dir = tempDir('resenha-idle-');
let server;
const boot = async () => {
  server = spawn(process.execPath, ['--import', 'tsx', 'server/src/index.ts'], {
    env: {
      ...process.env, PORT: String(PORT), DATA_DIR: dir, PLATFORM_ADMINS: 'equipe', IDLE_CALL: '',
      IDLE_CALL_ALONE_MS: '8000', IDLE_CALL_INACTIVE_MS: '5000', IDLE_CALL_WARN_MS: '6000', IDLE_CALL_HIDDEN_WARN_MS: '14000', IDLE_CALL_RETRY_MS: '5000',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  server.stderr.on('data', (d) => /\[ice\]|BACKUP_KEY|chamadas abandonadas/.test(d) || process.stderr.write(`[server] ${d}`));
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return;
    } catch {}
    await sleep(500);
  }
};
let n = 1;
async function api(p, body, token, method) {
  const res = await fetch(`${BASE}/api${p}`, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.90.1.${n++ % 250}`, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json().catch(() => ({}))) };
}
/** um "app" mínimo: só a conexão, anotando os avisos */
const raw = (token, seen) =>
  new Promise((resolve) => {
    const s = io(BASE, { auth: { token }, transports: ['websocket'], forceNew: true, extraHeaders: { origin: BASE } });
    const u = { s, warns: [], cancels: 0, kicked: null };
    s.on('voice:idle-warning', (w) => {
      u.warns.push(w.id);
      if (seen) s.emit('voice:idle-seen', { id: w.id, how: seen });
    });
    s.on('voice:idle-cancel', () => u.cancels++);
    s.on('voice:kicked', (k) => (u.kicked = k));
    s.on('ready', () => resolve(u));
  });

let browser;
let app;
try {
  await boot();
  const reg = (u) => api('/auth/register', { username: u, password: 'Cor-Forte-Xis-42', displayName: u[0].toUpperCase() + u.slice(1), acceptTerms: true });
  const names = ['equipe', 'ana', 'bia', 'caio', 'duda', 'edu', 'fabi', 'gil', 'heitor'];
  const P = {};
  for (const u of names) P[u] = await reg(u);
  const { guild } = await api('/guilds', { name: 'Galera' }, P.ana.token);
  for (const u of names.slice(2)) await api(`/invites/${guild.inviteCode}/join`, {}, P[u].token);
  const texto = guild.channels.find((c) => c.type === 'text').id;
  const rooms = [guild.channels.find((c) => c.type === 'voice')];
  for (let i = 0; i < 6; i++) rooms.push((await api(`/guilds/${guild.id}/channels`, { name: `Sala ${i}`, type: 'voice' }, P.ana.token)).channel);
  assert(rooms.every((c) => c?.id), 'não criou os canais de voz');
  const setMode = async (mode) => {
    const r = await api('/admin/idle-call', { mode }, P.equipe.token, 'PUT');
    assert(r.status === 200 && r.mode === mode, `não mudou para ${mode}: ${JSON.stringify(r)}`);
    return r;
  };
  const join = (u, room) => u.s.emitWithAck('voice:join', { channelId: room.id, muted: true });

  if (REGRAS) {
    // ---------- permissão ----------
    assert((await api('/admin/idle-call')).status === 401, 'sem login');
    assert((await api('/admin/idle-call', null, P.ana.token)).status === 404, 'pessoa comum não vê');
    assert((await api('/admin/idle-call', { mode: 'on' }, P.ana.token, 'PUT')).status === 404, 'pessoa comum não muda');
    assert((await api('/admin/idle-call', { mode: 'xyz' }, P.equipe.token, 'PUT')).status === 400, 'modo inválido');
    assert((await api('/admin/idle-call', null, P.equipe.token)).mode === 'off', 'nasce desligada');
    step('nasce desligada; só a equipe vê e muda');

    // ---------- desligada e observação ----------
    const caio = await raw(P.caio.token, 'visible');
    assert((await join(caio, rooms[1])).idle === false, 'desligada: o app não deve mandar atividade');
    await sleep(17_000);
    assert(!caio.warns.length && !caio.kicked, 'desligada não avisa nem tira');
    await setMode('observe');
    await sleep(18_500);
    assert(!caio.warns.length && !caio.kicked, 'observando não avisa nem tira');
    const seen = await api('/admin/idle-call', null, P.equipe.token);
    assert(seen.totals.would_warn === 1 && seen.totals.would_remove === 1 && seen.totals.warned === 0, `contadores: ${JSON.stringify(seen.totals)}`);
    step('desligada não faz nada; observação só conta (1 aviso e 1 saída hipotéticos)');

    // ---------- ligada, vários casos ao mesmo tempo ----------
    await setMode('on');
    const U = { caio };
    for (const [u, how] of [['duda', null], ['edu', 'visible'], ['fabi', 'visible'], ['gil', 'visible'], ['heitor', 'visible']]) U[u] = await raw(P[u].token, how);
    assert((await join(U.duda, rooms[2])).idle === true, 'o app deveria saber que está ligada');
    await join(U.edu, rooms[3]);
    await join(U.fabi, rooms[3]);
    await join(U.gil, rooms[4]);
    U.gil.s.emit('voice:update', { camera: true });
    await join(U.heitor, rooms[5]);
    const alive = setInterval(() => U.heitor.s.emit('voice:activity', { lixo: 'x'.repeat(50) }), 3000);
    // tentativas de responder pelo aviso dos outros e entradas inválidas
    const attack = setInterval(() => {
      for (let id = 1; id < 12; id++) U.fabi.s.emit('voice:idle-keep', { id });
      for (const junk of [null, 'x', { id: 'a' }, { id: 1e99, how: 'visible' }, { id: 1, how: 'zzz' }]) U.fabi.s.emit('voice:idle-seen', junk);
      for (let i = 0; i < 50; i++) U.fabi.s.emit('voice:activity');
    }, 1000);
    await sleep(24_000); // 8 s sozinho + 6 s de aviso + 5 s de folga + o relógio de 2 em 2 s
    clearInterval(attack);
    assert(caio.kicked?.code === 'idle' && caio.warns.length === 1, `sozinho, mudo e parado deveria sair: ${JSON.stringify(caio.kicked)}`);
    assert(U.duda.warns.length >= 1 && !U.duda.kicked, 'aparelho que não confirma o aviso não pode sair');
    assert(!U.edu.warns.length && !U.fabi.warns.length, 'duas pessoas mudas não recebem aviso');
    assert(!U.gil.warns.length, 'câmera ligada não recebe aviso');
    assert(!U.heitor.warns.length, 'quem dá sinal de vida não recebe aviso');
    clearInterval(alive);
    assert(caio.s.connected, 'a conta continua conectada');
    assert((await api(`/channels/${texto}/messages`, { content: 'ainda estou aqui' }, P.caio.token)).status < 300, 'o chat continua');
    assert((await join(caio, rooms[1])).ok, 'pode voltar na hora');
    step('ligada: só quem está sozinho, mudo e parado sai; dupla, câmera, ativo e aparelho sem resposta ficam; volta na hora');

    // sessão encerrada: a pessoa some da call e do relógio
    await api('/auth/logout', {}, P.duda.token);
    await sleep(500);
    assert(!U.duda.s.connected, 'sessão revogada derruba a conexão');
    for (const u of Object.values(U)) u.s.disconnect();
    assert((await api('/health')).status === 200, 'servidor de pé depois das entradas inválidas');
    step('sessão revogada sai da call; entradas inválidas, repetidas ou de outra pessoa não têm efeito');
  }
  if (TELA || FUNDO || REDE)
    browser = await chromium.launch({
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
    });
  await setMode('on');

  const wire = (page) => {
    if (process.env.VERBOSE) page.on('websocket', (ws) => { ws.on('framesent', (f) => /voice:/.test(f.payload) && console.log(Math.round(performance.now()), '→', String(f.payload).slice(0, 140))); ws.on('framereceived', (f) => /voice:(idle|kick)/.test(f.payload) && console.log(Math.round(performance.now()), '←', String(f.payload).slice(0, 140))); });
    page.on('pageerror', (e) => console.log('[página]', e.message));
    return page;
  };
  const open = async (token, opts = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['microphone', 'camera'], ...opts });
    await ctx.addInitScript((t) => localStorage.setItem('resenha.token', t), token);
    const page = wire(await ctx.newPage());
    await page.goto(`${BASE}/app`);
    await page.waitForFunction(() => globalThis.__resenhaVoice);
    await page.locator('.server-rail, .rail, nav').first().waitFor();
    await sleep(1000);
    return page;
  };
  // entra na call pelo mesmo motor de voz que o botão usa; `mute` = microfone mudo (o microfone falso do teste fica apitando)
  const enter = (page, room, mute = true) =>
    page.evaluate(
      async ([id, m]) => {
        const v = globalThis.__resenhaVoice;
        await v.join(id);
        if (m) v.setMuted(true);
      },
      [room.id, mute],
    );
  const warn = (page) => page.getByRole('alertdialog', { name: 'Ainda está por aí?' });
  const gone = (page) => page.getByRole('alertdialog', { name: 'Você saiu da call' });
  const inCall = (page) => page.locator('.voice-panel').first().isVisible();

  if (TELA) {
    const page = await open(P.ana.token, { deviceScaleFactor: 2 });
    const talk = await open(P.edu.token);
    const quiet = await open(P.fabi.token);
    // janela atrás de outra / minimizada, com sons desligados: não há como a pessoa perceber
    await quiet.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('resenha.voiceSettings') ?? '{}');
      localStorage.setItem('resenha.voiceSettings', JSON.stringify({ ...s, sounds: false, notifications: false }));
    });
    await quiet.reload();
    await quiet.waitForFunction(() => globalThis.__resenhaVoice);
    await sleep(1500);
    await quiet.evaluate(() => (document.hasFocus = () => false));
    await enter(talk, rooms[2], false);
    await enter(quiet, rooms[3]);
    await enter(page, rooms[0]);
    await warn(page).waitFor({ timeout: 14_000 });
    const focused = () => page.evaluate(() => document.activeElement?.textContent);
    assert((await focused()) === 'Continuar na chamada', `o foco deveria estar em Continuar (está em ${await focused()})`);
    assert(/^0:0\d$/.test(await page.locator('.idle-count').innerText()), 'mostra a contagem');
    await page.screenshot({ path: path.join(shots, 'call-abandonada-aviso.png') });
    await page.keyboard.press('Enter');
    await warn(page).waitFor({ state: 'detached', timeout: 3000 });
    await sleep(7000);
    assert(!(await warn(page).count()) && (await inCall(page)), 'Continuar reinicia o período inteiro');
    step('navegador: aviso com contagem, foco em "Continuar" e resposta pelo teclado');

    await warn(page).waitFor({ timeout: 8000 });
    const bia = await raw(P.bia.token);
    await join(bia, rooms[0]);
    await warn(page).waitFor({ state: 'detached', timeout: 3000 });
    bia.s.emit('voice:leave');
    await sleep(1000);
    await warn(page).waitFor({ timeout: 14_000 });
    await page.mouse.click(5, 400); // mexeu no app (fora do aviso)
    await warn(page).waitFor({ state: 'detached', timeout: 3000 });
    assert(await inCall(page), 'continua na call');
    step('navegador: alguém entrar, ou mexer no Resenha, fecha o aviso');

    await warn(page).waitFor({ timeout: 14_000 });
    await gone(page).waitFor({ timeout: 18_000 }); // 6 s de aviso + 5 s de folga + confirmação e relógio
    assert(!(await inCall(page)), 'saiu da call');
    await page.screenshot({ path: path.join(shots, 'call-abandonada-saiu.png') });
    // a internet oscila depois: não entra de novo sozinho
    await page.context().setOffline(true);
    await sleep(1500);
    await page.context().setOffline(false);
    await sleep(4000);
    assert(!(await inCall(page)), 'não pode voltar sozinho para a call');
    await gone(page).getByRole('button', { name: 'Voltar para a call' }).click();
    await page.locator('.voice-panel').first().waitFor({ timeout: 8000 });
    assert(!(await gone(page).count()), 'a explicação some ao voltar');
    step('navegador: sem resposta sai só da call, com explicação; não volta sozinho; volta com um clique');

    assert(await inCall(talk), 'quem está falando (som no microfone) não pode sair');
    assert(await inCall(quiet), 'quem não tinha como perceber o aviso não pode sair');
    step('navegador: quem fala fica; janela em segundo plano sem som nem notificação também fica');
    await page.context().close();
    await talk.context().close();
    await quiet.context().close();
  }

  if (FUNDO) {
    const page = await open(P.ana.token);
    await enter(page, rooms[0]);

    // em segundo plano, com som: prazo maior, e tempo cheio ao voltar
    await page.evaluate(() => (document.hasFocus = () => false));
    await warn(page).waitFor({ timeout: 16_000 });
    await sleep(8500);
    assert(await inCall(page), 'em segundo plano o prazo é maior');
    await page.evaluate(() => {
      delete document.hasFocus;
      window.dispatchEvent(new Event('focus'));
    });
    await warn(page).getByRole('button', { name: 'Continuar na chamada' }).click();
    await warn(page).waitFor({ state: 'detached' });
    assert(await inCall(page), 'continua na call');
    step('navegador: em segundo plano toca som e espera mais; ao voltar dá para responder');

    // o servidor reinicia com a pessoa na call; a escolha da equipe continua valendo, e a contagem recomeça
    server.kill();
    await sleep(1000);
    await boot();
    assert((await api('/admin/idle-call', null, P.equipe.token)).mode === 'on', 'a configuração sobrevive ao reinício');
    await warn(page).waitFor({ timeout: 40_000 });
    // desligar na hora (volta atrás imediata)
    await setMode('off');
    await warn(page).waitFor({ state: 'detached', timeout: 2000 });
    await sleep(10_000);
    assert(await inCall(page), 'desligada: ninguém sai');
    step('servidor reinicia: volta para a call e conta do zero; desligar no painel fecha o aviso na hora');

    await setMode('on');
    const cel = await open(P.gil.token, { ...devices['Pixel 7'], permissions: ['microphone'] });
    await enter(cel, rooms[4]);
    await warn(cel).waitFor({ timeout: 14_000 });
    await cel.screenshot({ path: path.join(shots, 'call-abandonada-celular.png') });
    const box = await warn(cel).boundingBox();
    assert(box.x >= 0 && box.x + box.width <= cel.viewportSize().width, 'o aviso cabe na tela do celular');
    await warn(cel).getByRole('button', { name: 'Sair da chamada' }).tap();
    await warn(cel).waitFor({ state: 'detached' });
    await sleep(500);
    assert(!(await gone(cel).count()), 'quem saiu por conta própria não vê explicação');
    step('celular (simulado): o aviso cabe na tela e "Sair da chamada" funciona');

    const painel = await open(P.equipe.token);
    await painel.getByRole('button', { name: /^Denúncias/ }).first().click();
    await painel.getByRole('tab', { name: 'Saúde' }).click();
    const modo = painel.getByRole('combobox', { name: 'Chamadas abandonadas' });
    assert((await modo.inputValue()) === 'on', 'o painel mostra o modo atual');
    await modo.selectOption('observe');
    await painel.getByText('Chamadas abandonadas: só observando.').waitFor();
    await modo.scrollIntoViewIfNeeded();
    await painel.screenshot({ path: path.join(shots, 'call-abandonada-painel.png') });
    await modo.selectOption('on');
    await painel.getByRole('alertdialog').getByRole('button').first().click(); // desistiu de ligar
    assert((await modo.inputValue()) === 'observe', 'ligar pede confirmação');
    assert((await api('/admin/idle-call', null, P.equipe.token)).mode === 'observe', 'o servidor guardou a escolha');
    step('painel da equipe: troca o modo na hora; ligar para todos pede confirmação');
  }
  if (REDE) {
    // rede ruim entre o app e o servidor: segura, atrasa ou some com mensagens escolhidas
    const net = { up: () => 0, down: () => 0, keeps: 0, cut: null }; // devolve ms de atraso, ou null para sumir com a mensagem
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['microphone'], deviceScaleFactor: 2 });
    await ctx.addInitScript((t) => localStorage.setItem('resenha.token', t), P.ana.token);
    const page = wire(await ctx.newPage());
    await page.routeWebSocket(/socket\.io/, (ws) => {
      const srv = ws.connectToServer();
      const via = (rule, send) => (m) => {
        const late = rule(String(m));
        if (late === null) return;
        late ? setTimeout(() => send(m), late) : send(m);
      };
      ws.onMessage(via((m) => (m.includes('voice:idle-keep') && net.keeps++, net.up(m)), (m) => srv.send(m)));
      srv.onMessage(via((m) => net.down(m), (m) => ws.send(m)));
      net.cut = () => ws.close();
    });
    await page.goto(`${BASE}/app`);
    await page.waitForFunction(() => globalThis.__resenhaVoice);
    await sleep(1500);
    await enter(page, rooms[0]);
    const isKeep = (m) => m.includes('voice:idle-keep');
    const button = () => warn(page).getByRole('button').first();
    const total = async (c) => (await api('/admin/idle-call', null, P.equipe.token)).totals[c];

    // pedido perdido: não fecha fingindo que deu certo; clique repetido não manda de novo; dá para tentar outra vez
    await warn(page).waitFor({ timeout: 14_000 });
    net.up = (m) => (isKeep(m) ? null : 0);
    await button().click();
    await warn(page).getByText('Confirmando…').waitFor({ timeout: 1000 });
    for (let i = 0; i < 5; i++) await button().click({ force: true });
    assert(net.keeps === 1, `clique repetido mandou ${net.keeps} pedidos`);
    await warn(page).getByRole('alert').waitFor({ timeout: 7000 });
    assert((await button().innerText()) === 'Tentar de novo', 'oferece tentar de novo');
    await page.screenshot({ path: path.join(shots, 'call-abandonada-sem-confirmacao.png') });
    net.up = () => 0;
    await button().click();
    await warn(page).waitFor({ state: 'detached', timeout: 2000 });
    await sleep(6000);
    assert((await inCall(page)) && !(await gone(page).count()), 'confirmado na segunda tentativa: fica na call');
    step('rede: pedido perdido não fecha o aviso, clique repetido não duplica, e "Tentar de novo" funciona até no fim do prazo');

    // o servidor confirmou, mas a resposta sumiu (o cancelamento também): repetir recebe o mesmo sim
    await warn(page).waitFor({ timeout: 14_000 });
    const before = await total('continued');
    net.down = (m) => (/^43\d/.test(m) || m.includes('voice:idle-cancel') ? null : 0);
    await button().click();
    await warn(page).getByRole('alert').waitFor({ timeout: 7000 });
    net.down = () => 0;
    await button().click();
    await warn(page).waitFor({ state: 'detached', timeout: 2000 });
    assert((await total('continued')) === before + 1, 'conta uma confirmação só');
    assert((await inCall(page)) && !(await gone(page).count()), 'quem o servidor confirmou não sai');
    step('rede: resposta perdida depois de o servidor confirmar; repetir é aceito, sem contar duas vezes, e ninguém sai');

    // clique no último segundo, com o pedido demorando 3 s no caminho
    await warn(page).waitFor({ timeout: 14_000 });
    await page.waitForFunction(() => document.querySelector('.idle-count')?.textContent === '0:01');
    net.up = (m) => (isKeep(m) ? 3000 : 0);
    await button().click();
    await sleep(2000);
    assert(await warn(page).count(), 'enquanto não confirma, o aviso fica');
    await warn(page).waitFor({ state: 'detached', timeout: 4000 });
    await sleep(3500);
    assert((await inCall(page)) && !(await gone(page).count()), 'clicou no fim do prazo: fica na call');
    step('rede: clique no último segundo com 3 s de atraso vale');

    // atrasado demais: a pessoa vê a verdade (saiu), nunca uma confirmação falsa
    await warn(page).waitFor({ timeout: 14_000 });
    await page.waitForFunction(() => document.querySelector('.idle-count')?.textContent === '0:01');
    net.up = (m) => (isKeep(m) ? 9000 : 0);
    await button().click();
    await gone(page).waitFor({ timeout: 9000 });
    net.up = () => 0;
    await sleep(4000); // o pedido atrasado chega agora: não pode mudar nada
    assert((await gone(page).count()) && !(await inCall(page)), 'pedido atrasado não reabre nem confirma nada');
    await gone(page).getByRole('button', { name: 'Voltar para a call' }).click();
    await page.locator('.voice-panel').first().waitFor({ timeout: 8000 });
    step('rede: atraso maior que a folga mostra a saída de verdade, com "Voltar para a call"');

    // a conexão cai no meio da confirmação: volta para a call, com a contagem do zero e sem aviso velho
    await warn(page).waitFor({ timeout: 14_000 });
    net.up = (m) => (isKeep(m) ? null : 0);
    await button().click();
    await sleep(500);
    net.up = () => 0;
    net.cut();
    await warn(page).waitFor({ state: 'detached', timeout: 5000 });
    await sleep(5500);
    assert((await inCall(page)) && !(await warn(page).count()) && !(await gone(page).count()), 'reconectou na call, sem aviso velho');
    await ctx.close();
    step('rede: conexão cai durante a confirmação; volta para a call com a contagem do zero');
  }
  if (ELECTRON) {
    app = await _electron.launch({
      executablePath: path.resolve('desktop/node_modules/electron/dist/electron'),
      args: [path.resolve('desktop'), `--url=${BASE}`, `--profile=${tempDir('resenha-idle-app-')}`, '--no-sandbox', '--use-fake-device-for-media-stream'],
      env: { ...process.env, ELECTRON_ENABLE_LOGGING: '0' },
    });
    const page = wire(await app.firstWindow());
    await page.waitForURL(`${BASE}/**`, { timeout: 30000 });
    await page.evaluate((t) => localStorage.setItem('resenha.token', t), P.ana.token);
    await page.reload();
    await page.waitForFunction(() => globalThis.__resenhaVoice);
    await sleep(2500);
    await enter(page, rooms[0]);
    // o Playwright finge que toda janela tem foco: aqui interessa o foco de verdade
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
    await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((x) => x.isVisible()) ?? BrowserWindow.getAllWindows()[0];
      w.blur();
      w.minimize();
    });
    await sleep(500);
    console.log('  janela minimizada →', await page.evaluate(() => ({ visivel: document.visibilityState, foco: document.hasFocus() })));
    await warn(page).waitFor({ state: 'attached', timeout: 14_000 });
    await sleep(8500);
    assert(await page.evaluate(() => !!document.querySelector('.voice-panel')), 'minimizado: o prazo é o maior, não o curto');
    await gone(page).waitFor({ state: 'attached', timeout: 20_000 });
    assert(await page.evaluate(() => !!document.querySelector('.channel-list, .sidebar, nav')), 'continua logado');
    step('app de computador (Electron, minimizado): avisa com som, espera o prazo maior e sai só da call');
  }
  console.log('\nCHAMADAS ABANDONADAS: TUDO CERTO');
} catch (err) {
  console.error(err);
  // retrato do que estava na tela na hora da falha
  for (const c of browser?.contexts() ?? []) for (const p of c.pages()) await p.screenshot({ path: path.join(shots, `falha-idle-${n++}.png`) }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser?.close();
  await app?.close().catch(() => {});
  server.kill();
}
process.exit();
