// Avatar & Presence 2.0 (servidor): status manual, várias sessões, reconexão, invisibilidade, ausência automática e avisos.
// Uso: node e2e/presence-v2.mjs   (sobe o próprio servidor com banco temporário; nunca toca produção)
import { spawn } from 'node:child_process';
import { io } from 'socket.io-client';
import { tempDir } from './_tmp.mjs';

const PORT = 3341;
const BASE = `http://localhost:${PORT}`;
const PASS = 'Cor-Forte-Xis-42';
const step = (m) => console.log(`✓ ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fails = [];
const check = (c, m) => {
  if (!c) fails.push(m);
};
const server = spawn(process.execPath, ['--import', 'tsx', 'server/src/index.ts'], {
  env: { ...process.env, PORT: String(PORT), DATA_DIR: tempDir('resenha-presence-'), PLATFORM_ADMINS: 'equipe', PRESENCE_AUTO_AWAY_MS: '1500', PUSH_TEST_OUTBOX: '1', PRESENCE_TEST_DELAY_MS: '250' },
  stdio: ['ignore', 'ignore', 'pipe'],
});
server.stderr.on('data', (d) => /\[ice\]|BACKUP_KEY|\[segurança\]/.test(d) || process.stderr.write(`[server] ${d}`));
let n = 1;
const call = async (method, p, token, body) => {
  const res = await fetch(`${BASE}/api${p}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.91.${(n >> 8) % 250}.${n++ % 250}`, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body !== undefined ? JSON.stringify(body) : method === 'GET' || method === 'DELETE' ? undefined : '{}',
  });
  return { http: res.status, ...(await res.json().catch(() => ({}))) };
};
const sockets = [];
const connect = (token, visible = true) =>
  new Promise((resolve) => {
    const s = io(BASE, { auth: { token, visible }, transports: ['websocket'], extraHeaders: { origin: BASE }, forceNew: true });
    s.events = [];
    s.onAny((ev, payload) => s.events.push({ ev, payload }));
    s.on('ready', (r) => ((s.ready = r), resolve(s)));
    sockets.push(s);
  });
const close = async (s) => {
  s.disconnect();
  await sleep(250);
};
const of = (s, ev, userId) => s.events.filter((e) => e.ev === ev && (userId === undefined || e.payload.userId === userId));
const waitFor = async (pred, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (pred()) return true;
    await sleep(40);
  }
  return pred();
};
const join = (s, channelId) => new Promise((res) => s.emit('voice:join', { channelId }, res));

try {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) break;
    } catch {}
    await sleep(500);
  }
  const reg = (u) => call('POST', '/auth/register', null, { username: u, password: PASS, displayName: u, acceptTerms: true });
  const ana = await reg('ana'), bia = await reg('bia'), caio = await reg('caio'), dani = await reg('dani');
  const { guild } = await call('POST', '/guilds', ana.token, { name: 'Galera' });
  await call('POST', `/invites/${guild.inviteCode}/join`, bia.token);
  const voz = guild.channels.find((c) => c.type === 'voice').id;
  // dani é só amiga da bia (sem servidor em comum); caio não tem relação nenhuma com a bia
  await call('POST', '/friends', bia.token, { username: 'dani' });
  await call('POST', `/friends/${bia.user.id}/accept`, dani.token);
  // ana e bia também são amigas, com uma conversa direta (para o teste de ligação)
  await call('POST', '/friends', ana.token, { username: 'bia' });
  await call('POST', `/friends/${ana.user.id}/accept`, bia.token);
  const dm = (await call('POST', '/dms', ana.token, { userId: bia.user.id })).dm;
  step('preparo: 4 contas, servidor, amizades e conversa direta');

  // ---------- 1. validação no servidor ----------
  check((await call('PUT', '/me/presence', null, { status: 'busy' })).http === 401, 'sem login deveria ser 401');
  check((await call('GET', '/me/presence', null)).http === 401, 'GET sem login deveria ser 401');
  for (const bad of ['invisible', 'ONLINE', '', 'offline', 123, null, { a: 1 }]) {
    const r = await call('PUT', '/me/presence', bia.token, { status: bad });
    check(r.http === 400, `status inválido ${JSON.stringify(bad)} deveria ser 400 (veio ${r.http})`);
  }
  check((await call('PUT', '/me/presence', bia.token, {})).http === 400, 'sem status deveria ser 400');
  const def = await call('GET', '/me/presence', bia.token);
  check(def.http === 200 && def.status === 'online', 'o padrão de uma conta nova é Online');
  step('1) o servidor recusa status inválido (400) e exige login (401)');

  // ---------- 2. várias sessões, quatro status, sincronização em tempo real ----------
  const sAna = await connect(ana.token);
  const sDani = await connect(dani.token);
  const sCaio = await connect(caio.token);
  const b1 = await connect(bia.token);
  const b2 = await connect(bia.token);
  check(b1.ready.selfPresence?.status === 'online', 'bia começa Online');
  check(await waitFor(() => of(sAna, 'presence:update', bia.user.id).some((e) => e.payload.online === true && e.payload.status === 'online')), 'ana deveria ver a bia online');
  check(await waitFor(() => of(sDani, 'presence:update', bia.user.id).some((e) => e.payload.online === true)), 'dani (amiga, sem servidor em comum) deveria ver a bia online');
  check(!of(sCaio, 'presence:update', bia.user.id).length, 'caio (sem relação) NÃO deveria receber presença da bia');
  step('2a) presença chega a servidor em comum e a amigos, e não a quem não tem relação');

  for (const [status, label] of [['busy', 'Ocupado'], ['away', 'Ausente'], ['online', 'Online']]) {
    const before = [b1, b2].map((s) => of(s, 'presence:self').length);
    const r = await call('PUT', '/me/presence', bia.token, { status });
    check(r.http === 200 && r.status === status, `PUT ${status} deveria ser 200`);
    check(await waitFor(() => of(b1, 'presence:self').length > before[0] && of(b2, 'presence:self').length > before[1]), `${label}: as DUAS sessões da bia deveriam receber presence:self`);
    check(of(b1, 'presence:self').at(-1)?.payload.status === status && of(b2, 'presence:self').at(-1)?.payload.status === status, `${label}: sessões com o mesmo status`);
    check(await waitFor(() => of(sAna, 'presence:update', bia.user.id).at(-1)?.payload.status === status), `${label}: ana deveria ver ${status}`);
    check(await waitFor(() => of(sDani, 'presence:update', bia.user.id).at(-1)?.payload.status === status), `${label}: dani deveria ver ${status}`);
    check((await call('GET', '/me/presence', bia.token)).status === status, `GET devolve ${status}`);
  }
  check(!of(sCaio, 'presence:update', bia.user.id).length, 'caio continua sem ver nada da bia');
  step('2b) Online → Ocupado → Ausente → Online chegam às duas sessões da bia e a quem se relaciona com ela');

  // ---------- 3. persistência por conta e reconexão ----------
  await call('PUT', '/me/presence', bia.token, { status: 'busy' });
  await close(b1);
  await close(b2);
  check(await waitFor(() => of(sAna, 'presence:update', bia.user.id).at(-1)?.payload.online === false), 'ana deveria ver a bia sair quando a última sessão fecha');
  const b3 = await connect(bia.token);
  check(b3.ready.selfPresence?.status === 'busy', 'depois de reconectar a bia continua Ocupada (persistido por conta)');
  check(await waitFor(() => of(sAna, 'presence:update', bia.user.id).at(-1)?.payload.status === 'busy'), 'ana vê a bia voltar como Ocupada');
  const sAna2 = await connect(ana.token);
  check(sAna2.ready.online.includes(bia.user.id) && sAna2.ready.presence?.[bia.user.id] === 'busy', 'o ready da ana traz a bia como busy');
  check(!('unavailable' in Object.fromEntries(Object.values(sAna2.ready.presence ?? {}).map((v) => [v, 1]))), 'o ready nunca carrega "unavailable"');
  step('3) o status fica gravado por conta e volta igual depois de reconectar');

  // ---------- 4. Indisponível = invisível para terceiros ----------
  await call('PUT', '/me/presence', bia.token, { status: 'online' });
  await sleep(150);
  const marker = sAna.events.length;
  await call('PUT', '/me/presence', bia.token, { status: 'unavailable' });
  check(await waitFor(() => of(b3, 'presence:self').at(-1)?.payload.status === 'unavailable'), 'a própria bia vê seu status Indisponível');
  check(await waitFor(() => sAna.events.slice(marker).some((e) => e.ev === 'presence:update' && e.payload.userId === bia.user.id && e.payload.online === false)), 'ana passa a ver a bia como desconectada');
  check(await waitFor(() => of(sDani, 'presence:update', bia.user.id).at(-1)?.payload.online === false), 'dani também');
  const payloads = JSON.stringify([...sAna.events, ...sDani.events, ...sCaio.events].filter((e) => e.ev.startsWith('presence')).map((e) => e.payload));
  check(!payloads.includes('unavailable'), 'nenhum evento de presença para terceiros carrega a palavra "unavailable" (não vaza a diferença entre invisível e desconectado)');
  const sAna3 = await connect(ana.token);
  check(!sAna3.ready.online.includes(bia.user.id), 'ready da ana (nova sessão) não lista a bia invisível');
  check(!(bia.user.id in (sAna3.ready.presence ?? {})), 'ready.presence não lista a bia invisível');
  step('4a) invisível: terceiros veem desconectada; nada nos eventos revela "Indisponível"');

  // jogo: não divulga enquanto invisível
  const m2 = sAna.events.length;
  b3.emit('activity:set', { name: 'Jogo Fictício', kind: 'game' });
  await sleep(400);
  check(!sAna.events.slice(m2).some((e) => e.ev === 'activity:update' && e.payload.userId === bia.user.id), 'jogo não é divulgado com a bia Indisponível');
  const sAna4 = await connect(ana.token);
  check(!(bia.user.id in (sAna4.ready.activities ?? {})), 'ready.activities não traz o jogo da bia invisível');
  // voz: membros da sala continuam vendo (visibilidade legítima), quem não é do servidor não
  const m3 = sAna.events.length;
  const mc = sCaio.events.length;
  const joined = await join(b3, voz);
  check(joined?.ok !== false, 'bia entra na sala de voz');
  check(await waitFor(() => sAna.events.slice(m3).some((e) => e.ev === 'voice:state' && e.payload.userId === bia.user.id)), 'quem tem acesso à sala continua vendo a bia na voz (visibilidade legítima da sala)');
  check(!sCaio.events.slice(mc).some((e) => (e.ev === 'voice:state' || e.ev.startsWith('presence')) && e.payload?.userId === bia.user.id), 'caio (fora do servidor) não vê nada da bia');
  b3.emit('voice:leave');
  await sleep(200);
  step('4b) invisível: jogo não aparece; a sala de voz continua visível só para quem tem acesso');

  // ligação para quem está invisível parece "fora do ar" para quem liga
  const rEvents = b3.events.length;
  await join(sAna, dm.id);
  check(await waitFor(() => of(sAna, 'call:ringing-offline').length > 0), 'quem liga para alguém invisível recebe o mesmo aviso de quem está fora');
  check(await waitFor(() => b3.events.slice(rEvents).some((e) => e.ev === 'call:ring')), 'a bia invisível ainda recebe o toque');
  sAna.emit('voice:leave');
  await sleep(300);
  step('4c) ligação para invisível não revela se a pessoa está online');

  // voltar a ficar visível mostra o jogo e a presença de uma vez
  const m4 = sAna.events.length;
  await call('PUT', '/me/presence', bia.token, { status: 'online' });
  check(await waitFor(() => sAna.events.slice(m4).some((e) => e.ev === 'presence:update' && e.payload.userId === bia.user.id && e.payload.online === true && e.payload.status === 'online')), 'ana vê a bia voltar');
  check(await waitFor(() => sAna.events.slice(m4).some((e) => e.ev === 'activity:update' && e.payload.userId === bia.user.id && e.payload.activity?.name === 'Jogo Fictício')), 'e o jogo aparece quando ela volta a ficar visível');
  step('4d) ao sair de Indisponível a presença e o jogo reaparecem');

  // sair estando invisível não "anuncia" nada
  await call('PUT', '/me/presence', bia.token, { status: 'unavailable' });
  await sleep(300);
  const m5 = sAna.events.length;
  await close(b3);
  await sleep(300);
  check(!sAna.events.slice(m5).some((e) => e.ev === 'presence:update' && e.payload.userId === bia.user.id), 'a saída de quem está invisível não gera evento (já parecia desconectada)');
  const b4 = await connect(bia.token);
  check(b4.ready.selfPresence?.status === 'unavailable', 'a bia volta invisível (status guardado)');
  await sleep(300);
  check(!of(sAna, 'presence:update', bia.user.id).slice(-1).some((e) => e.payload.online === true), 'a chegada de quem está invisível não é anunciada');
  step('4e) quem está invisível entra e sai sem aparecer');

  // ---------- 5. ausência automática e status manual ----------
  await call('PUT', '/me/presence', bia.token, { status: 'online' });
  await close(b4);
  const b5 = await connect(bia.token, false); // aba escondida
  const m6 = sAna.events.length;
  check(await waitFor(() => sAna.events.slice(m6).some((e) => e.ev === 'presence:update' && e.payload.userId === bia.user.id && e.payload.status === 'away'), 4500), 'sem aba visível por um tempo, "Online" vira "Ausente" sozinho');
  check(of(b5, 'presence:self').at(-1)?.payload.auto === true, 'a própria bia sabe que é ausência automática');
  b5.emit('client:active', true);
  check(await waitFor(() => of(sAna, 'presence:update', bia.user.id).at(-1)?.payload.status === 'online'), 'ao voltar a ver o app, volta a Online');
  b5.emit('client:active', false);
  await call('PUT', '/me/presence', bia.token, { status: 'busy' });
  const m7 = sAna.events.length;
  await sleep(2600);
  check(!sAna.events.slice(m7).some((e) => e.ev === 'presence:update' && e.payload.userId === bia.user.id && e.payload.status === 'away'), 'status manual (Ocupado) prevalece sobre a ausência automática');
  check(of(sAna, 'presence:update', bia.user.id).at(-1)?.payload.status === 'busy', 'ana continua vendo Ocupado');
  await call('PUT', '/me/presence', bia.token, { status: 'unavailable' });
  await sleep(2600);
  check(of(sAna, 'presence:update', bia.user.id).at(-1)?.payload.online === false, 'Indisponível manual continua invisível mesmo com a ausência automática');
  step('5) ausência automática só vale para Online; o manual sempre prevalece');

  // ---------- 6. Ocupado e os avisos no celular ----------
  await call('PUT', '/me/presence', bia.token, { status: 'busy' });
  await close(b5);
  const sub = await call('POST', '/push/subscribe', bia.token, {
    endpoint: 'https://fcm.googleapis.com/fcm/send/presenca-teste-fictício'.normalize('NFD').replace(/[^\x00-\x7f]/g, ''),
    keys: { p256dh: 'BPaGFRn0uR4aSr0YpQy5sUsgB0PtD6kP9b3e2nD3q4A8s4V0k7jT1tZ7mQhY2Wn1xqPz0R6c3Ls9uTz8wXyAbCd', auth: 'abcdefghijklmnop' },
  });
  check(sub.http === 200, `inscrição de aviso da bia (veio ${sub.http})`);
  await call('POST', `/channels/${dm.id}/messages`, ana.token, { content: 'oi bia, mensagem direta essencial' });
  await sleep(500);
  const outbox = await call('GET', '/push/test-outbox', ana.token);
  check((outbox.items ?? []).some((i) => i.userId === bia.user.id && i.payload.channelId === dm.id), 'Ocupado continua recebendo aviso de MENSAGEM direta (essencial)');
  step('6) Ocupado mantém o aviso de mensagem (o filtro dos não essenciais está em e2e/presence-unit.ts)');

  // ---------- 7. corridas: duas primeiras sessões ao mesmo tempo e trocas rápidas ----------
  const edu = await reg('edu');
  await call('POST', `/invites/${guild.inviteCode}/join`, edu.token);
  const mC = sAna.events.length;
  const [e1, e2] = await Promise.all([connect(edu.token), connect(edu.token)]);
  await sleep(600);
  await close(e1);
  await sleep(600);
  check(!sAna.events.slice(mC).some((e) => e.ev === 'presence:update' && e.payload.userId === edu.user.id && e.payload.online === false), 'duas sessões simultâneas: fechar uma NÃO derruba a presença da outra');
  const sAnaNew = await connect(ana.token);
  check(sAnaNew.ready.online.includes(edu.user.id), 'depois de fechar uma das duas sessões, a conta continua online para os outros');
  await close(sAnaNew);
  await close(e2);
  await sleep(600);
  check(of(sAna, 'presence:update', edu.user.id).at(-1)?.payload.online === false, 'fechando a última sessão, a conta sai');
  step('7a) duas conexões simultâneas da mesma conta, uma encerrando: presença correta');

  // trocas rápidas com Indisponível: nenhum aviso velho publicado depois
  await call('PUT', '/me/presence', edu.token, { status: 'online' });
  const e3 = await connect(edu.token);
  await sleep(400);
  const mD = sAna.events.length;
  const puts = [];
  for (let i = 0; i < 8; i++) {
    e3.emit('activity:set', { name: `Jogo ${i}`, kind: 'game' });
    puts.push(call('PUT', '/me/presence', edu.token, { status: i % 2 ? 'online' : 'unavailable' }));
    e3.emit('activity:set', { name: null });
  }
  await Promise.all(puts);
  e3.emit('activity:set', { name: 'Jogo final', kind: 'game' });
  await call('PUT', '/me/presence', edu.token, { status: 'unavailable' });
  e3.emit('activity:set', { name: 'Jogo secreto', kind: 'game' });
  await sleep(1500);
  const lastP = of(sAna, 'presence:update', edu.user.id).at(-1);
  const lastA = of(sAna, 'activity:update', edu.user.id).at(-1);
  check(lastP?.payload.online === false, `no fim, quem vê a edu a vê desconectada (veio ${JSON.stringify(lastP?.payload)})`);
  check(!lastA || lastA.payload.activity === null, `no fim, nenhum jogo da edu aparece para os outros (veio ${JSON.stringify(lastA?.payload)})`);
  check(!sAna.events.slice(mD).some((e) => e.ev === 'activity:update' && e.payload.userId === edu.user.id && e.payload.activity?.name === 'Jogo secreto'), 'jogo iniciado já invisível nunca é divulgado');
  await close(e3);
  step('7b) transições rápidas em invisível: nada obsoleto fica publicado');

  // ---------- 8. confirmação POSITIVA da audiência da tela (o indicador falha fechado sem ela) ----------
  const accessOf = (s, sid) => of(s, 'screen:access').filter((e) => e.payload.socketId === sid);
  const sA = await connect(ana.token), sB = await connect(bia.token);
  await join(sA, voz);
  await join(sB, voz);
  const mS = sB.events.length;
  sA.emit('voice:update', { screen: true });
  check(await waitFor(() => sB.events.slice(mS).some((e) => e.ev === 'screen:access' && e.payload.socketId === sA.id && e.payload.allowed === true)), 'transmissão aberta: quem já está na call recebe confirmação positiva');
  const sC = await connect(edu.token);
  await join(sC, voz);
  check(await waitFor(() => accessOf(sC, sA.id).at(-1)?.payload.allowed === true), 'quem entra depois numa transmissão em andamento recebe a confirmação positiva');
  await new Promise((res) => sA.emit('screen:audience', { mode: 'only', userIds: [bia.user.id] }, res));
  check(await waitFor(() => accessOf(sC, sA.id).at(-1)?.payload.allowed === false), 'mudou a audiência: quem ficou de fora recebe allowed=false');
  check(accessOf(sB, sA.id).at(-1)?.payload.allowed === true, 'quem continua na audiência segue confirmado');
  step('8) screen:access positivo ao iniciar, ao entrar depois e ao mudar a audiência');
} catch (err) {
  fails.push(`erro no teste: ${err?.stack ?? err}`);
} finally {
  for (const s of sockets) s.disconnect();
  server.kill();
}
if (fails.length) {
  console.error('\n✗ FALHOU:\n' + fails.map((f) => ` - ${f}`).join('\n'));
  process.exit(1);
}
console.log('\n✓ Presença 2.0 (servidor): tudo certo');
