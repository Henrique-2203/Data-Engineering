// Avatar & Presence 2.0 (telas): seletor de status (popover no PC, folha no celular), indicador híbrido, prioridade de atividade,
// anel + insígnia em vários tamanhos, tema claro/escuro, "reduzir movimento", barra do celular com 5 itens e Suporte dentro de Você.
// Uso: npm run build && node e2e/presence-ui.mjs   (sobe o próprio servidor, banco temporário, dados fictícios)
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { io } from 'socket.io-client';
import { tempDir } from './_tmp.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PORT = 3342;
const BASE = `http://localhost:${PORT}`;
const shots = path.resolve('e2e/screenshots');
mkdirSync(shots, { recursive: true });
const step = (m) => console.log(`✓ ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (c, m) => {
  if (!c) throw new Error(`FALHOU: ${m}`);
};
const COLORS = { online: 'rgb(61, 220, 151)', busy: 'rgb(240, 90, 99)', away: 'rgb(242, 190, 66)', unavailable: 'rgb(133, 144, 159)' };
const server = spawn(process.execPath, ['--import', 'tsx', 'server/src/index.ts'], {
  env: { ...process.env, PORT: String(PORT), DATA_DIR: tempDir('resenha-presui-'), PLATFORM_ADMINS: 'equipe', PRESENCE_AUTO_AWAY_MS: '3600000' },
  stdio: ['ignore', 'ignore', 'pipe'],
});
server.stderr.on('data', (d) => /\[ice\]|BACKUP_KEY/.test(d) || process.stderr.write(`[server] ${d}`));
const api = async (p, body, token, method) => {
  const res = await fetch(`${BASE}/api${p}`, { method: method ?? (body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, ...(await res.json().catch(() => ({}))) };
};

let browser;
let callSocket;
try {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) break;
    } catch {}
    await sleep(500);
  }
  const reg = (u, d) => api('/auth/register', { username: u, password: 'Cor-Forte-Xis-42', displayName: d, acceptTerms: true });
  const equipe = await reg('equipe', 'Equipe');
  const ana = await reg('ana', 'Ana');
  const bia = await reg('bia', 'Bia');
  const { guild } = await api('/guilds', { name: 'Galera' }, ana.token);
  await api(`/invites/${guild.inviteCode}/join`, {}, bia.token);
  await api('/admin/apoio', { enabled: true, pixKey: '7d3c2a1b-4e5f-4a6b-8c9d-0e1f2a3b4c5d', name: 'Resenha', city: 'Sao Paulo', deadline: '2026-12-17', minCents: 500, goalSupporters: 10, goalCents: 10000 }, equipe.token, 'PUT');
  await api('/apoio', null, ana.token);
  await api('/apoio/claim', {}, ana.token);
  await api(`/admin/apoio/${ana.user.id}/confirm`, {}, equipe.token);
  assert((await api('/apoio/ring', { ring: 'raiz' }, ana.token)).status === 200, 'Ana (fundadora fictícia) escolhe o anel Raiz');

  browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const open = async (token, w = 1280, h = 860, opts = {}) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, ...opts });
    await ctx.addInitScript((t) => { localStorage.setItem('resenha.token', t); localStorage.setItem('resenha.androidBanner', '1'); }, token);
    if (opts.isMobile) await ctx.addInitScript(() => localStorage.setItem('resenha.layout', 'novo'));
    const page = await ctx.newPage();
    page.on('pageerror', (e) => console.error('[pageerror]', e.message));
    await page.goto(`${BASE}/app`);
    await page.getByRole('dialog', { name: 'Novidades do Resenha' }).getByRole('button', { name: 'Entendi' }).click({ timeout: 2500 }).catch(() => {});
    return page;
  };

  // ---------- Início no celular: um indicador e somente calls visíveis em servidores em comum ----------
  await api('/friends', { username: 'bia' }, ana.token);
  await api(`/friends/${ana.user.id}/accept`, {}, bia.token);
  const { dm } = await api('/dms', { userId: bia.user.id }, ana.token);
  const { guild: otherGuild } = await api('/guilds', { name: 'Outro servidor' }, ana.token);
  const { channel: privateVoice } = await api(`/guilds/${guild.id}/channels`, {
    name: 'Voz reservada', type: 'voice', allowedRoleIds: [],
  }, ana.token);
  callSocket = io(BASE, { auth: { token: ana.token }, transports: ['websocket'] });
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('A sessão de voz não conectou')), 5000);
    callSocket.once('ready', () => { clearTimeout(timeout); resolve(); });
  });
  const mobileHome = await open(bia.token, 390, 844, { hasTouch: true, isMobile: true });
  const homeNav = mobileHome.getByRole('navigation', { name: 'Seções do Resenha' });
  const anaOnline = mobileHome.locator('.home-online').getByRole('button', { name: 'Conversar com Ana', exact: true });
  const indicator = anaOnline.locator('.av-indicator');
  const goToMobileHome = () => homeNav.getByRole('button', { name: 'Início', exact: true }).click({ timeout: 8000 });
  const join = async (channelId) => {
    const result = await callSocket.timeout(5000).emitWithAck('voice:join', { channelId });
    assert(result.ok, 'Ana entrou na chamada do teste');
  };
  await goToMobileHome();
  await indicator.and(mobileHome.locator('[data-presence="online"][data-symbol="dot"]')).waitFor({ timeout: 8000 });
  await join(guild.channels.find((c) => c.type === 'voice').id);
  await indicator.and(mobileHome.locator('[data-presence="online"][data-symbol="voice"]')).waitFor({ timeout: 8000 });
  assert(await indicator.count() === 1, 'uma única presença no avatar em call');
  assert(await anaOnline.locator('.home-online-tag, .presence').count() === 0, 'sem selo ou bolinha adicional no avatar');
  assert(await indicator.locator('svg').count() === 1, 'o ícone da call é desenhado');
  assert(await indicator.evaluate((el) => el.style.backgroundColor) === COLORS.online, 'a call de quem está online fica verde');
  await mobileHome.screenshot({ path: path.join(shots, 'presence-home-mobile.png') });
  for (const [channelId, scenario] of [
    [privateVoice.id, 'sala sem acesso'],
    [otherGuild.channels.find((c) => c.type === 'voice').id, 'servidor sem vínculo'],
    [dm.id, 'ligação em mensagem direta'],
  ]) {
    await join(channelId);
    await mobileHome.reload();
    await goToMobileHome();
    await indicator.and(mobileHome.locator('[data-presence="online"][data-symbol="dot"]')).waitFor({ timeout: 8000 });
    assert(await anaOnline.locator('.home-online-tag, [data-symbol="voice"]').count() === 0, `nenhuma indicação de call: ${scenario}`);
  }
  callSocket.disconnect();
  await mobileHome.context().close();
  step('Início mobile: um indicador verde para call em sala acessível de servidor em comum; presença simples nos outros casos');

  const pa = await open(ana.token);
  const pb = await open(bia.token);
  for (const p of [pa, pb]) await p.getByRole('button', { name: 'Galera' }).first().click();

  // ---------- seletor no avatar (PC) ----------
  const trig = pa.getByTestId('presence-trigger');
  await trig.waitFor();
  assert(/Online/.test(await trig.getAttribute('aria-label')), 'começa Online');
  await trig.click();
  const menu = pa.getByTestId('presence-menu');
  await menu.waitFor();
  const items = menu.getByRole('menuitemradio');
  assert((await items.count()) === 4, 'quatro opções');
  assert((await menu.locator('[aria-checked="true"]').getAttribute('data-status')) === 'online', 'Online marcado');
  for (const n of ['Online', 'Ocupado', 'Ausente', 'Indisponível']) await menu.getByText(n, { exact: true }).waitFor();
  await pa.keyboard.press('Escape');
  await menu.waitFor({ state: 'detached' });
  assert(await trig.evaluate((el) => el === document.activeElement), 'Esc devolve o foco ao avatar');
  step('PC: popover no avatar com 4 opções, item marcado, Esc fecha e devolve o foco');

  const setStatus = async (page, label) => {
    await page.getByTestId('presence-trigger').click();
    await page.getByTestId('presence-menu').getByRole('menuitemradio', { name: new RegExp(label) }).click();
  };
  const anaInd = () => pb.locator('.member', { hasText: 'Ana' }).first().locator('.av-indicator');
  const bobSees = async (status) => {
    // o que a Bia enxerga do avatar da Ana na lista de membros
    await anaInd().and(pb.locator(`[data-presence="${status}"]`)).waitFor({ timeout: 8000 });
    return anaInd();
  };
  for (const [label, st] of [['Ocupado', 'busy'], ['Ausente', 'away'], ['Online', 'online']]) {
    await setStatus(pa, label);
    const ind = await bobSees(st);
    await sleep(450); // termina a transição de cor
    assert((await ind.evaluate((el) => getComputedStyle(el).backgroundColor)) === COLORS[st], `cor de ${label}`);
    assert(new RegExp(label).test(await pa.getByTestId('presence-trigger').getAttribute('aria-label')), `aria-label do avatar mostra ${label}`);
  }
  step('Ocupado/Ausente/Online: cor correta no avatar de quem olha e no próprio avatar (sincronizado em tempo real)');

  // símbolo de cada status (sem atividade)
  await setStatus(pa, 'Ocupado');
  await bobSees('busy');
  assert((await anaInd().getAttribute('data-symbol')) === 'minus', 'Ocupado usa traço');
  await setStatus(pa, 'Ausente');
  await bobSees('away');
  assert((await anaInd().getAttribute('data-symbol')) === 'moon', 'Ausente usa lua');

  // ---------- Indisponível: para a Bia, a Ana some; para ela mesma, continua marcada ----------
  await setStatus(pa, 'Indisponível');
  await bobSees('offline');
  assert(/Indisponível/.test(await pa.getByTestId('presence-trigger').getAttribute('aria-label')), 'a própria Ana vê "Indisponível"');
  const anaInOnline = await pb.locator('.member-group, .members-list').first().innerText().catch(() => '');
  assert(!/INDISPON/i.test(anaInOnline), 'a Bia não vê a palavra "indisponível" na lista (não vaza o motivo)');
  step('Indisponível: terceiros veem desconectada, sem pista; a própria pessoa vê o status');
  await setStatus(pa, 'Online');
  await bobSees('online');

  // ---------- recarregar mantém o status (persistido) ----------
  await setStatus(pa, 'Ocupado');
  await bobSees('busy');
  await pa.reload();
  await pa.getByTestId('presence-trigger').waitFor();
  await pa.waitForFunction(() => /Ocupado/.test(document.querySelector('[data-testid=presence-trigger]')?.getAttribute('aria-label') ?? ''), null, { timeout: 8000 });
  step('status persiste depois de recarregar');
  await setStatus(pa, 'Online');
  await bobSees('online');

  // ---------- a atividade de voz aparece no avatar de outro membro ----------
  for (const p of [pa, pb]) {
    await p.getByRole('button', { name: 'Sala de voz' }).first().click();
    await p.getByText('Voz conectada').waitFor({ timeout: 15000 });
  }
  await pb.getByRole('button', { name: /geral/ }).first().click(); // volta ao chat sem sair da call
  await pb.locator('.member', { hasText: 'Ana' }).first().locator('.av-indicator[data-symbol="voice"]').waitFor({ timeout: 8000 }).catch(async (e) => {
    console.log(await pb.locator('.member', { hasText: 'Ana' }).first().evaluate((el) => el.outerHTML).catch(() => 'sem .member'));
    await pb.screenshot({ path: path.join(shots, 'presence-debug.png') });
    throw e;
  });
  step('em chamada de voz: o indicador troca para o ícone de call');

  // ---------- anel + insígnia + indicador nos tamanhos ----------
  const big = pb.locator('.tile.user', { hasText: 'Ana' }).locator('.avatar').first();
  await pb.locator('.member', { hasText: 'Ana' }).first().locator('.founder-ring.fr-raiz').waitFor();
  const member = pb.locator('.member', { hasText: 'Ana' }).first().locator('.avatar');
  assert((await member.locator('.av-badge').count()) === 0, 'tamanho 32: sem insígnia (só o indicador funcional)');
  assert((await member.locator('.av-indicator').count()) === 1, 'tamanho 32: tem indicador');
  assert((await big.locator('.av-indicator').count()) <= 1, 'no máximo um indicador');
  // z-index: indicador acima do anel
  const z = await member.evaluate((el) => ({ ind: +getComputedStyle(el.querySelector('.av-indicator')).zIndex, ring: +getComputedStyle(el.querySelector('.founder-ring')).zIndex }));
  assert(z.ind > z.ring, 'indicador fica acima do anel');
  await pb.screenshot({ path: path.join(shots, 'presence-pc.png') });
  step('anel abaixo do indicador; sem insígnia em avatar pequeno');

  // perfil (84px): insígnia + indicador + anel
  await pb.locator('.member', { hasText: 'Ana' }).first().click();
  const prof = pb.locator('.avatar:has(.av-badge)').first();
  await prof.waitFor({ timeout: 8000 });
  assert((await prof.locator('.av-indicator').count()) === 1, 'perfil: indicador');
  assert((await prof.locator('.founder-ring').count()) === 1, 'perfil: anel');
  const pos = await prof.evaluate((el) => {
    const r = el.getBoundingClientRect(), b = el.querySelector('.av-badge').getBoundingClientRect(), i = el.querySelector('.av-indicator').getBoundingClientRect();
    return { badgeLeft: b.left + b.width / 2 < r.left + r.width / 2, indRight: i.left + i.width / 2 > r.left + r.width / 2 };
  });
  assert(pos.badgeLeft && pos.indRight, 'insígnia embaixo à esquerda e indicador embaixo à direita');
  assert(/Não é cargo/.test(await prof.locator('.av-badge').getAttribute('title')), 'insígnia diz que não é cargo/verificação/permissão');
  await pb.screenshot({ path: path.join(shots, 'presence-perfil.png') });
  step('perfil (84px): anel + insígnia à esquerda + indicador à direita');
  await pb.keyboard.press('Escape');

  // ---------- tema claro e escuro + reduzir movimento ----------
  for (const mode of ['light', 'dark']) {
    await pb.evaluate((m) => (document.documentElement.dataset.theme = m), mode);
    const bg = await pb.locator('.member', { hasText: 'Ana' }).first().locator('.av-indicator').evaluate((el) => getComputedStyle(el).borderTopColor);
    assert(bg && bg !== 'rgba(0, 0, 0, 0)', `borda do indicador visível no tema ${mode}`);
    await pb.screenshot({ path: path.join(shots, `presence-tema-${mode}.png`) });
  }
  const rm = await open(bia.token, 1280, 860, { reducedMotion: 'reduce' });
  await rm.getByRole('button', { name: 'Galera' }).first().click();
  const anim = await rm.locator('.member', { hasText: 'Ana' }).first().locator('.founder-ring').evaluate((el) => getComputedStyle(el, '::before').animationName);
  assert(anim === 'none', 'com "reduzir movimento", o anel não anima');
  step('tema claro/escuro e reduzir movimento');

  // ---------- celular: barra de 5 itens, Suporte dentro de Você, folha de status ----------
  for (const [w, h, name] of [[360, 740, 'estreito'], [390, 844, 'normal'], [844, 390, 'paisagem']]) {
    const pm = await open(ana.token, w, h, { hasTouch: true, isMobile: true });
    const nav = pm.getByRole('navigation', { name: 'Seções do Resenha' });
    await nav.waitFor({ timeout: 8000 }).catch(async (e) => { await pm.screenshot({ path: path.join(shots, 'presence-debug.png') }); throw e; });
    assert((await nav.getByRole('button').count()) === 5, `${name}: cinco itens`);
    const labels = (await nav.getByRole('button').allInnerTexts()).map((t) => t.trim().split('\n').pop());
    assert(['Início', 'Servidores', 'Mensagens', 'Avisos', 'Você'].every((l, i) => labels[i] === l), `${name}: ordem ${labels}`);
    const rects = await nav.getByRole('button').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()));
    assert(rects.every((r) => Math.abs(r.top - rects[0].top) < 2), `${name}: uma linha só`);
    assert(rects.every((r) => r.right <= w + 0.5), `${name}: nada vaza da tela`);
    assert((await nav.getByText('Suporte').count()) === 0, `${name}: Suporte não está mais na barra`);
    await nav.getByRole('button', { name: /Você/ }).click();
    const card = pm.getByTestId('voce-suporte');
    await card.scrollIntoViewIfNeeded();
    assert(/Falar com a equipe/.test(await card.innerText()), `${name}: Suporte descrito dentro de Você`);
    const apoie = pm.getByRole('button', { name: /Apoie o Resenha/ });
    const [cb, ab] = [await card.boundingBox(), await apoie.boundingBox()];
    assert(Math.abs(cb.y - ab.y) > 20, `${name}: Suporte separado de Apoiar`);
    if (name === 'normal') {
      await pm.screenshot({ path: path.join(shots, 'presence-mobile-voce.png') });
      await card.click();
      await pm.getByRole('region', { name: 'Suporte', exact: true }).waitFor({ timeout: 8000 });
      await pm.getByRole('button', { name: 'Abrir menu' }).first().click();
      assert((await nav.getByRole('button', { name: /Você/ }).getAttribute('aria-current')) === 'page', 'com o Suporte aberto, "Você" fica ativo');
      assert((await nav.locator('[aria-current="page"]').count()) === 1, 'só um item ativo');
      await nav.getByRole('button', { name: /Você/ }).click();
      await pm.locator('.novo-voce-head').getByTestId('presence-trigger').click();
      const sheet = pm.getByTestId('presence-menu');
      await sheet.waitFor();
      const sb = await sheet.boundingBox();
      assert(sb.y + sb.height <= h + 1 && sb.x >= 0 && sb.x + sb.width <= w + 1, 'folha de status cabe na tela');
      assert(Math.abs(sb.y + sb.height - h) < 2, 'folha encostada na base');
      await pm.screenshot({ path: path.join(shots, 'presence-mobile-folha.png') });
      await sheet.getByRole('menuitemradio', { name: /Ocupado/ }).click();
      await pm.waitForFunction(() => /Ocupado/.test(document.querySelector('.novo-voce-head [data-testid=presence-trigger]')?.getAttribute('aria-label') ?? ''));
      await api('/me/presence', { status: 'online' }, ana.token, 'PUT');
    }
    step(`celular ${name} (${w}x${h}): 5 itens em uma linha, Suporte dentro de Você`);
    await pm.context().close();
  }
  console.log('\nTUDO CERTO (Avatar & Presence 2.0 — telas)');
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  callSocket?.disconnect();
  await browser?.close();
  server.kill();
}
