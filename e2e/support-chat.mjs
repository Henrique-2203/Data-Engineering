// Suporte conversacional (N3.1) NO NAVEGADOR, contra o laboratório (banco temporário, produtores reais): conversa em balões, "Funcionou!" /
// "Ainda preciso de ajuda", reabrir, rascunhos por chamado, envio sem duplicar, tempo real entre aparelhos, acesso direto vindo do Founder
// Center e mobile. Gera 2 screenshots em e2e/screenshots/founder/n31 (pasta ignorada pelo git, nunca servida pelo app).
// Uso: npm run build && node e2e/support-chat.mjs [--insecure]
// --insecure: simula contexto HTTP não seguro (ex.: Android LAB pela rede local), onde crypto.randomUUID NÃO existe (só getRandomValues).
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { startLab } from '../scripts/notifications-lab.mjs';
import { autoConfirm } from './_ui.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const shots = path.resolve('e2e/screenshots/founder/n31');
mkdirSync(shots, { recursive: true });
const INSECURE = process.argv.includes('--insecure');
const step = (m) => console.log(`✓ ${m}`);
const assert = (c, m) => {
  if (!c) throw new Error(`FALHOU: ${m}`);
};
const eq = (a, b, m) => assert(JSON.stringify(a) === JSON.stringify(b), `${m} (esperado ${JSON.stringify(b)}, veio ${JSON.stringify(a)})`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let lab, browser;
try {
  lab = await startLab({ port: 3390, seed: 'visual' });
  browser = await chromium.launch();
  const tok = (u) => lab.users[u].token;
  const PHONE = { width: 390, height: 844 };
  const open = async (user, vp = PHONE) => {
    const mobile = vp.width < 700;
    const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 2, isMobile: mobile, hasTouch: mobile });
    await ctx.addInitScript((t) => localStorage.setItem('resenha.token', t), tok(user));
    if (INSECURE) await ctx.addInitScript(() => { Object.defineProperty(Crypto.prototype, 'randomUUID', { value: undefined, configurable: true }); });
    const page = await ctx.newPage();
    page.on('console', (m) => { if (/randomUUID/.test(m.text())) console.error('[console]', m.text()); });
    page.on('pageerror', (e) => console.error('[pageerror]', e.message));
    autoConfirm(page);
    await page.goto(`${lab.base}/app`);
    return page;
  };
  const openSupport = async (page) => {
    const btn = page.getByRole('button', { name: /^Suporte/ }).first();
    // no celular o botão fica na gaveta do menu (aberta ao entrar); se não der, abre o menu primeiro
    await btn.click({ timeout: 4000 }).catch(async () => {
      await page.getByRole('button', { name: 'Abrir menu' }).first().click();
      await btn.click();
    });
    await page.getByRole('dialog', { name: 'Suporte' }).waitFor();
  };
  const noOverflow = async (page, what) => {
    const o = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, vw: innerWidth, bad: [...document.querySelectorAll('.modal, .modal *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > innerWidth + 1 || r.left < -1); }).map((e) => String(e.className).slice(0, 30)).slice(0, 3) }));
    assert(o.doc <= o.vw && o.bad.length === 0, `${what}: sem rolagem horizontal (${JSON.stringify(o)})`);
  };
  const ana = (await lab.api('/support', null, tok('ana'))).tickets[0];
  const TID = ana.id;
  const api = (p, body, who, method) => lab.api(p, body, tok(who), method);

  // ---- 1. a equipe responde; a pessoa vê a conversa em balões e as ações ----
  await api(`/support/${TID}/messages`, { message: 'Ligue a supressão de ruído em Configurações → Voz e vídeo.' }, 'equipe');
  const pa = await open('ana');
  await openSupport(pa);
  await pa.getByRole('button', { name: /A call corta o áudio/ }).click();
  const dlg = pa.getByRole('dialog', { name: 'A call corta o áudio' });
  await dlg.getByText('Ligue a supressão de ruído').waitFor();
  const cls = await dlg.locator('.chat-msg').evaluateAll((els) => els.map((e) => e.className));
  assert(cls.length === 2 && cls[0].includes('mine') && cls[1].includes('theirs') && cls[1].includes('team'), `balões por remetente (a minha à direita, a equipe à esquerda): ${cls}`);
  assert((await dlg.locator('.ticket-banner').innerText()).includes('aguardando você'), 'estado claro: respondido, aguardando a pessoa');
  for (const b of ['Funcionou!', 'Ainda preciso de ajuda']) assert((await dlg.getByRole('button', { name: b }).count()) === 1, `ação disponível: ${b}`);
  assert((await dlg.getByLabel('Responder').count()) === 1, 'campo de resposta livre sempre disponível');
  await noOverflow(pa, 'conversa no celular');
  await pa.waitForTimeout(500);
  await pa.screenshot({ path: `${shots}/1-conversa-usuario-mobile.png` });
  step('o usuário vê a conversa em balões por remetente, o estado e as ações depois da resposta da equipe');

  // ---- 2. "Ainda preciso de ajuda" (com texto) e envio sem duplicar ----
  await pa.evaluate(() => { window.__bodies = []; const f = window.fetch; window.fetch = (u, o) => { if (o?.body && /support/.test(String(u))) window.__bodies.push(String(o.body)); return f(u, o); }; });
  await dlg.getByRole('button', { name: 'Ainda preciso de ajuda' }).click();
  const box = dlg.getByLabel('Responder');
  assert((await box.getAttribute('placeholder')).includes('ainda não funcionou'), 'o campo pede para explicar o que ainda não funcionou');
  await box.fill('Já liguei a supressão e o áudio ainda corta.');
  const send = dlg.getByRole('button', { name: /Enviar: ainda preciso de ajuda/ });
  await send.dblclick(); // duplo toque
  await dlg.getByText('Já liguei a supressão').waitFor();
  await dlg.getByText('Ainda preciso de ajuda', { exact: true }).first().waitFor();
  const t1 = (await api('/support', null, 'ana')).tickets.find((t) => t.id === TID);
  const ids = (await pa.evaluate(() => window.__bodies)).map((b) => JSON.parse(b).clientId);
  assert(ids.length >= 1 && ids.every((i) => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(i)) && new Set(ids).size === 1, `clientId UUID v4 e idêntico nas retentativas/duplo toque: ${ids}`);
  eq([t1.status, t1.messages.filter((m) => m.kind === 'still_needs_help').length], ['open', 1], 'duplo toque: UMA mensagem; o chamado volta para a fila da equipe');
  assert((await dlg.locator('.ticket-banner').innerText()).includes('Aguardando a equipe'), 'estado: aguardando a equipe');
  step('"Ainda preciso de ajuda" volta o chamado à fila da equipe, com o texto, sem duplicar no duplo toque');

  // ---- 3. atendimento administrativo (celular): filtros, "resposta nova", rascunhos isolados, resposta ----
  const pe = await open('equipe');
  await pe.getByRole('button', { name: /Alertas da equipe/ }).first().click({ timeout: 20000 });
  await pe.getByRole('dialog', { name: 'Founder Center' }).waitFor();
  await pe.locator('.fc-fullpanel-m').click();
  await pe.getByRole('tab', { name: /^Suporte/ }).click();
  const sel = pe.getByLabel('Situação dos chamados');
  await sel.waitFor();
  const opts = await sel.locator('option').allInnerTexts();
  assert(opts.length === 4 && /Aguardando a equipe/.test(opts[0]) && /Aguardando a pessoa/.test(opts[1]) && /Encerrados/.test(opts[2]) && /Todos/.test(opts[3]), `filtros por situação: ${opts}`);
  const row = pe.locator('.admin-ticket', { hasText: 'A call corta o áudio' });
  await row.waitFor();
  assert((await row.innerText()).includes('Resposta nova'), 'identifica a resposta nova da pessoa');
  await row.locator('.ticket-item').click();
  const conv = row.locator('.chat');
  await conv.getByText('Já liguei a supressão').waitFor();
  const adminCls = await conv.locator('.chat-msg').evaluateAll((els) => els.map((e) => e.className));
  assert(adminCls[adminCls.length - 1].includes('theirs') && adminCls[0].includes('theirs') && adminCls[1].includes('mine'), `visão da equipe: a equipe à direita, a pessoa à esquerda (${adminCls})`);
  // rascunhos isolados: escreve num chamado, abre outro, volta
  await row.getByLabel('Resposta da equipe').fill('rascunho do chamado A');
  const other = pe.locator('.admin-ticket').filter({ hasNotText: 'A call corta o áudio' }).first();
  await other.locator('.ticket-item').click();
  await other.getByLabel('Resposta da equipe').fill('rascunho do chamado B');
  eq(await row.getByLabel('Resposta da equipe').count(), 0, '(só um chamado aberto por vez)');
  await row.locator('.ticket-item').click();
  eq(await row.getByLabel('Resposta da equipe').inputValue(), 'rascunho do chamado A', 'rascunho do chamado A preservado e isolado');
  await row.getByLabel('Resposta da equipe').fill('Reproduzimos o problema e corrigimos. Pode testar de novo?');
  await noOverflow(pe, 'atendimento administrativo no celular');
  await row.getByRole('button', { name: 'Responder' }).scrollIntoViewIfNeeded();
  await pe.waitForTimeout(500);
  await pe.screenshot({ path: `${shots}/2-atendimento-admin-mobile.png` });
  await pe.evaluate(() => { window.__bodies = []; const f = window.fetch; window.fetch = (u, o) => { if (o?.body && /support/.test(String(u))) window.__bodies.push(String(o.body)); return f(u, o); }; });
  await row.getByRole('button', { name: 'Responder' }).click();
  await pe.getByText('Resposta enviada.').waitFor();
  const aid = (await pe.evaluate(() => window.__bodies)).map((b) => JSON.parse(b).clientId);
  assert(aid.length === 1 && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(aid[0]), `resposta administrativa com clientId UUID v4: ${aid}`);
  step('atendimento: filtros por situação, resposta nova identificada, rascunhos isolados por chamado e conversa do lado da equipe');

  // ---- 4. tempo real: a pessoa recebe a resposta SEM recarregar ----
  await dlg.getByText('Reproduzimos o problema e corrigimos').waitFor({ timeout: 15000 });
  await dlg.getByRole('button', { name: 'Funcionou!' }).waitFor();
  step('tempo real: a resposta da equipe aparece na conversa aberta da pessoa (sem recarregar)');

  // ---- 5. segundo aparelho (mesma conta) sincroniza; "Funcionou!" encerra; reabrir com explicação ----
  const pa2 = await open('ana');
  await openSupport(pa2);
  await pa2.getByRole('button', { name: /A call corta o áudio/ }).click();
  const dlg2 = pa2.getByRole('dialog', { name: 'A call corta o áudio' });
  await dlg2.getByText('Reproduzimos o problema').waitFor();
  await dlg.getByRole('button', { name: 'Funcionou!' }).click();
  await dlg.locator('.ticket-banner', { hasText: 'Encerrado por você' }).waitFor();
  await dlg2.locator('.ticket-banner', { hasText: 'Encerrado por você' }).waitFor({ timeout: 15000 });
  step('"Funcionou!" encerra o chamado e o outro aparelho da pessoa atualiza sozinho');
  assert((await dlg.getByLabel('Responder').count()) === 0, 'encerrado: sem campo de resposta (só reabrindo)');
  const history = await dlg.locator('.chat-msg').count();
  await dlg.getByRole('button', { name: 'Reabrir chamado' }).click();
  assert((await dlg.getByRole('button', { name: /Reabrir e enviar/ }).isDisabled()), 'reabrir exige explicação');
  await dlg.getByLabel('Responder').fill('O problema voltou depois de reiniciar o app.');
  await dlg.getByRole('button', { name: /Reabrir e enviar/ }).click();
  await dlg.locator('.ticket-banner', { hasText: 'Aguardando a equipe' }).waitFor();
  assert((await dlg.locator('.chat-msg').count()) === history + 1 && (await dlg.getByText('Chamado reaberto').count()) === 1, 'histórico anterior preservado + mensagem de reabertura');
  step('reabrir é ação explícita, exige explicação e preserva todo o histórico');

  // ---- 6. a equipe encerra; a pessoa vê "pela equipe" e ainda pode reabrir ----
  await pe.reload();
  await pe.getByRole('button', { name: /Alertas da equipe/ }).first().click({ timeout: 20000 });
  await pe.locator('.fc-fullpanel-m').click();
  await pe.getByRole('tab', { name: /^Suporte/ }).click();
  const row2 = pe.locator('.admin-ticket', { hasText: 'A call corta o áudio' });
  await row2.locator('.ticket-item').click();
  await row2.getByRole('button', { name: 'Encerrar' }).click();
  await dlg.locator('.ticket-banner', { hasText: 'Encerrado pela equipe' }).waitFor({ timeout: 15000 });
  assert((await dlg.getByRole('button', { name: 'Reabrir chamado' }).count()) === 1, 'encerrado pela equipe: a pessoa ainda pode reabrir');
  step('encerrado pela equipe: a pessoa vê quem encerrou e pode reabrir');

  // ---- 7. Founder Center → ocorrência de suporte → abre DIRETO a conversa do chamado ----
  await api(`/support/${TID}/reopen`, { message: 'Abrindo de novo para testar o acesso direto.' }, 'ana');
  const pf = await open('equipe', { width: 1366, height: 768 });
  await pf.getByRole('button', { name: /Founder Center/ }).first().click();
  await pf.locator('.fc-side nav').getByRole('button', { name: 'Alertas' }).click();
  await pf.locator('.fc-row', { hasText: 'Chamado aguardando a equipe' }).first().click();
  await pf.getByRole('button', { name: 'Abrir e resolver na seção' }).click();
  const direct = pf.locator('.admin-ticket').filter({ has: pf.locator('.admin-ticket-body') });
  await direct.first().waitFor();
  assert((await pf.locator('.admin-ticket .ticket-item[aria-expanded="true"]').count()) === 1, 'a ocorrência de suporte abre DIRETO a conversa do chamado relacionado');
  await pf.context().close();
  step('Founder Center: a ocorrência abre direto o chamado relacionado');

  // ---- 8. contadores operacionais ----
  const c = await api('/admin/support/count', null, 'equipe');
  assert(typeof c.open === 'number' && typeof c.answered === 'number', 'contador traz aguardando a equipe e aguardando a pessoa');
  await pa2.context().close();
  await pa.context().close();
  await pe.context().close();
  console.log('\nTUDO CERTO (suporte conversacional no navegador)');
} finally {
  await browser?.close();
  lab?.stop();
}
process.exit(0);
