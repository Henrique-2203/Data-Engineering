// Notification Engine (N1) com o servidor REAL: produtores existentes (suporte, denúncias, cadastro, lista de espera, apoio),
// privacidade dos payloads, Web Push existente, Socket.IO, sincronização, preferências, isolamento e a flag desligada.
// Nada é enviado de verdade (caixa de teste) e nenhuma credencial de produção é usada.
// Uso: node e2e/notifications.mjs
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { tempDir } from './_tmp.mjs';

const require = createRequire(import.meta.url);
const { io } = require('socket.io-client');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const step = (m) => console.log(`✓ ${m}`);
const assert = (c, m) => {
  if (!c) throw new Error(`FALHOU: ${m}`);
};

function start(port, env) {
  const server = spawn(process.execPath, ['--import', 'tsx', 'server/src/index.ts'], {
    env: { ...process.env, PORT: String(port), DATA_DIR: tempDir('resenha-notif-e2e-'), PLATFORM_ADMINS: 'equipe,fundador', NOTIFICATION_TICK_MS: '300', ...env },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  server.stderr.on('data', (d) => /\[ice\]|BACKUP_KEY/.test(d) || process.stderr.write(`[server ${port}] ${d}`));
  const base = `http://localhost:${port}`;
  const api = async (p, body, token, method) => {
    const res = await fetch(`${base}/api${p}`, {
      method: method ?? (body ? 'POST' : 'GET'),
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, ...(await res.json().catch(() => ({}))) };
  };
  return { server, base, api };
}
async function ready(s) {
  for (let i = 0; i < 80; i++) {
    try {
      if ((await fetch(`${s.base}/api/health`)).ok) return;
    } catch {}
    await sleep(500);
  }
  throw new Error('servidor não subiu');
}
const reg = (s, u) => s.api('/auth/register', { username: u, password: 'Cor-Forte-Xis-42', displayName: u, acceptTerms: true });
const SEGREDOS = ['SEGREDO-ASSUNTO-123', 'SEGREDO-CORPO-456', 'SEGREDO-DENUNCIA-789', 'SEGREDO-LISTA-321'];
const clean = (obj, what) => {
  const text = JSON.stringify(obj);
  for (const x of SEGREDOS) assert(!text.includes(x), `${what} NÃO contém dado de terceiros (${x})`);
};

const on = start(3205, { NOTIFICATION_ENGINE_ENABLED: '1', NOTIFICATION_TEST_OUTBOX: '1', PUSH_TEST_OUTBOX: '1' });
const off = start(3206, { PUSH_TEST_OUTBOX: '1' });
const sockets = [];
try {
  await Promise.all([ready(on), ready(off)]);

  // =============== servidor com o motor LIGADO ===============
  const equipe = await reg(on, 'equipe');
  const fundador = await reg(on, 'fundador');
  const ana = await reg(on, 'ana');
  const bia = await reg(on, 'bia');
  const A = on.api;
  const list = async (t, q = '') => (await A(`/notifications?limit=50${q}`, null, t)).items ?? [];
  const waitFor = async (fn, what, ms = 8000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const v = await fn();
      if (v) return v;
      await sleep(150);
    }
    throw new Error(`FALHOU (tempo esgotado): ${what}`);
  };
  assert((await A('/notifications/status', null, ana.token)).enabled === true, 'motor ligado: /status = true');
  // os próprios cadastros de teste já geraram avisos de "nova conta" para a equipe: usamos linhas de base
  await waitFor(async () => (await list(equipe.token, '&category=signups')).length >= 4, 'avisos dos cadastros iniciais');
  await sleep(800);
  const baseUnread = (await A('/notifications/unread-count', null, equipe.token)).unread;
  const baseSignups = (await list(equipe.token, '&category=signups')).length;
  await A('/notifications/read', { all: true }, equipe.token); // zera a de base para os contadores dos próximos passos
  await A('/notifications/read', { all: true }, fundador.token);

  // quem está com o app aberto recebe em tempo real
  const watch = (token) =>
    new Promise((resolve) => {
      const s = io(on.base, { auth: { token }, transports: ['websocket'] });
      const got = [];
      s.on('notification:new', (d) => got.push(d));
      s.on('ready', () => resolve({ s, got }));
      sockets.push(s);
    });
  const wEquipe = await watch(equipe.token);
  const wAna = await watch(ana.token);

  // Web Push existente: a equipe se inscreve pelo fluxo de sempre
  const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/notif-e2e-endpoint-equipe';
  const keys = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' };
  assert((await A('/push/subscribe', { endpoint: ENDPOINT, keys }, equipe.token)).ok, 'inscrição de push (rota existente) continua funcionando');
  assert((await A('/push/subscribe', { endpoint: ENDPOINT, keys })).status === 401, 'inscrever dispositivo sem autenticação: 401');
  assert((await A('/push/subscribe', { endpoint: 'https://evil.example/x', keys }, equipe.token)).status === 400, 'endpoint fora da lista de provedores: recusado (proteção SSRF preservada)');
  assert((await A('/push/key', null, equipe.token)).key, 'chave VAPID existente continua sendo entregue');
  step('Web Push existente: chave VAPID, inscrição autenticada e bloqueio de endpoints não permitidos preservados');

  // ---------- suporte ----------
  const t1 = await A('/support', { category: 'bug', subject: SEGREDOS[0], message: SEGREDOS[1] }, ana.token);
  assert(t1.ticket?.id, 'chamado criado (fluxo existente intacto)');
  const supEquipe = await waitFor(async () => (await list(equipe.token, '&category=support'))[0], 'a equipe recebe o aviso de novo chamado');
  assert(supEquipe.priority === 2 && supEquipe.scope === 'admin' && supEquipe.target === 'admin:support' && supEquipe.entityId === t1.ticket.id, `P2 administrativa com destino fechado e id seguro (${JSON.stringify(supEquipe)})`);
  assert(supEquipe.title === 'Novo chamado de suporte' && supEquipe.body === 'Um chamado aguarda a equipe.', 'texto genérico (sem assunto nem mensagem)');
  assert((await list(fundador.token, '&category=support')).length === 1, 'toda a equipe recebe');
  assert((await list(ana.token)).length === 0 && (await list(bia.token)).length === 0, 'usuário comum NÃO recebe notificação administrativa');
  await waitFor(async () => wEquipe.got.length >= 1, 'o app da equipe recebe em tempo real (Socket.IO)');
  assert(wEquipe.got.find((g) => g.category === 'support')?.title === 'Novo chamado de suporte' && wEquipe.got.find((g) => g.category === 'support')?.unread === 1, `evento em tempo real com texto genérico e contador de não lidas (${JSON.stringify(wEquipe.got.find((g) => g.category === 'support'))})`);
  await sleep(400);
  assert(wAna.got.length === 0, 'o app de usuário comum não recebe nada em tempo real');
  const outbox1 = await waitFor(async () => {
    const o = (await A('/notifications/test-outbox', null, equipe.token)).items;
    return o.some((i) => i.channel === 'webpush') ? o : null;
  }, 'o push de teste da equipe sai (caixa de teste)');
  const wp1 = outbox1.filter((i) => i.channel === 'webpush');
  assert(wp1.length === 1 && wp1[0].subscriptions === 1 && wp1[0].priority === 2, 'Web Push (caixa de teste): só a conta inscrita, P2');
  assert(!outbox1.some((i) => i.userId === ana.user.id || i.userId === bia.user.id), 'nada na caixa para usuário comum');
  step('suporte: novo chamado vira P2 genérico só para a equipe, em tempo real e no push (caixa de teste); usuário comum não recebe nada');

  // resposta da equipe NÃO gera aviso administrativo; resposta da pessoa gera
  const countSupport = async () => (await list(equipe.token, '&category=support')).length;
  const before = await countSupport();
  await A(`/support/${t1.ticket.id}/messages`, { message: 'Resposta da equipe' }, equipe.token);
  await sleep(800);
  assert((await countSupport()) === before, 'resposta DA EQUIPE não gera aviso administrativo (já tem o fluxo próprio)');
  await A(`/support/${t1.ticket.id}/messages`, { message: SEGREDOS[1] }, ana.token);
  await waitFor(async () => (await countSupport()) === before + 1, 'resposta da pessoa avisa a equipe');
  step('resposta em chamado: só a resposta da pessoa avisa a equipe');

  // ---------- denúncias: aviso genérico; só motivos graves sobem para P1 ----------
  // a denúncia só vale entre pessoas que se conhecem (regra existente): servidor em comum
  const { guild } = await A('/guilds', { name: 'Galera' }, ana.token);
  await A(`/invites/${guild.inviteCode}/join`, {}, bia.token);
  const r1 = await A('/reports', { type: 'user', id: ana.user.id, reason: 'harassment', details: SEGREDOS[2] }, bia.token);
  assert(r1.ok, `denúncia criada (fluxo existente intacto) ${JSON.stringify(r1)}`);
  const rep1 = await waitFor(async () => (await list(equipe.token, '&category=reports'))[0], 'a equipe recebe o aviso de denúncia');
  assert(rep1.priority === 2 && rep1.body === 'Uma nova ocorrência aguarda análise da equipe.' && rep1.target === 'admin:reports', `denúncia comum = P2, aviso genérico (${rep1.priority})`);
  assert((await A('/reports', { type: 'user', id: bia.user.id, reason: 'minors', details: SEGREDOS[2] }, ana.token)).ok, 'denúncia grave criada');
  await waitFor(async () => (await list(equipe.token, '&category=reports')).length === 2, 'segundo aviso de denúncia');
  const reps = await list(equipe.token, '&category=reports');
  assert(reps.some((r) => r.priority === 1) && reps.some((r) => r.priority === 2), 'só o motivo grave (menores) sobe para P1; a comum continua P2 e nenhuma vira P0');
  assert(!reps.some((r) => r.priority === 0), 'nenhuma denúncia é P0 automaticamente');
  step('denúncias: aviso genérico; comum = P2, motivo grave = P1, nunca P0 automático');

  // ---------- cadastro e lista de espera (P3, agrupados) ----------
  await reg(on, 'caio');
  await waitFor(async () => (await list(equipe.token, '&category=signups')).length === baseSignups + 1, 'aviso de nova conta');
  await reg(on, 'duda');
  await waitFor(async () => (await list(equipe.token, '&category=signups')).length === baseSignups + 2, 'segundo aviso de nova conta (na central)');
  const sig = await list(equipe.token, '&category=signups');
  assert(sig.every((s) => s.priority === 3 && s.body === 'Uma nova conta entrou no Resenha.' && !JSON.stringify(s).match(/caio|duda/)), 'P3 genérico, sem nome da conta');
  await sleep(1500);
  const wpSign = (await A('/notifications/test-outbox', null, equipe.token)).items.filter((i) => i.channel === 'webpush' && i.priority === 3);
  assert(wpSign.length <= 1, `contas novas seguidas dentro da mesma janela: no máximo UM push P3 (agrupado) e todas na central (${wpSign.length})`);
  assert(wEquipe.got.filter((g) => g.category === 'signups').length >= 2, 'mas cada conta nova aparece em tempo real (o agrupamento só vale para o push)');
  assert((await A('/waitlist', { name: 'Fulano', email: 'lista@exemplo.com', platforms: ['windows'], consent: true, website: '' })).position, 'lista de espera (fluxo existente) intacta');
  await waitFor(async () => (await list(equipe.token, '&category=waitlist')).length === 1, 'aviso de lista de espera');
  assert((await list(equipe.token, '&category=waitlist'))[0].body === 'Alguém entrou na lista de espera.', 'aviso sem nome nem e-mail');
  step('novas contas e lista de espera: P3 genéricos, agrupados no push, sem nome/e-mail');

  // ---------- apoio: só o aviso de pendência; a confirmação continua manual ----------
  const s0 = (await A('/admin/apoio', null, equipe.token)).settings;
  await A('/admin/apoio', { ...s0, enabled: true, pixKey: '123e4567-e89b-12d3-a456-426614174000', name: 'Teste', city: 'Cidade', deadline: '2099-12-31' }, equipe.token, 'PUT');
  await A('/apoio', null, ana.token); // cria o código da pessoa
  const claim = await A('/apoio/claim', {}, ana.token);
  assert(claim.status === 'pending', `pedido de selo registrado (${JSON.stringify(claim)})`);
  const ap = await waitFor(async () => (await list(equipe.token, '&category=apoio'))[0], 'aviso de apoio pendente');
  assert(ap.priority === 2 && ap.body === 'Um apoio aguarda a conferência da equipe.' && !/R\$|\d{2,}/.test(ap.body), 'apoio pendente: P2 sem valores');
  assert((await A('/admin/apoio', null, equipe.token)).totals.confirmed === 0, 'nada foi confirmado pelo motor: a confirmação segue o fluxo manual da equipe');
  step('apoio: aviso de pendência sem valores; confirmação continua só no fluxo manual');

  // ---------- privacidade em tudo ----------
  const everything = [await list(equipe.token), await list(fundador.token), (await A('/notifications/test-outbox', null, equipe.token)).items, wEquipe.got, await A('/notifications/diagnostics', null, equipe.token)];
  clean(everything, 'nenhuma notificação, evento em tempo real, push ou diagnóstico');
  const text = JSON.stringify(everything);
  assert(!/lista@exemplo|\b\d{1,3}(\.\d{1,3}){3}\b|authorization|bearer/i.test(text) && !text.includes(equipe.token) && !text.includes(ana.token), 'sem e-mail, IP nem token em nenhum payload');
  step('privacidade: assunto, mensagem, detalhes de denúncia, e-mail, IP e token NÃO aparecem em nenhuma notificação, push, evento ou diagnóstico');

  // ---------- isolamento ----------
  assert((await A('/notifications/diagnostics', null, ana.token)).status === 404, 'usuário comum: diagnóstico 404');
  assert((await A('/notifications/test-outbox', null, ana.token)).status === 404, 'usuário comum: caixa de teste 404');
  assert((await A('/notifications/preferences', { preferences: [{ category: 'support', mode: 'off' }] }, ana.token, 'PUT')).status === 403, 'usuário comum não altera preferências administrativas');
  assert((await A(`/notifications/${supEquipe.id}`, null, ana.token)).status === 404, 'usuário comum abrindo a notificação da equipe pelo id: 404');
  assert((await A(`/notifications/${supEquipe.id}`, null, fundador.token)).status === 404, 'outro membro da equipe abrindo a notificação alheia: 404');
  assert((await A('/notifications/read', { ids: [supEquipe.id] }, bia.token)).updated === 0, 'ler a notificação de terceiros não altera nada');
  assert((await A('/notifications')).status === 401, 'sem autenticação: 401');
  assert((await A(`/notifications/${supEquipe.id}`, null, equipe.token)).item.read === false, 'e a notificação da equipe continua não lida');
  step('isolamento: usuário comum e outra conta da equipe não leem nem alteram notificações alheias; tudo exige login');

  // ---------- troca de conta no mesmo aparelho ----------
  // o mesmo navegador (mesmo endpoint) entra com a conta "ana": a inscrição muda de dono (comportamento existente)
  assert((await A('/push/subscribe', { endpoint: ENDPOINT, keys }, ana.token)).ok, 'o mesmo aparelho se inscreve com outra conta');
  await A('/notifications/test-outbox', null, equipe.token, 'DELETE');
  await A('/support', { category: 'bug', subject: 'Outro chamado', message: 'Texto do segundo chamado' }, bia.token);
  await waitFor(async () => (await list(equipe.token, '&category=support')).length === 3, 'novo aviso para a equipe');
  await sleep(1500);
  const afterSwitch = (await A('/notifications/test-outbox', null, equipe.token)).items;
  assert(!afterSwitch.some((i) => i.channel === 'webpush'), 'o aparelho agora é da outra conta: o push administrativo da equipe NÃO chega nele');
  assert(!afterSwitch.some((i) => i.userId === ana.user.id), 'e a conta comum não recebe o push administrativo');
  assert(afterSwitch.some((i) => i.channel === 'socket' && i.userId === equipe.user.id), 'a equipe continua recebendo em tempo real e na central');
  step('troca de conta no mesmo aparelho: o push administrativo não vai para a conta nova e a conta comum não recebe nada');

  // ---------- Web Push existente: compatibilidade ----------
  assert((await A('/push/subscribe', { endpoint: ENDPOINT, keys }, equipe.token)).ok, 'a equipe reinscreve o aparelho (renovação de inscrição)');
  assert((await A('/push/test', {}, equipe.token)).sent === 1, 'notificação de teste existente (/push/test) continua funcionando');
  const legacy = (await (await fetch(`${on.base}/api/push/test-outbox`)).json()).items;
  assert(legacy.length === 1 && legacy[0].payload.kind === 'test', 'o fluxo antigo de push (sendPush) segue separado do motor');
  assert((await A('/push/unsubscribe', { endpoint: ENDPOINT }, equipe.token)).ok, 'cancelar inscrição existente funciona');
  step('Web Push existente: renovação, teste e cancelamento de inscrição continuam funcionando');

  // ---------- preferências e leitura ----------
  assert((await A('/notifications/preferences', { preferences: [{ category: 'support', mode: 'center' }] }, equipe.token, 'PUT')).ok, 'a equipe põe "suporte" em "só na central"');
  await A('/notifications/test-outbox', null, equipe.token, 'DELETE');
  const gotBefore = wEquipe.got.length;
  await A('/support', { category: 'bug', subject: 'Terceiro chamado', message: 'Texto do terceiro chamado' }, ana.token);
  await waitFor(async () => (await list(equipe.token, '&category=support')).length === 4, 'o chamado aparece na central mesmo em "só central"');
  await sleep(1500);
  assert(wEquipe.got.length === gotBefore && !(await A('/notifications/test-outbox', null, equipe.token)).items.some((i) => i.userId === equipe.user.id), '"só na central": nada em tempo real nem no push para essa pessoa');
  assert((await list(fundador.token, '&category=support')).length === 4, 'a outra pessoa da equipe continua recebendo (preferências individuais)');
  const unread = (await A('/notifications/unread-count', null, equipe.token)).unread;
  assert(unread > 0, 'há não lidas');
  assert((await A(`/notifications/${supEquipe.id}/read`, {}, equipe.token)).unread === unread - 1, 'marcar como lida reduz o contador');
  assert((await A('/notifications/read', { all: true }, equipe.token)).unread === 0, 'marcar tudo como lido');
  assert((await A('/notifications/unread-count', null, fundador.token)).unread > 0, 'e não mexe nas da outra conta');
  step('preferências individuais e leitura: "só na central" vale, o contador acompanha e cada conta é independente');

  // ---------- sincronização depois de reconexão ----------
  const first = await A('/notifications?limit=50', null, equipe.token);
  const newest = first.resumeCursor;
  const knownIds = new Set(first.items.map((i) => i.id));
  wEquipe.s.close();
  await A('/support', { category: 'bug', subject: 'Chamado offline', message: 'Chegou com a equipe desconectada' }, bia.token);
  await sleep(600);
  // contrato: segue as páginas (nextAfter) até hasMore=false e deduplica por id (a retomada tem 5 s de sobreposição)
  const missed = [];
  for (let cur = newest, g = 0; g < 20; g++) {
    const page = await A(`/notifications?after=${cur}&limit=50`, null, equipe.token);
    missed.push(...page.items.filter((i) => !knownIds.has(i.id)));
    if (!page.hasMore) break;
    cur = page.nextAfter;
  }
  assert(missed.length === 1 && missed[0].category === 'support', 'quem estava desconectado recupera pela API exatamente o que perdeu');
  step('reconexão: o histórico persistido recupera o que o Socket.IO não entregou');

  // ---------- motor DESLIGADO (padrão): nada muda ----------
  const o = off.api;
  const oEquipe = await reg(off, 'equipe');
  const oAna = await reg(off, 'ana');
  assert((await o('/notifications/status', null, oAna.token)).enabled === false, 'flag desligada: /status = false');
  for (const p of ['/notifications', '/notifications/unread-count', '/notifications/preferences', '/notifications/diagnostics', '/notifications/test-outbox'])
    assert((await o(p, null, oEquipe.token)).status === 404, `flag desligada: ${p} responde 404`);
  assert((await o('/support', { category: 'bug', subject: 'Teste sem motor', message: 'Funciona normalmente' }, oAna.token)).ticket?.id, 'flag desligada: suporte funciona normalmente');
  const og = await o('/guilds', { name: 'Galera' }, oAna.token);
  await o(`/invites/${og.guild.inviteCode}/join`, {}, oEquipe.token);
  assert((await o('/reports', { type: 'user', id: oEquipe.user.id, reason: 'spam', details: 'x' }, oAna.token)).ok, 'flag desligada: denúncias funcionam normalmente');
  assert((await reg(off, 'bia')).token, 'flag desligada: cadastro funciona normalmente');
  assert((await o('/admin/support', null, oEquipe.token)).tickets?.length === 1, 'flag desligada: fila de suporte da equipe intacta');
  assert((await o('/push/key', null, oEquipe.token)).key, 'flag desligada: Web Push existente intacto');
  assert((await o('/push/subscribe', { endpoint: ENDPOINT, keys }, oEquipe.token)).ok && (await o('/push/test', {}, oEquipe.token)).sent === 1, 'flag desligada: inscrição e teste de push existentes intactos');
  step('flag desligada (padrão): rotas respondem 404 e cadastro, suporte, denúncias e push existentes funcionam como sempre');

  console.log('\nTUDO CERTO (Notification Engine, servidor real)');
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  sockets.forEach((s) => s.close());
  on.server.kill();
  off.server.kill();
}
