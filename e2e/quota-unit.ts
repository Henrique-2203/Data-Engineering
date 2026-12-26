// Cota da Cloudflare (dinheiro): o que está no banco nunca fica abaixo do que já passou, mesmo se o processo morrer; e isso custa poucas
// gravações. Uso: node --import tsx e2e/quota-unit.ts
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { tempDir } from './_tmp.mjs';

Object.assign(process.env, { DATA_DIR: `${tempDir('resenha-quota-')}/db`, CLOUDFLARE_TURN_KEY_ID: 'x', CLOUDFLARE_TURN_API_TOKEN: 'x', CLOUDFLARE_TURN_LIMIT_MB: '500000' });
delete process.env.DATABASE_URL;
const { createDb } = await import('../server/src/db.ts');
const { maintenance } = await import('../server/src/maintenance.ts');
const { ingestHealth, unsavedCloudflareMb } = await import('../server/src/telemetry.ts');
const { cloudflareMonthMb, holdMb, holdQuota, releaseQuota, startQuotaGuard } = await import('../server/src/cloudflareQuota.ts');
const step = (m: string) => console.log(`✓ ${m}`);

const db = await createDb();
// meio do mês, para o relógio simulado não virar o mês sem querer
const base = new Date();
base.setUTCDate(15);
mock.timers.enable({ apis: ['Date'], now: base });
startQuotaGuard();
let fail = false;
let writes = 0;
const inner = db.background;
Object.assign(db, {
  background: {
    ...inner,
    query: async (sql: string, p?: unknown[]) => {
      if (fail) throw Object.assign(new Error('cota'), { code: '53000' });
      if (/insert into call_health/.test(sql)) writes++;
      return inner.query(sql, p);
    },
  },
});
db.meter.lastUseAt = 0; // banco dormindo: nada pode depender de carona
let person = 0;
const pass = (mb: number, metric = 'turn_mb') => ingestHealth(`u${person++}`, { metrics: { [metric]: { sum: mb, count: 0 } } });
/** o que sobraria se o processo morresse agora */
const inDb = async () => Number((await inner.query<{ mb: number }>(`select coalesce(sum(sum), 0)::float as mb from call_health where metric in ('turn_mb', 'sfu_mb', 'quota_hold_mb')`))[0].mb);
const tick = async (ms = 15_000) => (mock.timers.setTime(Date.now() + ms), maintenance.tick(db));

assert.equal(holdMb(), 2000);
await tick();
assert.equal(writes, 0, 'sem uso da Cloudflare, nenhuma gravação');
let used = 0;
pass(5);
used += 5;
await tick();
assert.ok((await inDb()) >= used, 'primeiro uso: em até 15 s o banco já conta mais do que foi usado, sem carona');
assert.equal(writes, 1);
step('sem uso não grava nada; no primeiro uso, a reserva fica no banco em até 15 s, mesmo com ele dormindo');

// 8 h de call só de voz pelo TURN (~1 MB por minuto)
writes = 0;
for (let m = 0; m < 480; m++) {
  pass(1);
  used++;
  await tick(60_000);
  if (m % 60 === 0) assert.ok((await inDb()) >= used);
}
assert.equal(writes, 0, 'voz pelo TURN por 8 h cabe na reserva: a cota não acorda o banco nenhuma vez');
step('8 h de voz pelo TURN: nenhuma gravação a mais, e uma queda em qualquer minuto não esconde uso');

// transmissão pesada até gastar o limite inteiro (540 MB por minuto = 72 Mbps)
writes = 0;
let worst = Infinity;
while (used < 500_000) {
  pass(540, 'sfu_mb');
  used += 540;
  await tick(60_000);
  worst = Math.min(worst, (await inDb()) - used);
}
assert.ok(worst >= 0, `em algum momento o banco contou menos do que passou (${worst})`);
assert.ok(writes <= 500, `gravações para gastar o mês inteiro: ${writes}`);
assert.ok((await cloudflareMonthMb(db)) >= 500_000, 'o limite de segurança enxerga tudo');
step(`transmissão pesada até o limite do mês: o banco nunca contou a menos; ${writes} gravações no total (eram ~${Math.ceil(500_000 / 540)}, uma por minuto)`);

// banco fora: guarda na memória e tenta de novo em até 1 min, sem dobrar
const before = await inDb();
fail = true;
const t0 = unsavedCloudflareMb();
pass(1500, 'sfu_mb');
for (let i = 0; i < 10; i++) await tick();
assert.equal(unsavedCloudflareMb(), t0 + 1500, 'a gravação que falhou não perdeu nada');
assert.ok(before >= used, 'durante a falha a reserva anterior continua valendo');
used += 1500;
fail = false;
for (let i = 0; i < 5; i++) await tick();
assert.equal(unsavedCloudflareMb(), 0);
assert.equal(await inDb(), before + 1500, 'gravou uma vez só');
step('gravação que falha: nada se perde nem dobra, e tenta de novo em até 1 min depois que o banco volta');

// desligamento normal devolve a reserva; o número final é exato
pass(7);
used += 7;
await assert.doesNotReject(releaseQuota(db));
assert.ok((await inDb()) >= used, 'com uso ainda não gravado, a reserva não é devolvida');
await cloudflareMonthMb(db);
await releaseQuota(db);
await releaseQuota(db);
assert.equal(await inDb(), used, 'conta exata depois de desligar direito');
step('desligamento normal: a reserva é devolvida e a conta fica exata; com uso pendente, ela fica');

// vira o mês: reserva nova (o servidor de mídia pede a reserva antes de abrir a sessão)
await Promise.all([holdQuota(db), holdQuota(db), holdQuota(db)]);
assert.equal(await inDb(), used + 2000, 'pedidos ao mesmo tempo: uma reserva só');
mock.timers.setTime(Date.now() + 31 * 24 * 3600_000);
await holdQuota(db);
const months = await inner.query<{ m: string }>(`select to_char(day, 'YYYY-MM') as m from call_health where metric = 'quota_hold_mb' and sum > 0 group by 1`);
assert.equal(months.length, 2, 'o mês novo tem a própria reserva');
assert.throws(() => ingestHealth('mal', { metrics: { quota_hold_mb: { sum: 1, count: 1 } } }), 'ninguém de fora mexe na reserva');
step('pedidos simultâneos fazem uma reserva só; o mês novo ganha a sua; aparelhos não conseguem mexer nela');

console.log('\nCOTA DA CLOUDFLARE: TUDO CERTO');
process.exit(0);
