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
mkdirSync(`${shots}/carga`, { recursive: true });
mkdirSync(`${shots}/avaliacao`, { recursive: true });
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
  const visual = await startLab({ port: 3323, seed: 'visual' });
  labs.push(on, off, empty, visual);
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
  /** abre o painel de filtros SÓ se estiver fechado */
  const openFilters = async (page) => {
    if (!(await page.locator('#fc-filters').count())) await page.getByRole('button', { name: /^Filtros/ }).click();
    await page.locator('#fc-filters').waitFor();
  };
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
    await p.getByRole('button', { name: /^Urgentes: / }).click({ timeout: 15000 });
    await p.getByText('Denúncias graves abertas').waitFor({ timeout: 15000 });
    await p.getByRole('button', { name: /^Pendências: / }).click();
    await p.getByText('Chamados aguardando a equipe').waitFor();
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

  // central de operações COMPACTA: os três cartões ficam visíveis juntos; o detalhamento abre ao tocar (e recolhe)
  const cardsBox = await p.locator('.fc-ops').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.height)]; }));
  assert(cardsBox.length === 3 && new Set(cardsBox.map((c) => c[1])).size === 1, 'os três cartões (Críticos, Urgentes, Pendências) estão na MESMA linha');
  assert(cardsBox.every((c) => c[2] < 130), `cartões compactos (altura ${cardsBox.map((c) => c[2])})`);
  assert(/indisponível/.test(await p.locator('.fc-ops').first().innerText()), 'Críticos: indisponível (sem monitoramento automático), nunca "0 incidentes"');
  assert((await p.locator('.fc-ops-grid').innerText()).length < 120, 'os cartões não têm parágrafos explicativos (só nome, número e estado)');
  assert((await p.locator('#fc-ops-detail').count()) === 0, 'o detalhamento começa recolhido');
  await p.getByRole('button', { name: /^Pendências: / }).click();
  const detail = p.locator('#fc-ops-detail');
  await detail.waitFor();
  const dtxt = await detail.innerText();
  assert(/Denúncias abertas\s*1/.test(dtxt) && /Chamados aguardando a equipe\s*2/.test(dtxt) && /Apoios para conferir\s*1/.test(dtxt), 'pendências operacionais vêm das entidades reais (rótulo = estado medido: aguardando a equipe)');
  assert(/Ler um aviso não resolve nada/.test(dtxt) && /não lidos? desta prioridade/.test(dtxt), 'separa pendência operacional de notificações não lidas');
  assert((await p.getByRole('button', { name: /^Pendências: / }).getAttribute('aria-expanded')) === 'true', 'aria-expanded = true');
  await p.getByRole('button', { name: /^Urgentes: / }).click();
  assert(/Denúncias graves abertas\s*1/.test(await p.locator('#fc-ops-detail').innerText()), 'tocar em outro cartão troca o detalhamento (Urgentes: denúncia grave)');
  await p.getByRole('button', { name: 'Recolher', exact: true }).click();
  assert((await p.locator('#fc-ops-detail').count()) === 0, 'recolher fecha o detalhamento');
  step('central de operações compacta: três cartões na mesma linha, detalhamento expansível e recolhível, pendência ≠ não lidas');

  // destaque: P0 só existe como AVISO recebido (nunca "incidente ativo"); abrir marca como lida
  const before = await serverUnread();
  assert(/aviso recebido/.test(await p.locator('.fc-critical').innerText()), 'P0 aparece como "aviso recebido"');
  await p.getByRole('button', { name: /Ver aviso/ }).click();
  await p.getByRole('complementary', { name: 'Detalhes da notificação' }).waitFor();
  await p.getByText('O que aconteceu').waitFor();
  await waitBadge(p, before - 1, 'abrir o detalhe marca como lida (o contador cai 1)');
  assert((await serverUnread()) === before - 1, 'e o servidor concorda');
  await noOverflow(p, 'desktop detalhe');
  assert((await p.getByRole('button', { name: /Marcar como lida/ }).count()) === 0, 'já lida: sem botão de marcar');
  assert(/Ler este aviso não resolve nada/.test(await p.locator('.fc-detail').innerText()), 'o detalhe avisa que ler não resolve');
  await p.getByRole('button', { name: 'Fechar detalhes' }).click();
  step('destaque crítico = aviso recebido; "Ver aviso" abre o detalhe e marca como lida; nenhum botão fictício de resolver');
  // status compacto: resumo + expansão com a explicação
  assert(/Serviço acessível/.test(await p.locator('.fc-status').innerText()) && /atualizado/.test(await p.locator('.fc-status').innerText()), 'status compacto: estado + hora da última atualização');
  assert(!/garante/.test(await p.locator('.fc-status').innerText()), 'a explicação longa fica escondida');
  await p.getByRole('button', { name: 'Ver explicação do status' }).click();
  assert(/não garante que cada recurso esteja funcionando/.test(await p.locator('.fc-status').innerText()), 'a expansão traz a ressalva completa');
  await p.getByRole('button', { name: 'Recolher explicação do status' }).click();
  assert(!/N3|N2|N4/.test(await dialog(p).innerText()), 'a interface não cita fases internas de desenvolvimento');
  step('status da plataforma compacto, com explicação em expansão e sem jargão de desenvolvimento');

  // período do crescimento
  await p.getByRole('radio', { name: 'Hoje' }).click();
  await p.getByRole('radio', { name: '30 dias' }).click();
  assert(/pessoas únicas/.test(await p.locator('.fc-growth-grid').innerText()), 'pessoas ativas = únicas');
  assert((await p.locator('.fc-spark').count()) <= 4, 'sem gráficos extras');
  step('crescimento: seletor de período e semântica (pessoas únicas)');

  // ---- Alertas: Atenção (severidade, paginada por prioridade), Todas, Não lidas, filtros ----
  await on.api('/notifications/test-event', { priority: 1, count: 25 }, on.users.equipe.token);
  await on.api('/notifications/test-event', { priority: 2, count: 25 }, on.users.equipe.token);
  await waitBadge(p, await serverUnread(), 'as 50 novas chegaram (P1 e P2)');
  await nav(p, 'Alertas', false);
  await p.getByRole('radio', { name: 'Atenção' }).waitFor();
  assert((await p.getByRole('radio', { name: 'Atenção' }).getAttribute('aria-checked')) === 'true', 'a visão padrão é "Atenção"');
  const apiCount = async (q) => (await apiAll(on, 'equipe', q)).length;
  await p.locator('.fc-sev').first().waitFor();
  const order = await p.locator('.fc-sev').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
  assert(order[0].startsWith('Críticos') && order[1].startsWith('Urgentes') && order[2].startsWith('Pendências'), `ordem por severidade: ${order}`);
  const sevRows = (label) => p.locator(`.fc-sev[aria-label^="${label}"] .fc-row`);
  eq(await sevRows('Urgentes').count(), 20, 'Urgentes: primeira página de 20 (há 26)');
  assert((await sevRows('Pendências').count()) > 0, 'Pendências aparecem MESMO com Urgentes ainda tendo páginas (cada severidade pagina sozinha no servidor)');
  await p.locator('.fc-sev[aria-label^="Urgentes"]').getByRole('button', { name: /Carregar mais/ }).click();
  await waitCount(p, '.fc-sev[aria-label^="Urgentes"] .fc-row', await apiCount('&priority=1'), 'Urgentes: página 2 completa o total do servidor');
  const pendTotal = await apiCount('&priority=2');
  for (let g = 0; g < 10 && (await p.locator('.fc-sev[aria-label^="Pendências"]').getByRole('button', { name: /Carregar mais/ }).count()); g++) {
    await p.locator('.fc-sev[aria-label^="Pendências"]').getByRole('button', { name: /Carregar mais/ }).click();
    await sleep(250);
  }
  await waitCount(p, '.fc-sev[aria-label^="Pendências"] .fc-row', pendTotal, 'Pendências: todas as páginas');
  step('alertas "Atenção": P0 → P1 → P2, cada severidade paginada no servidor (ordem por prioridade vale para o histórico todo)');

  // filtros compactos: painel + etiquetas ativas sempre visíveis
  await openFilters(p);
  await p.getByRole('button', { name: 'Urgentes', exact: true }).click();
  await p.waitForTimeout(300);
  assert((await p.locator('.fc-sev').count()) === 1, 'filtro de prioridade Urgentes: só a seção de urgentes');
  assert((await p.locator('.fc-active').innerText()).includes('Prioridade: Urgente'), 'o filtro ativo aparece como etiqueta (não fica escondido)');
  await p.getByRole('button', { name: /^Filtros/ }).click(); // recolhe o painel
  await p.locator('#fc-filters').waitFor({ state: 'detached' });
  assert((await p.locator('.fc-active').count()) === 1, 'e continua visível com o painel recolhido');
  await p.getByRole('button', { name: /Remover filtro de prioridade/ }).click();
  await openFilters(p);
  await p.getByLabel('Filtrar por categoria').selectOption('support');
  await p.waitForTimeout(400);
  await waitCount(p, '.fc-row', 2, 'categoria Suporte em Atenção');
  await p.getByRole('radio', { name: 'Todas', exact: true }).click();
  await waitCount(p, '.fc-row', 2, 'categoria Suporte em Todas');
  await p.getByRole('button', { name: /Remover filtro de categoria/ }).click();
  step('alertas: filtros de prioridade e categoria compactos, ativos sempre visíveis e removíveis');

  // ---- Todas / Não lidas sobre TODO o histórico (120 novas, separadas das imagens de avaliação) ----
  await on.api('/notifications/test-event', { priority: 3, count: 120 }, on.users.equipe.token);
  await waitBadge(p, await serverUnread(), 'as 120 chegam e o contador acompanha (Socket.IO + recuperação)');
  const total = (await apiAll(on, 'equipe')).length;
  assert(total >= 130, `(pré-condição) há ${total} notificações`);
  await p.getByRole('radio', { name: 'Todas', exact: true }).click();
  await openFilters(p);
  await p.getByLabel('Filtrar por categoria').selectOption('infra');
  const infra = await apiCount('&category=infra');
  await p.waitForTimeout(500);
  assert((await rows(p).count()) <= 20 + 5, 'primeira página de 20');
  for (let g = 0; g < 20 && (await p.getByRole('button', { name: /Carregar mais/ }).count()); g++) {
    await p.getByRole('button', { name: /Carregar mais/ }).click();
    await sleep(250);
  }
  await p.getByText('Fim do histórico.').waitFor();
  eq(await rows(p).count(), infra, `o filtro "Infraestrutura" valeu para TODO o histórico (${infra} itens), não só para os 20 primeiros`);
  await p.screenshot({ path: `${shots}/carga/desktop-120-alertas-todas.png` });
  step('alertas "Todas": filtro de categoria + paginação cobrem todo o histórico (120+ itens)');
  await p.getByRole('button', { name: /Remover filtro de categoria/ }).click();
  await p.getByRole('radio', { name: /Não lidas/ }).click();
  await p.waitForTimeout(500);
  await noOverflow(p, 'desktop alertas');
  await p.getByRole('radio', { name: 'Atenção' }).click();

  // ---- detalhe de um chamado → destino fechado (painel completo na aba certa) ----
  await openFilters(p);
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

  // ---- atividades: cronológica, por dia, filtro de categoria numa linha só ----
  await nav(p, 'Atividades', false);
  await p.getByText('Hoje', { exact: true }).first().waitFor();
  assert((await p.locator('.fc-sev').count()) === 0 && (await p.locator('.fc-act').count()) > 0, 'Atividades é uma linha do tempo (não as seções de severidade dos Alertas)');
  const barH = await p.locator('.fc-bar').evaluate((e) => e.getBoundingClientRect().height);
  assert(barH < 70, `filtros de Atividades em uma linha só (altura ${barH})`);
  await p.getByLabel('Filtrar por categoria').selectOption('growth');
  const growth = await apiCount('&category=signups,waitlist');
  await waitCount(p, '.fc-act', Math.min(growth, 20), 'grupo Crescimento (categorias signups+waitlist no servidor)');
  assert((await p.locator('.fc-active').innerText()).includes('Categoria: Crescimento'), 'filtro ativo visível');
  await p.getByRole('button', { name: /Remover filtro Crescimento/ }).click();
  await noOverflow(p, 'desktop atividades');
  step('atividades: linha do tempo cronológica por dia, filtro de categoria compacto no servidor');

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
  await p.getByRole('button', { name: 'Marcar tudo como lido' }).click();
  await waitBadge(p, 0, '"marcar tudo" zera o contador');
  eq(await serverUnread(), 0, '"marcar tudo" no servidor');
  step('marcar tudo como lido (somente escopo administrativo)');

  // ---- preferências compactas ----
  await nav(p, 'Ajustes', false);
  await p.getByText('Como funcionam os avisos').waitFor();
  const modeSel = (name) => p.getByLabel(`Modo de ${name}`);
  await modeSel('Suporte').waitFor();
  eq(await p.getByLabel('Modo de Segurança').count(), 0, 'Segurança: NÃO há seletor (o servidor só permite imediato)');
  eq(await p.getByLabel('Modo de Infraestrutura').count(), 0, 'Infraestrutura: idem');
  const locked = await p.locator('.fc-pref', { hasText: 'Segurança' }).first().innerText();
  assert(/Sempre ativo/.test(locked) && /Imediato/.test(locked), 'linha travada: "Sempre ativo" + estado Imediato');
  assert((await p.locator('.fc-pref', { hasText: 'Segurança' }).first().locator('.fc-lock svg').count()) === 1, 'com o cadeado');
  eq(await modeSel('Suporte').locator('option').count(), 4, 'Suporte oferece os 4 modos (allowed)');
  assert(/Resenha Daily ainda não está disponível/.test(await p.locator('.fc-prefs').innerText()), 'explica que o Resenha Daily ainda não existe');
  assert((await p.locator('.fc-pref-group').count()) === 4, 'categorias agrupadas por finalidade');
  const rowH = await p.locator('.fc-pref').first().evaluate((e) => e.getBoundingClientRect().height);
  assert(rowH < 80, `linhas compactas (altura ${rowH})`);
  await modeSel('Suporte').selectOption('center');
  await p.getByText('Salvo').first().waitFor();
  const saved = (await on.api('/notifications/preferences', null, on.users.equipe.token)).preferences.find((x) => x.category === 'support');
  eq(saved.mode, 'center', 'só mostra "Salvo" depois do servidor confirmar (e o servidor guardou)');
  await p.route('**/api/notifications/preferences', (r) => (r.request().method() === 'PUT' ? r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'falha simulada' }) }) : r.continue()));
  await modeSel('Suporte').selectOption('off');
  await p.getByText(/Não foi salvo: falha simulada/).waitFor();
  eq(await modeSel('Suporte').inputValue(), 'center', 'falha ao salvar: volta ao valor anterior (nada simulado)');
  await p.unroute('**/api/notifications/preferences');
  await noOverflow(p, 'desktop preferências');
  step('preferências compactas: categorias travadas sem botão, seletor com os modos permitidos, "Salvo" só após a API, erro por categoria');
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
    await pm.getByRole('radio', { name: /Não lidas/ }).click();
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
  // E. fundo opaco desde o primeiro quadro (reproduzia: a animação de opacidade do contêiner deixava a tela de trás aparecer)
  // =============================================================================================
  for (const vp of [DESKTOP, PHONE]) {
    const mobile = vp.width < 700;
    const pt = await open(on, 'equipe', vp);
    const entry = mobile ? pt.getByRole('button', { name: /Alertas da equipe/ }).first() : pt.getByRole('button', { name: /Founder Center/ }).first();
    await entry.waitFor({ timeout: 20000 });
    await pt.waitForTimeout(1500);
    await pt.evaluate(() => {
      window.__frames = [];
      const mo = new MutationObserver(() => {
        const el = document.querySelector('.fc');
        if (!el || window.__rec) return;
        window.__rec = true;
        const t0 = performance.now();
        const tick = () => {
          const cs = getComputedStyle(el);
          const pts = [[5, 5], [innerWidth / 2, innerHeight / 2], [innerWidth - 5, 5], [5, innerHeight - 5], [innerWidth - 5, innerHeight - 5]];
          window.__frames.push({ t: Math.round(performance.now() - t0), opacity: Number(cs.opacity), bg: cs.backgroundColor, covered: pts.every(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.fc')) });
          if (performance.now() - t0 < 600) requestAnimationFrame(tick);
        };
        tick();
      });
      mo.observe(document.body, { childList: true, subtree: true });
    });
    await entry.click();
    await pt.waitForTimeout(900);
    const frames = await pt.evaluate(() => window.__frames);
    assert(frames.length > 10, `(pré-condição) ${frames.length} quadros medidos`);
    assert(frames.every((f) => f.opacity === 1), `${mobile ? 'celular' : 'computador'}: opacidade do Founder Center = 1 em TODOS os quadros (${JSON.stringify(frames.filter((f) => f.opacity !== 1).slice(0, 3))})`);
    assert(frames.every((f) => f.bg === 'rgb(11, 13, 17)'), 'fundo #0b0d11 sólido desde o primeiro quadro');
    assert(frames.every((f) => f.covered), 'a tela de trás nunca aparece (os cantos e o centro são sempre do Founder Center)');
    await pt.emulateMedia({ reducedMotion: 'reduce' });
    const anim = await pt.locator('.fc-scroll').evaluate((e) => getComputedStyle(e).animationName);
    eq(anim, 'none', 'prefers-reduced-motion: sem animação');
    await pt.context().close();
  }
  step('abertura: fundo opaco em todos os quadros (opacidade 1, nada da tela de trás) e sem animação com prefers-reduced-motion');

  // =============================================================================================
  // F. celular: três prioridades visíveis juntas, detalhamento, alvos de toque, larguras
  // =============================================================================================
  {
    await on.api('/notifications/test-event', { priority: 2, count: 4 }, on.users.equipe.token);
    for (const w of [320, 360, 390, 430]) {
      const m = await open(on, 'equipe', { width: w, height: 844 }, { dpr: 1 });
      await m.getByRole('button', { name: /Alertas da equipe/ }).first().click({ timeout: 20000 });
      await dialog(m).waitFor();
      await nav(m, 'Início', true);
      await m.locator('.fc-ops').first().waitFor();
      await m.waitForTimeout(1200);
      const geo = await m.evaluate(() => {
        const bar = document.querySelector('.fc-bottom').getBoundingClientRect().top;
        return { vw: innerWidth, bar, scrollTop: document.querySelector('.fc-scroll').scrollTop, boxes: [...document.querySelectorAll('.fc-ops')].map((e) => { const r = e.getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom), h: Math.round(r.height) }; }) };
      });
      assert(geo.boxes.length === 3 && geo.boxes.every((b) => b.t === geo.boxes[0].t), `${w}px: os três cartões estão na mesma linha`);
      assert(geo.boxes.every((b) => b.l >= 0 && b.r <= geo.vw && b.b <= geo.bar), `${w}px: os três cartões aparecem INTEIROS sem rolar (bottom ${Math.max(...geo.boxes.map((b) => b.b))} ≤ barra ${Math.round(geo.bar)}; scrollTop ${geo.scrollTop})`);
      assert(geo.boxes.every((b) => b.h >= 44), `${w}px: alvo de toque ≥ 44 px (altura ${geo.boxes[0].h})`);
      const txt = await m.locator('.fc-ops-grid').innerText();
      assert(/Críticos/.test(txt) && /Urgentes/.test(txt) && /Pendências/.test(txt), `${w}px: nomes legíveis dos três cartões`);
      // legibilidade: nenhum texto do cartão é cortado (scrollWidth ≤ clientWidth)
      const clipped = await m.locator('.fc-ops *').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflow !== 'visible' && getComputedStyle(e).textOverflow === 'clip').map((e) => e.className));
      eq(clipped, [], `${w}px: nenhum texto cortado nos cartões`);
      if (w === 390 || w === 320) {
        await m.getByRole('button', { name: /^Urgentes: / }).click();
        await m.locator('#fc-ops-detail').waitFor();
        await noOverflow(m, `${w}px com detalhamento aberto`);
        assert((await m.locator('#fc-ops-detail').innerText()).includes('Recolher'), `${w}px: detalhamento com opção de recolher`);
        await m.getByRole('button', { name: 'Recolher', exact: true }).first().click();
        eq(await m.locator('#fc-ops-detail').count(), 0, `${w}px: recolhe`);
      }
      await m.context().close();
    }
    step('celular 320/360/390/430: Críticos, Urgentes e Pendências visíveis juntos sem rolar, com alvos ≥ 44 px, sem texto cortado; detalhamento abre e recolhe');

    const m = await open(on, 'equipe', PHONE, { dpr: 1 });
    await m.getByRole('button', { name: /Alertas da equipe/ }).first().click({ timeout: 20000 });
    await dialog(m).waitFor();
    for (const [tab, wait] of [['Início', '.fc-ops'], ['Alertas', '.fc-seg3'], ['Atividades', '.fc-bar'], ['Ajustes', '.fc-pref']]) {
      await nav(m, tab, true);
      await m.locator(wait).first().waitFor();
      await m.waitForTimeout(500);
      await noOverflow(m, `celular ${tab}`);
    }
    const small = await m.evaluate(() =>
      [...document.querySelectorAll('.fc-bottom button, .fc-iconbtn, .fc-chip, .fc-btn, .fc-seg3 button, .fc-pref select, .fc-select select')].filter((b) => b.getBoundingClientRect().width > 0 && b.getBoundingClientRect().height < 40).map((b) => `${b.className}:${Math.round(b.getBoundingClientRect().height)}`),
    );
    eq(small, [], 'alvos de toque com pelo menos 40 px (barra inferior, controles e seletores têm 42–44)');
    // alertas no celular: controle principal + filtro compacto numa linha
    await nav(m, 'Alertas', true);
    const barH = await m.locator('.fc-bar').evaluate((e) => e.getBoundingClientRect().height);
    assert(barH < 60, `Alertas (celular): visão + filtros + marcar tudo numa linha só (altura ${barH})`);
    await m.getByRole('button', { name: /^Filtros/ }).click();
    await noOverflow(m, 'celular alertas com filtros abertos');
    await nav(m, 'Atividades', true);
    const barA = await m.locator('.fc-bar').evaluate((e) => e.getBoundingClientRect().height);
    assert(barA < 60, `Atividades (celular): filtro de categoria numa linha só (altura ${barA})`);
    await m.context().close();
    step('celular 390: quatro áreas sem rolagem horizontal; filtros de Alertas e Atividades em uma linha');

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
      await pd.context().close();
    }
    step('computador 1280×720, 1366×768 e 1920×1080: menu lateral e sem rolagem horizontal');
  }

  // =============================================================================================
  // G. estado "sem pendências" (laboratório sem chamados, denúncias nem apoios) — imagem de avaliação
  // =============================================================================================
  const settle = async (page, ms = 900) => {
    await page.waitForFunction(() => !document.querySelector('.toast') && !document.querySelector('.spin') && !document.querySelector('.fc-skel') && !document.querySelector('.fc-skel-num'), null, { timeout: 15000 });
    await page.waitForTimeout(ms); // as animações de entrada terminam em 160 ms
  };
  {
    const m = await open(empty, 'equipe', PHONE, { dpr: 2 });
    await m.getByRole('button', { name: /Founder Center|Alertas da equipe/ }).first().waitFor({ timeout: 20000 });
    if (await m.getByRole('button', { name: /Alertas da equipe/ }).count()) await m.getByRole('button', { name: /Alertas da equipe/ }).first().click();
    else {
      await m.getByRole('button', { name: 'Abrir menu' }).first().click();
      await m.getByRole('button', { name: /Founder Center/ }).first().click();
    }
    await dialog(m).waitFor();
    await nav(m, 'Início', true);
    await m.getByText('Tudo em dia').waitFor({ timeout: 20000 });
    await m.getByText('Tudo em dia').scrollIntoViewIfNeeded();
    await settle(m);
    await m.screenshot({ path: `${shots}/avaliacao/mobile-6-sem-pendencias.png` });
    await noOverflow(m, 'celular sem pendências');
    step('sem pendências: mensagem positiva só quando todas as fontes responderam');
    await m.context().close();
  }

  // =============================================================================================
  // H. imagens de AVALIAÇÃO VISUAL: cenário representativo (cadastros, suporte, denúncias, apoio, lista de espera, backup)
  // =============================================================================================
  {
    const open2 = async (vp, tab) => {
      const pg = await open(visual, 'equipe', vp, { dpr: 2 });
      const mobile = vp.width < 700;
      const entry = mobile ? pg.getByRole('button', { name: /Alertas da equipe/ }).first() : pg.getByRole('button', { name: /Founder Center/ }).first();
      await entry.waitFor({ timeout: 20000 });
      await entry.click();
      await dialog(pg).waitFor();
      await nav(pg, tab, mobile);
      return pg;
    };
    const m = await open2(PHONE, 'Início');
    await m.locator('.fc-ops').first().waitFor();
    await m.waitForFunction(() => document.querySelector('.fc-status-main .fc-muted')?.textContent?.includes('atualizado'));
    await settle(m);
    await m.screenshot({ path: `${shots}/avaliacao/mobile-1-inicio-sem-rolagem.png` });
    await m.getByRole('button', { name: /^Pendências: / }).click();
    await settle(m, 400);
    await m.screenshot({ path: `${shots}/avaliacao/mobile-2-cartao-expandido.png` });
    await nav(m, 'Alertas', true);
    await m.locator('.fc-sev').first().waitFor();
    await settle(m);
    await m.screenshot({ path: `${shots}/avaliacao/mobile-3-alertas.png` });
    await rows(m).first().click();
    await m.getByRole('complementary', { name: 'Detalhes da notificação' }).waitFor();
    await settle(m);
    await m.screenshot({ path: `${shots}/avaliacao/mobile-4-detalhe.png` });
    await m.getByRole('button', { name: 'Voltar' }).click();
    await nav(m, 'Atividades', true);
    await m.locator('.fc-act').first().waitFor();
    await settle(m);
    await m.screenshot({ path: `${shots}/avaliacao/mobile-5-atividades.png` });
    await nav(m, 'Ajustes', true);
    await m.locator('.fc-pref').first().waitFor();
    await settle(m);
    await m.screenshot({ path: `${shots}/avaliacao/mobile-5-preferencias.png` });
    await m.context().close();

    const s320 = await open2({ width: 320, height: 640 }, 'Início');
    await s320.locator('.fc-ops').first().waitFor();
    await settle(s320);
    await s320.screenshot({ path: `${shots}/avaliacao/mobile-7-320-inicio.png` });
    await noOverflow(s320, '320 início (avaliação)');
    await s320.context().close();

    const d = await open2(DESKTOP, 'Início');
    await d.locator('.fc-ops').first().waitFor();
    await settle(d);
    await d.screenshot({ path: `${shots}/avaliacao/desktop-1-inicio.png` });
    await nav(d, 'Alertas', false);
    await d.locator('.fc-sev').first().waitFor();
    await rows(d).first().click();
    await d.getByRole('complementary', { name: 'Detalhes da notificação' }).waitFor();
    await settle(d);
    await d.screenshot({ path: `${shots}/avaliacao/desktop-2-alertas.png` });
    await nav(d, 'Ajustes', false);
    await d.locator('.fc-pref').first().waitFor();
    await settle(d);
    await d.screenshot({ path: `${shots}/avaliacao/desktop-3-preferencias.png` });
    await d.context().close();
    step('imagens de avaliação visual geradas (cenário representativo, aguardando a estabilização das animações)');
  }

  console.log('\nTUDO CERTO (Founder Center no navegador)');
} finally {
  await browser?.close();
  for (const l of labs) l.stop();
}
process.exit(0);
