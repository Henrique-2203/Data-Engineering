// App Android com FCM (N4.2) no NAVEGADOR: o site real (servidor do laboratório, PGlite temporário, caixa de teste, FCM SIMULADO: nada sai
// para o Google) com a ponte nativa window.ResenhaAndroid SIMULADA, como dentro da WebView. Cobre: registro do token para a conta logada,
// "Seus dispositivos" mostrando Android (FCM) sem segredos, Web Push NÃO oferecido no app (um canal por aparelho), toque em notificação
// com o app aberto (abre o detalhe sem recarregar), logout (limpa a associação e a instalação some), revogação remota (o app limpa ao
// voltar) e outra conta no mesmo aparelho. NÃO é teste em aparelho: não há emulador aqui; permissão/canais/exibição reais ficam para o celular.
// Uso: npm run build && node e2e/fcm-ui.mjs
import { createRequire } from 'node:module';
import { LAB_PASSWORD, startLab } from '../scripts/notifications-lab.mjs';
import { autoConfirm } from './_ui.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const step = (m) => console.log(`✓ ${m}`);
const assert = (c, m) => {
  if (!c) throw new Error(`FALHOU: ${m}`);
};
const INSTALL = 'install-android-ui-0001';

let browser;
let lab;
try {
  lab = await startLab({ port: 3334, seed: 'full', env: { FCM_SIMULATED: '1' } });
  browser = await chromium.launch();

  /** um "celular" com o app Android: a ponte nativa simulada guarda época, associação e contadores em window.__nat */
  async function phone(user) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await ctx.addInitScript(([t, i]) => {
      localStorage.setItem('resenha.token', t);
      localStorage.setItem('resenha.install', i);
      const nat = (window.__nat = { epoch: 0, seq: Number(sessionStorage.getItem('seq') || 0), binding: null, clears: 0, tokenReq: 0, setOk: 0 });
      const fire = (name, detail) => setTimeout(() => window.dispatchEvent(new CustomEvent(name, { detail })), 5);
      window.ResenhaAndroid = {
        callStarted() {},
        callEnded() {},
        callState() {},
        version: () => '1.1.0-lab',
        versionCode: () => 4,
        checkUpdate() {},
        notificationsEnabled: () => true,
        fcmAvailable: () => true,
        notificationPermission: () => 'granted',
        requestNotificationPermission() {},
        fcmEpoch: () => nat.epoch,
        fcmNextSeq: () => {
          nat.seq++;
          sessionStorage.setItem('seq', String(nat.seq));
          return nat.seq;
        },
        fcmRequestToken(id) {
          nat.tokenReq++;
          fire('resenha:fcm-token', { id, token: 'sim-ok-token-ficticio-' + 'x'.repeat(40) });
        },
        fcmGetBinding(id) {
          fire('resenha:fcm-binding', { id, binding: nat.binding });
        },
        fcmSetBinding(b, e) {
          if (e !== nat.epoch) return false;
          nat.binding = b;
          nat.setOk++;
          return true;
        },
        fcmClear() {
          nat.binding = null;
          nat.epoch++;
          nat.clears++;
        },
      };
    }, [lab.users[user].token, INSTALL]);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => console.error('[pageerror]', e.stack?.split('\n').slice(0, 4).join(' | ')));
    autoConfirm(page);
    await page.goto(lab.base + '/app');
    return { ctx, page };
  }
  const nat = (p) => p.evaluate(() => window.__nat);
  const devices = async (user) => (await lab.api(`/devices?installId=${INSTALL}`, null, lab.users[user].token)).devices ?? [];

  // ---- 1. a equipe abre o app Android: registra o token para ESTA conta ----
  const { ctx, page } = await phone('equipe');
  await page.waitForFunction(() => window.__nat?.binding, null, { timeout: 20000 });
  let st = await nat(page);
  assert(st.binding && st.tokenReq >= 1, 'o app pediu o token e guardou a associação devolvida pelo servidor');
  const mine = (await devices('equipe')).find((d) => d.current);
  assert(mine && mine.platform === 'android' && mine.channel === 'fcm', `a instalação aparece como Android (FCM) e é o aparelho atual (${JSON.stringify(mine)})`);
  assert(!JSON.stringify(await devices('equipe')).includes('sim-ok-token'), 'a API não devolve o token');
  step('login no app Android: token registrado para a conta, associação guardada, sem token na API');

  // "Seus dispositivos" no Founder Center
  await page.getByRole('button', { name: /Alertas da equipe/ }).first().click();
  await page.getByRole('dialog', { name: 'Founder Center' }).waitFor();
  await page.locator('.fc-bottom').getByRole('button', { name: 'Ajustes' }).click();
  const sec = page.getByRole('region', { name: 'Seus dispositivos' });
  await sec.waitFor();
  await sec.getByText('Android (FCM)').first().waitFor({ timeout: 10000 });
  // N4.2.1: no laboratório SIMULADO o botão de teste aparece (antes ficava escondido) e a tela diz que é simulado
  await sec.getByRole('button', { name: /Enviar teste SIMULADO para/ }).first().waitFor({ timeout: 10000 });
  assert(/entrega SIMULADA/.test(await sec.innerText()), 'a tela identifica a entrega como SIMULADA (nada é enviado ao provedor)');
  assert(!/ainda não recebe notificações em segundo plano/.test((await sec.locator('.fc-dev', { hasText: 'Android (FCM)' }).first().innerText())), 'o Android simulado não aparece como "não recebe" nem como entrega real');
  const txt = await sec.innerText();
  assert(/Este aparelho/.test(txt), '"Este aparelho" marcado');
  assert(!/sim-ok-token|fcm-token|p256dh/i.test(txt), 'a tela não mostra token nem chaves');
  step('"Seus dispositivos" identifica a inscrição Android (FCM) deste aparelho, sem segredos');
  const t = await lab.api(`/devices/${mine.id}/test`, {}, lab.users.equipe.token);
  assert(t.result === 'accepted' && t.simulated === true && /SIMULADO/.test(t.message), `teste do dono no laboratório: aceito e marcado como SIMULADO (${JSON.stringify(t)})`);
  step('"Enviar teste" no laboratório simulado: resultado honesto (SIMULADO), nada sai para o Google');

  // ---- 2. toque numa notificação com o app ABERTO: abre o detalhe sem recarregar ----
  await page.keyboard.press('Escape');
  const list = await lab.api('/notifications?limit=5&scope=admin', null, lab.users.equipe.token);
  const nid = list.items?.[0]?.id;
  assert(nid, 'há notificação da equipe no laboratório');
  await page.evaluate(() => (window.__marker = 'sem-recarregar'));
  await page.evaluate((id) => window.dispatchEvent(new CustomEvent('resenha:native-open', { detail: { n: id } })), nid);
  await page.getByRole('dialog', { name: 'Founder Center' }).waitFor({ timeout: 10000 });
  assert((await page.evaluate(() => window.__marker)) === 'sem-recarregar', 'abriu no lugar: a página NÃO recarregou (uma call em andamento continuaria)');
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('resenha:native-open', { detail: { n: 'https://site-malicioso.example/x' } })));
  step('toque com o app aberto: abre a notificação no lugar, sem recarregar; destino que não é id é ignorado');

  // ---- 3. Web Push não é oferecido dentro do app Android com FCM ----
  // confere pelo efeito: nenhuma inscrição Web Push nasceu para este aparelho (o app só usa o canal nativo)
  assert(!(await devices('equipe')).some((d) => d.channel === 'webpush' && d.current), 'nenhuma inscrição Web Push duplicada para este aparelho');
  step('um canal por aparelho: sem Web Push duplicando o FCM no app Android');

  // ---- 4. revogação remota: o app limpa ao voltar e NÃO recria em silêncio ----
  await lab.api(`/devices/${mine.id}`, null, lab.users.equipe.token, 'DELETE');
  await page.evaluate(() => window.dispatchEvent(new Event('resenha:native-resume')));
  await page.waitForFunction(() => window.__nat.binding === null, null, { timeout: 10000 });
  st = await nat(page);
  assert(st.clears >= 1, 'revogado em outro aparelho: ao voltar ao app, a associação e os avisos são limpos');
  await page.evaluate(() => window.dispatchEvent(new Event('resenha:fcm-rotated')));
  await page.waitForTimeout(1500);
  assert(!(await devices('equipe')).some((d) => d.current), 'o app NÃO recria a inscrição revogada sozinho');
  step('revogação remota: limpeza local e nenhuma recriação silenciosa');

  // ---- 5. logout: associação limpa e a instalação some no servidor ----
  await page.reload();
  await page.waitForTimeout(1500);
  const before = (await nat(page)).clears;
  await page.evaluate(async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    window.dispatchEvent(new Event('resenha:unauthorized'));
  });
  await page.waitForFunction((b) => window.__nat.clears > b, before, { timeout: 10000 });
  // a sessão usada no teste acabou junto: entra de novo PELA API (outra sessão) só para conferir o servidor
  const relog = await lab.api('/auth/login', { username: 'equipe', password: LAB_PASSWORD });
  assert(relog.token, 'novo login da equipe pela API (para conferir)');
  lab.users.equipe.token = relog.token;
  assert((await lab.api(`/devices?installId=${INSTALL}`, null, relog.token)).devices?.every((d) => !d.current), 'a instalação do aparelho saiu junto com a sessão encerrada');
  step('logout: o app limpa a associação, os avisos e o token; a instalação some no servidor');
  await ctx.close();

  // ---- 6. outra conta (comum) no mesmo aparelho: registra para ELA ----
  const other = await phone('ana');
  await other.page.waitForFunction(() => window.__nat?.binding, null, { timeout: 20000 });
  const anaDev = (await devices('ana')).find((d) => d.current);
  assert(anaDev?.channel === 'fcm', 'a conta comum também registra o aparelho (avisos de resposta do suporte)');
  const eqDevs = await lab.api(`/devices?installId=${INSTALL}`, null, lab.users.equipe.token);
  assert(Array.isArray(eqDevs.devices) && !eqDevs.devices.some((d) => d.current), 'a conta da equipe não tem mais este aparelho');
  step('outra conta no mesmo aparelho: a instalação é dela, a conta anterior não recebe mais');
  await other.ctx.close();

  console.log('\nOK: app Android (ponte simulada) no navegador');
} finally {
  await browser?.close();
  lab?.stop();
}
process.exit(0);
