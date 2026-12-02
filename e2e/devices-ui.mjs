// "Seus dispositivos" (N4.1) no NAVEGADOR, contra o servidor real do laboratório (banco temporário, caixa de teste; nada é enviado de verdade).
// Cobre: lista da própria conta, aparelho atual marcado, renomear, teste com resultado honesto (simulado), revogar, ausência de segredos
// na tela, outra conta sem acesso, motor desligado e layout sem rolagem horizontal no celular. UM screenshot em e2e/screenshots/founder
// (pasta ignorada pelo git). Viewport emulado NÃO é validação em celular real.
// Uso: npm run build && node e2e/devices-ui.mjs
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { startLab } from '../scripts/notifications-lab.mjs';
import { autoConfirm } from './_ui.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const shots = path.resolve('e2e/screenshots/founder');
mkdirSync(shots, { recursive: true });
const step = (m) => console.log(`✓ ${m}`);
const assert = (c, m) => {
  if (!c) throw new Error(`FALHOU: ${m}`);
};
const eq = (a, b, m) => assert(JSON.stringify(a) === JSON.stringify(b), `${m} (esperado ${JSON.stringify(b)}, veio ${JSON.stringify(a)})`);

const keys = { p256dh: 'p'.repeat(30), auth: 'a'.repeat(12) };
const ENDPOINTS = ['https://fcm.googleapis.com/fcm/send/ui-secret-aaaa', 'https://fcm.googleapis.com/fcm/send/ui-secret-bbbb', 'https://fcm.googleapis.com/fcm/send/ui-secret-cccc'];
const INSTALLS = ['install-ui-celular-1111', 'install-ui-notebook-2222', 'install-ui-tablet-3333'];

let browser;
const labs = [];
try {
  const on = await startLab({ port: 3330, seed: 'full' });
  const off = await startLab({ port: 3331, seed: 'full', engine: false });
  labs.push(on, off);
  const tk = on.users.equipe.token;
  const sub = (i, extra = {}) => on.api('/push/subscribe', { endpoint: ENDPOINTS[i], keys, installId: INSTALLS[i], platform: 'web', permission: 'granted', ...extra }, tk);
  await sub(0, { name: 'Celular da Fundadora', platform: 'android' });
  await sub(1, { name: 'Notebook' });
  await sub(2, { name: 'Tablet', permission: 'denied' });
  browser = await chromium.launch();

  async function open(lab, user, vp, install) {
    const mobile = vp.width < 700;
    const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile });
    await ctx.addInitScript(([t, i]) => {
      localStorage.setItem('resenha.token', t);
      if (i) localStorage.setItem('resenha.install', i);
    }, [lab.users[user].token, install]);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => console.error('[pageerror]', e.stack?.split('\n').slice(0, 4).join(' | ')));
    autoConfirm(page);
    await page.goto(lab.base + '/app');
    return page;
  }
  const PHONE = { width: 390, height: 844 };
  const goPrefs = async (p) => {
    await p.getByRole('button', { name: /Alertas da equipe/ }).first().click();
    await p.getByRole('dialog', { name: 'Founder Center' }).waitFor();
    await p.locator('.fc-bottom').getByRole('button', { name: 'Ajustes' }).click();
    await p.getByRole('region', { name: 'Seus dispositivos' }).waitFor();
  };

  // ---- conta da equipe, celular ----
  const p = await open(on, 'equipe', PHONE, INSTALLS[0]);
  await goPrefs(p);
  const sec = p.getByRole('region', { name: 'Seus dispositivos' });
  await sec.locator('.fc-dev').nth(2).waitFor();
  eq(await sec.locator('.fc-dev').count(), 3, 'lista os 3 aparelhos da própria conta');
  const txt = await sec.innerText();
  assert(/Celular da Fundadora/.test(txt) && /Notebook/.test(txt) && /Tablet/.test(txt), 'mostra os nomes');
  eq(await sec.locator('.fc-dev', { hasText: 'Celular da Fundadora' }).getByText('Este aparelho').count(), 1, 'o aparelho atual (installId local) é marcado');
  assert(/Permissão de notificação negada/.test(await sec.locator('.fc-dev', { hasText: 'Tablet' }).innerText()), 'permissão negada reportada aparece como tal');
  assert(/ainda não recebem notificações em segundo plano/.test(txt), 'avisa que Android nativo e Windows ainda não recebem (nada falso como disponível)');
  step('lista, aparelho atual e estados honestos');

  // ---- sem segredos na tela nem nas respostas ----
  const html = await p.content();
  assert(!/fcm\.googleapis|ui-secret|p{30}|a{12}/.test(html), 'a tela NÃO contém endpoint nem chaves');
  const raw = JSON.stringify((await on.api('/devices', null, tk)).devices);
  assert(!/fcm\.googleapis|ui-secret|"endpoint"|p256dh/.test(raw), 'a API NÃO devolve endpoint nem chaves');
  step('sem segredos na tela nem na API');

  // ---- layout ----
  const sw = await p.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  assert(sw[0] <= sw[1], `sem rolagem horizontal no celular (${sw})`);
  const dlg = await p.getByRole('dialog', { name: 'Founder Center' }).evaluate((e) => [e.scrollWidth, e.clientWidth]);
  assert(dlg[0] <= dlg[1], `a central também não rola na horizontal (${dlg})`);
  step('sem rolagem horizontal (390 px)');

  // ---- teste: resultado honesto (laboratório = simulado) ----
  await sec.getByRole('button', { name: 'Enviar teste para Notebook' }).click();
  await sec.getByRole('status').filter({ hasText: 'SIMULADO' }).waitFor();
  assert(!/(^|[^o] )apareceu/.test(await sec.locator('.fc-dev', { hasText: 'Notebook' }).innerText().then((t) => t.replace('não prova que apareceu', ''))), 'não promete que o aviso apareceu');
  assert(/provedor aceitou/i.test(await sec.locator('.fc-dev', { hasText: 'Notebook' }).innerText()), 'estado "o provedor aceitou" separado de "confirmado"');
  step('teste por aparelho: resultado simulado e honesto');

  // ---- renomear ----
  await sec.getByRole('button', { name: 'Renomear Notebook' }).click();
  const ask = p.getByRole('dialog', { name: 'Nome deste aparelho' });
  await ask.locator('input').fill('Notebook do escritório');
  await ask.getByRole('button', { name: 'Salvar' }).click();
  await sec.getByText('Notebook do escritório').waitFor();
  eq((await on.api('/devices', null, tk)).devices.some((d) => d.name === 'Notebook do escritório'), true, 'renomear persiste no servidor');
  step('renomear');

  // ---- screenshot ÚNICO ----
  await sec.scrollIntoViewIfNeeded();
  await p.screenshot({ path: `${shots}/n4-devices-390.png` });

  // ---- revogar outro aparelho ----
  await sec.getByRole('button', { name: 'Revogar Tablet' }).click();
  await sec.locator('.fc-dev', { hasText: 'Tablet' }).waitFor({ state: 'detached' });
  eq((await on.api('/devices', null, tk)).devices.length, 2, 'revogado no servidor');
  step('revogar');

  // ---- outra conta não vê os aparelhos da equipe ----
  eq((await on.api('/devices', null, on.users.ana.token)).devices.length, 0, 'outra conta vê só os PRÓPRIOS aparelhos (nenhum)');
  const del = await on.api(`/devices/${(await on.api('/devices', null, tk)).devices[0].id}`, null, on.users.ana.token, 'DELETE');
  eq(del.status, 404, 'outra conta não revoga o aparelho alheio (404)');
  step('isolamento entre contas');

  // ---- motor desligado ----
  eq((await off.api('/devices', null, off.users.equipe.token)).status, 404, 'motor desligado: rotas de dispositivos respondem 404');
  step('motor desligado');
  console.log('\nOK: dispositivos no navegador');
} finally {
  await browser?.close();
  for (const l of labs) l.stop();
}
process.exit(0);
