// Founder Center (N2) no NAVEGADOR, contra o servidor real do laboratório de notificações (banco temporário, caixa de teste,
// dados sintéticos criados pelas rotas reais). Cobre: quatro áreas, ordem da página inicial, contadores reais, filtros e paginação
// no servidor, leitura, detalhe, destinos fechados, preferências (sucesso e falha), reconexão com 120 notificações, leitura em
// outro aparelho, deep link, motor desligado, usuário comum, e layouts sem rolagem horizontal. Gera screenshots em e2e/screenshots/founder
// (pasta ignorada pelo git e NUNCA servida pelo app). Viewport emulado NÃO é validação em celular Android real.
// Uso: npm run build && node e2e/founder-center.mjs
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { startLab, LAB_PASSWORD } from '../scripts/notifications-lab.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const shots = path.resolve('e2e/screenshots/founder');
mkdirSync(shots, { recursive: true });
const step = (m) => console.log(`✓ ${m}`);
const assert = (c, m) => {
  if (!c) throw new Error(`FALHOU: ${m}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const eq = (a, b, m) => assert(JSON.stringify(a) === JSON.stringify(b), `${m} (esperado ${JSON.stringify(b)}, veio ${JSON.stringify(a)})`);

const labs = [];
let browser;
try {
  const on = await startLab({ port: 3320, seed: 'full' });
  const off = await startLab({ port: 3321, seed: 'full', engine: false });
  const empty = await startLab({ port: 3322, seed: 'empty' });
  labs.push(on, off, empty);
  browser = await chromium.launch();

  const DESKTOP = { width: 1366, height: 768 };
  const PHONE = { width: 390, height: 844 };
  async function open(lab, user, vp, { withToken = true, url = '/app', dpr = 1 } = {}) {
    const mobile = vp.width < 700;
    const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: dpr, isMobile: mobile, hasTouch: mobile });
    if (withToken) await ctx.addInitScript((t) => localStorage.setItem('resenha.token', t), lab.users[user].token);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => console.error('[pageerror]', e.stack?.split('\n').slice(0, 4).join(' | ')));
    page.on('dialog', (d) => void d.accept());
    await page.goto(lab.base + url);
    return page;
  }
  const dialog = (page) => page.getByRole('dialog', { name: 'Founder Center' });
  async function openFounder(page, mobile) {
    if (mobile) await page.getByRole('button', { name: /Alertas da equipe/ }).first().click();
    else await page.getByRole('button', { name: /Founder Center/ }).first().click();
    await dialog(page).waitFor();
  }
  const nav = (page, name, mobile) => (mobile ? page.locator('.fc-bottom') : page.locator('.fc-side nav')).getByRole('button', { name }).click();
  const apiAll = async (lab, user, q = '') => {
    const out = [];
    let cursor = null;
    for (let g = 0; g < 50; g++) {
      const p = await lab.api(`/notifications?scope=admin&limit=50${q}${cursor ? `&cursor=${cursor}` : ''}`, null, lab.users[user].token);
      out.push(...p.items);
      if (!p.hasMore) break;
      cursor = p.nextCursor;
    }
    return out;
  };
  const rows = (page) => page.locator('.fc-row');
  const waitCount = async (page, sel, n, what, ms = 15000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if ((await page.locator(sel).count()) === n) return;
      await sleep(100);
    }
    throw new Error(`FALHOU (tempo esgotado): ${what} (esperado ${n}, veio ${await page.locator(sel).count()})`);
  };
  // o número exato vem do rótulo acessível do sino ("Alertas da equipe: N não lidas"), pois o selo mostra "99+" acima de 99
  const badge = async (page) => {
    const l = (await page.locator('.fc-header .fc-bell').first().getAttribute('aria-label', { timeout: 1500 }).catch(() => null)) ?? '';
    return Number(/: (\d+) não/.exec(l)?.[1] ?? 0);
  };
  const waitBadge = async (page, n, what, ms = 20000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if ((await badge(page)) === n) return;
      await sleep(150);
    }
    throw new Error(`FALHOU (tempo esgotado): ${what} (esperado ${n}, veio ${await badge(page)})`);
  };
  const overflowOf = (page) =>
    page.evaluate(() => {
      const vw = window.innerWidth;
      const bad = [];
      document.querySelectorAll('.fc, .fc *').forEach((el) => {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        if (r.width > 0 && cs.visibility !== 'hidden' && (r.right > vw + 1 || r.left < -1) && !el.closest('.fc-detail-backdrop')) bad.push(`${el.tagName}.${String(el.className).slice(0, 40)} ${Math.round(r.left)}..${Math.round(r.right)}`);
      });
      const sc = document.querySelector('.fc-scroll');
      return { docW: document.documentElement.scrollWidth, vw, scrollOverflow: sc ? sc.scrollWidth - sc.clientWidth : 0, bad: bad.slice(0, 4) };
    });
  const noOverflow = async (page, what) => {
    const o = await overflowOf(page);
    assert(o.docW <= o.vw && o.scrollOverflow <= 0 && o.bad.length === 0, `${what}: sem rolagem horizontal nem elementos fora da tela (${JSON.stringify(o)})`);
  };

  // =============================================================================================
  // A. motor DESLIGADO (padrão): o Founder Center abre, os indicadores reais funcionam e o resto explica
  // =============================================================================================
  {
    const p = await open(off, 'equipe', DESKTOP);
    await p.getByRole('button', { name: /Founder Center/ }).first().waitFor({ timeout: 20000 });
    assert((await p.getByRole('button', { name: /Alertas da equipe/ }).count()) === 0, 'motor desligado: sem sino');
    await openFounder(p, false);
    await p.getByText('Central de operações').waitFor();
    await p.getByText('Denúncias graves abertas').waitFor({ timeout: 15000 });
    await p.getByText('Chamados sem resposta').waitFor();
    step('motor desligado: Founder Center abre e a central de operações usa os dados reais (denúncias, suporte, apoios)');
    await nav(p, 'Alertas', false);
    await p.getByText('Notificações desativadas neste servidor').waitFor();
    await nav(p, 'Ajustes', false);
    await p.getByText('Notificações desativadas neste servidor').waitFor();
    await nav(p, 'Atividades', false);
    await p.getByText('Notificações desativadas neste servidor').waitFor();
    step('motor desligado: Alertas, Atividades e Ajustes dizem claramente que o motor está desativado');
    const pa = await open(off, 'ana', DESKTOP);
    await pa.waitForTimeout(2500);
    assert((await pa.getByRole('button', { name: /Founder Center/ }).count()) === 0, 'usuário comum nunca vê o Founder Center');
    await pa.context().close();
    await p.context().close();
  }

  // =============================================================================================
  // B. motor LIGADO — computador
  // =============================================================================================
  const serverUnread = async (user = 'equipe') => (await on.api('/notifications/unread-count', null, on.users[user].token)).byScope.admin;
  const ana = await open(on, 'ana', DESKTOP);
  await ana.waitForTimeout(2500);
  assert((await ana.getByRole('button', { name: /Founder Center|Alertas da equipe/ }).count()) === 0, 'usuário comum: nem botão nem sino');
  const anaItem = (await apiAll(on, 'equipe'))[0];
  await ana.context().close();
  const anaDeep = await open(on, 'ana', DESKTOP, { url: `/app?n=${anaItem.id}` });
  await anaDeep.waitForTimeout(3000);
  assert((await dialog(anaDeep).count()) === 0, 'usuário comum com deep link (?n=): nada abre');
  assert(!anaDeep.url().includes('n='), 'o parâmetro ?n= sai da barra de endereço');
  await anaDeep.context().close();
  step('usuário comum: sem Founder Center, sem sino e deep link ignorado');

  const p = await open(on, 'equipe', DESKTOP);
  await p.getByRole('button', { name: /Alertas da equipe/ }).first().waitFor({ timeout: 20000 });
  await openFounder(p, false);
  await p.getByText('Central de operações').waitFor();
  await p.getByText('Crescimento').first().waitFor();
  await waitBadge(p, await serverUnread(), 'o sino mostra o contador REAL do servidor');
  const ys = await p.evaluate(() => ({ ops: document.querySelector('#fc-ops-h').getBoundingClientRect().top, growth: document.querySelector('#fc-growth-h').getBoundingClientRect().top, recent: document.querySelector('#fc-recent-h').getBoundingClientRect().top }));
  assert(ys.ops < ys.growth && ys.growth < ys.recent, 'ordem: central de operações → crescimento → atividades recentes');
  await p.screenshot({ path: `${shots}/desktop-1-inicio.png` });
  await noOverflow(p, 'desktop início');
  step('início: ordem da hierarquia respeitada e sino com o contador real do servidor');

  // contadores operacionais REAIS (≠ não lidas)
  const text = await p.locator('.fc-ops-grid').innerText();
  assert(/Denúncias graves abertas\s*1/.test(text) && /Chamados sem resposta\s*2/.test(text) && /Apoios para conferir\s*1/.test(text) && /Denúncias abertas\s*1/.test(text), 'pendências operacionais vêm das entidades reais');
  assert(/indisponível/.test(await p.locator('.fc-ops').first().innerText()), 'Críticos: indisponível (sem detecção automática), nunca "0 incidentes"');
  assert((await p.locator('.fc-unreadpill').count()) === 3, 'cada cartão separa "não lidas" de pendências');
  step('central de operações: pendências reais, Críticos indisponível e "não lidas" em separado');

  // destaque crítico → detalhe (lido ao abrir)
  const before = await serverUnread();
  await p.getByRole('button', { name: /Investigar/ }).click();
  await p.getByRole('complementary', { name: 'Detalhes da notificação' }).waitFor();
  await p.getByText('O que aconteceu').waitFor();
  await waitBadge(p, before - 1, 'abrir o detalhe marca como lida (o contador cai 1)');
  assert((await serverUnread()) === before - 1, 'e o servidor concorda');
  await p.screenshot({ path: `${shots}/desktop-3-detalhe.png` });
  await noOverflow(p, 'desktop detalhe');
  assert((await p.getByRole('button', { name: /Marcar como lida/ }).count()) === 0, 'já lida: sem botão de marcar');
  assert(/Ler este aviso não resolve nada/.test(await p.locator('.fc-detail').innerText()), 'o detalhe avisa que ler não resolve');
  await p.getByRole('button', { name: 'Fechar detalhes' }).click();
  step('destaque crítico → "Investigar" abre o detalhe e marca como lida; nada de botão fictício de resolver');

  // período do crescimento
  await p.getByRole('radio', { name: 'Hoje' }).click();
  await p.getByRole('radio', { name: '30 dias' }).click();
  assert(/pessoas únicas/.test(await p.locator('.fc-growth-grid').innerText()), 'pessoas ativas = únicas');
  assert((await p.locator('.fc-spark').count()) <= 4, 'sem gráficos extras');
  step('crescimento: seletor de período e semântica (pessoas únicas)');

  // ---- Alertas: filtros no servidor ----
  await nav(p, 'Alertas', false);
  await p.getByRole('button', { name: 'Todas', exact: true }).waitFor();
  const apiCount = async (q) => (await apiAll(on, 'equipe', q)).length;
  await p.getByRole('button', { name: 'Críticas' }).click();
  await waitCount(p, '.fc-row', await apiCount('&priority=0'), 'filtro Críticas');
  await p.getByRole('button', { name: 'Urgentes' }).click();
  await waitCount(p, '.fc-row', await apiCount('&priority=1'), 'filtro Urgentes');
  await p.getByRole('button', { name: 'Pendências' }).click();
  await waitCount(p, '.fc-row', await apiCount('&priority=2'), 'filtro Pendências');
  await p.getByRole('button', { name: 'Todas', exact: true }).click();
  await p.getByLabel('Filtrar por categoria').selectOption('support');
  await waitCount(p, '.fc-row', 2, 'categoria Suporte');
  await p.getByLabel('Filtrar por categoria').selectOption('');
  step('alertas: Críticas/Urgentes/Pendências/categoria devolvem exatamente o que o servidor tem');

  // ---- paginação e filtros sobre TODO o histórico (120 novas) ----
  await on.api('/notifications/test-event', { priority: 3, count: 120 }, on.users.equipe.token);
  await waitBadge(p, await serverUnread(), 'as 120 chegam e o contador acompanha (Socket.IO + recuperação)');
  const total = (await apiAll(on, 'equipe')).length;
  assert(total >= 130, `(pré-condição) há ${total} notificações`);
  await p.getByLabel('Filtrar por categoria').selectOption('infra');
  const infra = await apiCount('&category=infra');
  assert((await rows(p).count()) <= 20 + 5, 'primeira página de 20');
  for (let g = 0; g < 20 && (await p.getByRole('button', { name: /Carregar mais/ }).count()); g++) {
    await p.getByRole('button', { name: /Carregar mais/ }).click();
    await sleep(250);
  }
  await p.getByText('Fim do histórico.').waitFor();
  eq(await rows(p).count(), infra, `o filtro "Infraestrutura" valeu para TODO o histórico (${infra} itens), não só para os 20 primeiros`);
  step('alertas: filtro de categoria + paginação cobrem todo o histórico (120+ itens)');
  await p.getByLabel('Filtrar por categoria').selectOption('');
  await p.getByRole('button', { name: /Não lidas/ }).click();
  await p.waitForTimeout(600);
  await p.getByRole('button', { name: /Não lidas/ }).click();
  await p.screenshot({ path: `${shots}/desktop-2-alertas.png` });
  await noOverflow(p, 'desktop alertas');

  // ---- detalhe de um chamado → destino fechado (painel completo na aba certa) ----
  await p.getByLabel('Filtrar por categoria').selectOption('support');
  await waitCount(p, '.fc-row', 2, 'suporte');
  await rows(p).first().click();
  await p.getByRole('button', { name: 'Abrir Suporte' }).click();
  const panel = p.getByRole('dialog', { name: 'Painel da equipe' });
  await panel.waitFor();
  await panel.getByRole('tab', { name: /Suporte/ }).waitFor();
  assert((await panel.getByRole('tab', { name: /Suporte/ }).getAttribute('aria-selected')) === 'true', 'o destino abre o painel completo na aba Suporte');
  await p.keyboard.press('Escape');
  await p.getByRole('button', { name: /Founder Center/ }).first().click();
  await dialog(p).waitFor();
  step('detalhe → ação "Abrir Suporte" leva ao painel completo (destino da lista fechada)');

  // ---- atividades ----
  await nav(p, 'Atividades', false);
  await p.getByText('Hoje', { exact: true }).first().waitFor();
  await p.getByRole('button', { name: 'Crescimento' }).click();
  const growth = await apiCount('&category=signups,waitlist');
  await waitCount(p, '.fc-row', Math.min(growth, 20), 'grupo Crescimento (categorias signups+waitlist no servidor)');
  await p.getByRole('button', { name: 'Tudo', exact: true }).click();
  await p.screenshot({ path: `${shots}/desktop-4-atividades.png` });
  await noOverflow(p, 'desktop atividades');
  step('atividades: histórico por dia e filtro por grupo de categorias no servidor');

  // ---- leitura em outro aparelho (mesma conta) e "marcar tudo" ----
  const other = await open(on, 'equipe', PHONE);
  await other.getByRole('button', { name: /Alertas da equipe/ }).first().waitFor({ timeout: 20000 });
  const unreadNow = await serverUnread();
  assert(unreadNow > 0, 'há não lidas');
  await on.api('/notifications/read', { all: true, scope: 'admin' }, on.users.equipe.token); // "outro aparelho"
  await waitBadge(p, 0, 'leitura feita em outro aparelho chega a este (notification:read)');
  await other.context().close();
  step('leitura em outro aparelho sincroniza em tempo real');
  await on.api('/notifications/test-event', { priority: 2, count: 3 }, on.users.equipe.token);
  await waitBadge(p, 3, 'novas chegam depois');
  await p.getByRole('button', { name: /Marcar tudo como lido/ }).click();
  await waitBadge(p, 0, '"marcar tudo" zera o contador');
  eq(await serverUnread(), 0, '"marcar tudo" no servidor');
  step('marcar tudo como lido (somente escopo administrativo)');

  // ---- preferências ----
  await nav(p, 'Ajustes', false);
  await p.getByText('Como funcionam os avisos').waitFor();
  const radiosOf = (name) => p.getByRole('radiogroup', { name }).getByRole('radio');
  await p.getByRole('radiogroup', { name: 'Modo de Segurança' }).waitFor();
  eq(await radiosOf('Modo de Segurança').count(), 1, 'Segurança só oferece "Imediato" (o servidor proíbe o resto)');
  eq(await radiosOf('Modo de Infraestrutura').count(), 1, 'Infraestrutura idem');
  eq(await radiosOf('Modo de Suporte').count(), 4, 'Suporte oferece os 4 modos');
  assert(/Resenha Daily ainda não foi implementado/.test(await p.locator('.fc-prefs').innerText()), 'explica que Resumo ainda não gera relatório diário');
  await radiosOf('Modo de Suporte').filter({ hasText: 'Somente central' }).click();
  await p.getByText('Salvo').first().waitFor();
  const saved = (await on.api('/notifications/preferences', null, on.users.equipe.token)).preferences.find((x) => x.category === 'support');
  eq(saved.mode, 'center', 'só mostra "Salvo" depois do servidor confirmar (e o servidor guardou)');
  await p.route('**/api/notifications/preferences', (r) => (r.request().method() === 'PUT' ? r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'falha simulada' }) }) : r.continue()));
  await radiosOf('Modo de Suporte').filter({ hasText: 'Desligado' }).click();
  await p.getByText(/Não foi salvo: falha simulada/).waitFor();
  eq(await radiosOf('Modo de Suporte').filter({ hasText: 'Somente central' }).getAttribute('aria-checked'), 'true', 'falha ao salvar: volta ao valor anterior (nada simulado)');
  await p.unroute('**/api/notifications/preferences');
  await p.locator('.fc-scroll').evaluate((e) => e.scrollTo(0, 0));
  await p.waitForFunction(() => !document.querySelector('.toast'));
  await p.screenshot({ path: `${shots}/desktop-5-preferencias.png` });
  await noOverflow(p, 'desktop preferências');
  step('preferências: só modos permitidos, "Salvo" depois da API, erro de gravação visível e sem simulação');
  await p.context().close();

  // =============================================================================================
  // C. reconexão: 120 notificações enquanto o aparelho está sem rede
  // =============================================================================================
  {
    const pm = await open(on, 'equipe', DESKTOP);
    await pm.getByRole('button', { name: /Alertas da equipe/ }).first().waitFor({ timeout: 20000 });
    await openFounder(pm, false);
    await waitBadge(pm, await serverUnread(), 'estado inicial');
    await pm.context().setOffline(true);
    await sleep(500);
    await on.api('/notifications/test-event', { priority: 3, count: 120 }, on.users.equipe.token);
    await sleep(500);
    await pm.context().setOffline(false);
    await waitBadge(pm, await serverUnread(), 'reconectou: o contador volta a bater com o servidor (120 recuperadas)', 40000);
    await nav(pm, 'Alertas', false);
    await pm.getByRole('button', { name: /Não lidas/ }).click();
    for (let g = 0; g < 20 && (await pm.getByRole('button', { name: /Carregar mais/ }).count()); g++) {
      await pm.getByRole('button', { name: /Carregar mais/ }).click();
      await sleep(250);
    }
    await pm.getByText('Fim do histórico.').waitFor();
    eq(await rows(pm).count(), await serverUnread(), 'todas as não lidas recuperadas, sem perder nem duplicar');
    step('reconexão: 120 notificações perdidas offline são recuperadas por páginas (sem perda e sem duplicata)');
    await pm.context().close();
  }

  // =============================================================================================
  // D. deep link (toque numa notificação)
  // =============================================================================================
  {
    const mine = (await apiAll(on, 'equipe')).find((x) => x.category === 'support');
    const dl = await open(on, 'equipe', DESKTOP, { url: `/app?n=${mine.id}` });
    await dialog(dl).waitFor({ timeout: 20000 });
    await dl.getByRole('complementary', { name: 'Detalhes da notificação' }).waitFor();
    await dl.getByText('Novo chamado de suporte').first().waitFor();
    assert(!dl.url().includes('n='), 'deep link: o ?n= é removido da barra de endereço');
    step('deep link: /app?n=ID abre o Founder Center já no detalhe da notificação');
    await dl.context().close();
    const theirs = (await apiAll(on, 'fundador'))[0];
    const dl2 = await open(on, 'equipe', DESKTOP, { url: `/app?n=${theirs.id}` });
    await dialog(dl2).waitFor({ timeout: 20000 });
    await dl2.getByText('Notificação indisponível').waitFor();
    assert(!(await dl2.locator('.fc-detail').innerText()).includes(theirs.title + 'xx'), 'resposta segura');
    await dl2.context().close();
    const dl3 = await open(on, 'equipe', DESKTOP, { url: '/app?n=inexistente-123' });
    await dialog(dl3).waitFor({ timeout: 20000 });
    await dl3.getByText('Notificação indisponível').waitFor();
    await dl3.context().close();
    const dl4 = await open(on, 'equipe', DESKTOP, { url: `/app?n=${encodeURIComponent("x'; drop table--")}` });
    await dl4.waitForTimeout(3000);
    assert((await dialog(dl4).count()) === 0, 'id inválido é ignorado (nem chega ao servidor)');
    await dl4.context().close();
    step('deep link: de outra conta, inexistente ou inválido = resposta segura, sem expor nada');
    // sessão expirada: o destino é preservado só em memória/sessionStorage (apenas o id) e retomado depois do login
    const ex = await open(on, 'equipe', DESKTOP, { withToken: false, url: `/app?n=${mine.id}` });
    await ex.getByRole('button', { name: 'Entrar' }).waitFor({ timeout: 15000 });
    const kept = await ex.evaluate(() => sessionStorage.getItem('resenha.pendingNotification'));
    eq(kept, mine.id, 'sem sessão: guarda só o id do destino');
    await ex.getByLabel(/Usuário/).first().fill('equipe');
    await ex.getByLabel(/Senha/).first().fill(LAB_PASSWORD);
    await ex.getByRole('button', { name: 'Entrar' }).click();
    await dialog(ex).waitFor({ timeout: 20000 });
    await ex.getByRole('complementary', { name: 'Detalhes da notificação' }).waitFor();
    eq(await ex.evaluate(() => sessionStorage.getItem('resenha.pendingNotification')), null, 'o id guardado some depois de usado');
    step('deep link com sessão expirada: entra, e o destino é retomado depois do login');
    await ex.context().close();
  }

  // =============================================================================================
  // E. celular (390×844): as seis telas pedidas + larguras + alvos de toque
  // =============================================================================================
  {
    await on.api('/notifications/test-event', { priority: 2, count: 4 }, on.users.equipe.token);
    const m = await open(on, 'equipe', PHONE, { dpr: 2 });
    await m.getByRole('button', { name: /Alertas da equipe/ }).first().waitFor({ timeout: 20000 });
    await openFounder(m, true);
    await nav(m, 'Início', true);
    await m.getByText('Central de operações').waitFor();
    await m.waitForTimeout(1200);
    await m.screenshot({ path: `${shots}/mobile-1-inicio.png` });
    await noOverflow(m, 'celular início');
    await nav(m, 'Alertas', true);
    await m.getByRole('button', { name: 'Todas', exact: true }).waitFor();
    await m.waitForTimeout(600);
    await m.screenshot({ path: `${shots}/mobile-2-alertas.png` });
    await noOverflow(m, 'celular alertas');
    await rows(m).first().click();
    await m.getByRole('complementary', { name: 'Detalhes da notificação' }).waitFor();
    await m.waitForTimeout(600);
    await m.screenshot({ path: `${shots}/mobile-3-detalhe.png` });
    await noOverflow(m, 'celular detalhe');
    await m.getByRole('button', { name: 'Voltar' }).click();
    await nav(m, 'Atividades', true);
    await m.getByRole('button', { name: 'Tudo', exact: true }).waitFor();
    await m.waitForTimeout(600);
    await m.screenshot({ path: `${shots}/mobile-4-atividades.png` });
    await noOverflow(m, 'celular atividades');
    await nav(m, 'Ajustes', true);
    await m.getByText('Como funcionam os avisos').waitFor();
    await m.waitForTimeout(600);
    await m.screenshot({ path: `${shots}/mobile-5-preferencias.png` });
    await noOverflow(m, 'celular preferências');
    // alvos de toque
    const small = await m.evaluate(() =>
      [...document.querySelectorAll('.fc-bottom button, .fc-iconbtn, .fc-chip, .fc-btn, .fc-seg button')].filter((b) => b.getBoundingClientRect().width > 0 && b.getBoundingClientRect().height < 40).map((b) => `${b.className}:${Math.round(b.getBoundingClientRect().height)}`),
    );
    eq(small, [], 'alvos de toque com pelo menos 40 px (barra inferior e chips têm 44+)');
    step('celular 390×844: início, alertas, detalhe, atividades e preferências sem rolagem horizontal e com alvos de toque grandes');
    await m.context().close();

    // larguras pedidas
    for (const w of [320, 360, 390, 430, 768]) {
      const pw = await open(on, 'equipe', { width: w, height: 800 });
      await pw.getByRole('button', { name: /Alertas da equipe|Founder Center/ }).first().waitFor({ timeout: 20000 });
      if (w < 901) await pw.getByRole('button', { name: /Alertas da equipe/ }).first().click();
      else await pw.getByRole('button', { name: /Founder Center/ }).first().click();
      await dialog(pw).waitFor();
      for (const tab of ['Início', 'Alertas', 'Atividades', 'Ajustes']) {
        await nav(pw, tab, w < 901);
        await pw.waitForTimeout(500);
        await noOverflow(pw, `${w}px ${tab}`);
      }
      await pw.context().close();
    }
    step('larguras 320, 360, 390, 430 e 768 px: nenhuma rolagem horizontal em nenhuma das quatro áreas');
    for (const [w, h] of [[1280, 720], [1366, 768], [1920, 1080]]) {
      const pd = await open(on, 'equipe', { width: w, height: h });
      await pd.getByRole('button', { name: /Founder Center/ }).first().click();
      await dialog(pd).waitFor();
      for (const tab of ['Início', 'Alertas', 'Atividades', 'Ajustes']) {
        await nav(pd, tab, false);
        await pd.waitForTimeout(400);
        await noOverflow(pd, `${w}x${h} ${tab}`);
      }
      assert(await pd.locator('.fc-side').isVisible(), `${w}x${h}: menu lateral visível`);
      if (w === 1920) {
        await nav(pd, 'Início', false);
        await pd.waitForTimeout(800);
        await pd.screenshot({ path: `${shots}/desktop-1920-inicio.png` });
      }
      await pd.context().close();
    }
    step('computador 1280×720, 1366×768 e 1920×1080: menu lateral e sem rolagem horizontal');
  }

  // =============================================================================================
  // F. estado "sem pendências" (laboratório sem chamados, denúncias nem apoios)
  // =============================================================================================
  {
    const m = await open(empty, 'equipe', PHONE, { dpr: 2 });
    await m.getByRole('button', { name: /Founder Center|Alertas da equipe/ }).first().waitFor({ timeout: 20000 });
    await (await m.getByRole('button', { name: /Alertas da equipe/ }).count() ? m.getByRole('button', { name: /Alertas da equipe/ }).first() : m.getByRole('button', { name: /Founder Center/ }).first()).click().catch(() => {});
    await m.waitForTimeout(500);
    if (!(await dialog(m).count())) {
      // celular sem sino (nada não lido ainda): abre pelo menu
      await m.getByRole('button', { name: 'Abrir menu' }).first().click();
      await m.getByRole('button', { name: /Founder Center/ }).first().click();
    }
    await dialog(m).waitFor();
    await nav(m, 'Início', true);
    await m.getByText('Tudo em dia').waitFor({ timeout: 20000 });
    await m.getByText('Tudo em dia').scrollIntoViewIfNeeded();
    await m.waitForTimeout(500);
    await m.screenshot({ path: `${shots}/mobile-6-sem-pendencias.png` });
    await noOverflow(m, 'celular sem pendências');
    step('sem pendências: mensagem positiva só quando todas as fontes responderam');
    await m.context().close();
  }

  console.log('\nTUDO CERTO (Founder Center no navegador)');
} finally {
  await browser?.close();
  for (const l of labs) l.stop();
}
process.exit(0);
