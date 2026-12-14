// Avatar & Presence 2.0 (unidade): prioridade das atividades, indicador híbrido, camadas por tamanho e filtro de avisos em "Ocupado".
// Uso: node --import tsx e2e/presence-unit.ts
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  ACTIVITY_PRIORITY, PRESENCE_INFO, PRESENCE_STATUSES, activeActivities, avatarLayers, indicatorFor, isPresenceStatus, screenCountsForIndicator, topActivity,
} from '../shared/presence.ts';

process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), 'resenha-presence-unit-'));
process.env.PUSH_TEST_OUTBOX = '1';
const ok = (m: string) => console.log(`  ✓ ${m}`);

// ---------- cores e status aprovados ----------
assert.deepEqual([...PRESENCE_STATUSES], ['online', 'busy', 'away', 'unavailable']);
assert.equal(PRESENCE_INFO.online.color, '#3DDC97');
assert.equal(PRESENCE_INFO.busy.color, '#F05A63');
assert.equal(PRESENCE_INFO.away.color, '#F2BE42');
assert.equal(PRESENCE_INFO.unavailable.color, '#85909F');
for (const bad of ['offline', 'invisible', '', null, undefined, 1]) assert.equal(isPresenceStatus(bad), false);
ok('quatro status, cores aprovadas e validação do valor');

// ---------- prioridade: transmissão de tela > câmera/vídeo > voz > jogo > presença ----------
assert.deepEqual([...ACTIVITY_PRIORITY], ['screen', 'camera', 'voice', 'game']);
assert.equal(topActivity({}), null);
assert.equal(topActivity({ game: true }), 'game');
assert.equal(topActivity({ game: true, voice: true }), 'voice');
assert.equal(topActivity({ game: true, voice: true, camera: true }), 'camera');
assert.equal(topActivity({ game: true, voice: true, camera: true, screen: true }), 'screen');
assert.equal(topActivity({ voice: true, screen: true }), 'screen');
assert.equal(topActivity({ camera: true, game: true }), 'camera');
// começar e encerrar atividades simultâneas: o indicador acompanha, e a lista completa continua disponível para o perfil
const flags = { game: true, voice: true, camera: true, screen: true };
assert.deepEqual(activeActivities(flags), ['screen', 'camera', 'voice', 'game']);
assert.equal(topActivity({ ...flags, screen: false }), 'camera');
assert.equal(topActivity({ ...flags, screen: false, camera: false }), 'voice');
assert.equal(topActivity({ ...flags, screen: false, camera: false, voice: false }), 'game');
assert.equal(topActivity({ ...flags, screen: false, camera: false, voice: false, game: false }), null);
assert.deepEqual(activeActivities({ ...flags, screen: false }), ['camera', 'voice', 'game'], 'o perfil não perde as outras atividades');
ok('cinco prioridades (tela > câmera > voz > jogo > presença) e a lista completa para o perfil');

// ---------- indicador híbrido: cor = presença, símbolo = atividade ----------
const i1 = indicatorFor('busy', { screen: true });
assert.equal(i1.color, '#F05A63');
assert.equal(i1.symbol, 'screen');
assert.match(i1.label, /Ocupado/);
assert.match(i1.label, /transmitindo a tela/i);
const i2 = indicatorFor('online');
assert.equal(i2.color, '#3DDC97');
assert.equal(i2.symbol, 'dot');
assert.equal(indicatorFor('away').symbol, 'moon');
assert.equal(indicatorFor('busy').symbol, 'minus');
assert.equal(indicatorFor('unavailable').symbol, 'eye-off');
assert.equal(indicatorFor('offline').color, '#85909F');
assert.equal(indicatorFor('offline', { voice: true }).symbol, 'voice');
ok('indicador híbrido: cor da presença, símbolo da atividade (ou do status, sem atividade), legenda acessível');

// ---------- camadas por tamanho: no máximo dois indicadores; nos pequenos só o funcional ----------
for (const size of [16, 20, 24, 28, 32, 40, 48, 64, 96, 128]) {
  const l = avatarLayers(size);
  assert.ok(Number(l.indicator) + Number(l.badge) <= 2, `máximo de dois indicadores em ${size}px`);
  if (size < 40) assert.equal(l.badge, false, `sem insígnia em ${size}px (só o indicador funcional)`);
}
assert.equal(avatarLayers(16).indicator, false);
assert.equal(avatarLayers(24).indicator, true);
assert.equal(avatarLayers(48).badge, true);
ok('tamanhos pequenos mostram só o indicador funcional; grandes mostram indicador + insígnia');

// ---------- Ocupado e avisos não essenciais ----------
const { createDb } = await import('../server/src/db.ts');
const { sendPush } = await import('../server/src/push.ts');
const db = await createDb();
for (const [id, status] of [['u-on', 'online'], ['u-busy', 'busy'], ['u-away', 'away'], ['u-inv', 'unavailable']] as const) {
  await db.query(`insert into users (id, username, display_name, password_hash, avatar_color, presence_status) values ($1, $1, $1, 'x', '#fff', $2)`, [id, status]);
  await db.query('insert into push_subscriptions (id, user_id, endpoint, p256dh, auth) values ($1, $2, $3, $4, $5)', [`s-${id}`, id, `https://fcm.googleapis.com/${id}`, 'p', 'a']);
}
const all = ['u-on', 'u-busy', 'u-away', 'u-inv'];
const sent = await sendPush(db, all, { title: 'Evento', body: 'Começou um evento' });
assert.equal(sent, 3, 'aviso NÃO essencial: não chega a quem está Ocupado (os outros três recebem)');
const sentEssential = await sendPush(db, all, { title: 'Mensagem', body: 'oi', essential: true });
assert.equal(sentEssential, 4, 'aviso essencial (mensagem, segurança, chamada) chega a todos, inclusive Ocupado');
const sentTest = await sendPush(db, ['u-busy'], { title: 'Teste', body: 'Notificações ligadas', kind: 'test' });
assert.equal(sentTest, 1, 'o teste de notificação que a própria pessoa pede sempre chega');
ok('Ocupado: avisos não essenciais silenciados; mensagens, chamadas e segurança continuam');

assert.equal(screenCountsForIndicator({ isSelf: false, inSameCall: false, confirmedByServer: false }), false, 'tela de quem está em outra call não entra no indicador');
assert.equal(screenCountsForIndicator({ isSelf: false, inSameCall: true, confirmedByServer: false }), false, 'estado DESCONHECIDO (sem screen:access positivo) ou fora da audiência: não entra (falha fechado)');
assert.equal(screenCountsForIndicator({ isSelf: false, inSameCall: true, confirmedByServer: true }), true, 'na call e na audiência: entra');
assert.equal(screenCountsForIndicator({ isSelf: true, inSameCall: false, confirmedByServer: true }), true, 'a própria pessoa sempre se vê');
const fora = indicatorFor('online', { screen: screenCountsForIndicator({ isSelf: false, inSameCall: true, confirmedByServer: false }), voice: true });
assert.equal(fora.symbol, 'voice', 'fora da audiência o indicador mostra voz, não tela');
ok('indicador de tela respeita a audiência da transmissão');

console.log('\n✓ Presença 2.0 (unidade): tudo certo');
process.exit(0);
