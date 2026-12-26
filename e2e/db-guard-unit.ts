// Economia do banco e falhas do banco, sem servidor: medidor/disjuntor, manutenção em janela única, avisos com hora marcada e
// telemetria em lote (nada se perde quando a gravação falha).
// Uso: node --import tsx e2e/db-guard-unit.ts
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { tempDir } from './_tmp.mjs';

process.env.DATA_DIR = `${tempDir('resenha-guard-')}/db`;
const { DbMeter, DbUnavailableError, guardDb, unavailableCode, withBootRetry } = await import('../server/src/dbGuard.ts');
const { Maintenance, dueClock } = await import('../server/src/maintenance.ts');
const { countStat, flushTelemetry, ingestHealth, today } = await import('../server/src/telemetry.ts');
const { createDb } = await import('../server/src/db.ts');
const step = (m: string) => console.log(`✓ ${m}`);
const err = (code: string, message = 'x') => Object.assign(new Error(message), { code });

// ---------- o que é "banco fora" e o que não é ----------
for (const c of ['53000', '57P01', 'ECONNREFUSED', '08006']) assert.ok(unavailableCode(err(c)), c);
for (const c of ['23505', '42601', '53100', '22P02']) assert.equal(unavailableCode(err(c)), null, c);
assert.ok(unavailableCode(new Error('Connection terminated unexpectedly')));
step('reconhece cota esgotada (53000) e conexão perdida; erro de SQL e disco cheio não contam como banco fora');

// ---------- disjuntor ----------
{
  let now = 1000;
  let calls = 0;
  let mode: 'ok' | 'quota' | 'sql' = 'quota';
  const meter = new DbMeter(() => now);
  const inner = {
    query: async () => {
      calls++;
      if (mode === 'quota') throw err('53000');
      if (mode === 'sql') throw err('23505');
      return [];
    },
    exec: async () => {},
    close: async () => {},
    snapshot: async () => [],
  };
  const db = guardDb(inner as never, meter);
  assert.equal(meter.up, null, 'antes de qualquer consulta não afirma nada');
  for (let i = 0; i < 3; i++) await assert.rejects(db.query('select 1'), { code: '53000' });
  assert.equal(calls, 3);
  assert.equal(meter.up, false);
  for (let i = 0; i < 50; i++) await assert.rejects(db.query('select 1'), DbUnavailableError);
  assert.equal(calls, 3, 'enquanto espera, nenhuma tentativa chega ao banco');
  now += 1000;
  await Promise.allSettled(Array.from({ length: 20 }, () => db.query('select 1')));
  assert.equal(calls, 4, 'passada a espera, só UMA consulta de teste');
  // a espera dobra, mas não passa de 30 s
  for (let i = 0; i < 12; i++) {
    now += 30_000;
    await db.query('select 1').catch(() => {});
  }
  assert.equal(calls, 16, 'a espera nunca passa de 30 s');
  mode = 'ok';
  now += 30_000;
  await db.query('select 1');
  assert.equal(meter.up, true);
  await Promise.all(Array.from({ length: 10 }, () => db.query('select 1')));
  assert.equal(calls, 27, 'voltou: tudo passa de novo');
  // muitas consultas no ar quando o banco cai: é UMA queda, a primeira espera continua sendo de 1 s
  mode = 'quota';
  await Promise.allSettled(Array.from({ length: 40 }, () => db.query('select 1')));
  now += 1000;
  mode = 'ok';
  await db.query('select 1');
  mode = 'sql';
  for (let i = 0; i < 10; i++) await assert.rejects(db.query('select 1'), { code: '23505' });
  assert.equal(meter.up, true, 'erro de SQL não abre o disjuntor');
  const before = meter.lastUseAt;
  now += 5000;
  await db.background.query('select 1').catch(() => {});
  assert.equal(meter.lastUseAt, before, 'a manutenção não conta como uso');
  step('disjuntor: para de insistir após 3 falhas, 1 teste por vez, espera de até 30 s, volta sozinho; erro sempre chega a quem pediu');
}

// ---------- subida com o banco fora ----------
{
  let n = 0;
  const waits: number[] = [];
  await withBootRetry(async () => { if (++n < 4) throw err('53000'); }, undefined, async (ms) => void waits.push(ms));
  assert.deepEqual(waits, [1000, 2000, 4000]);
  await assert.rejects(withBootRetry(async () => { throw err('53000'); }, [1, 1], async () => {}), { code: '53000' });
  let once = 0;
  await assert.rejects(withBootRetry(async () => { once++; throw err('42601'); }, undefined, async () => {}));
  assert.equal(once, 1, 'erro que não é de indisponibilidade não é repetido');
  step('subida: tenta de novo com espera crescente e limite; no fim mostra o erro verdadeiro');
}

const flushMicro = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

// ---------- manutenção ----------
{
  mock.timers.enable({ apis: ['Date', 'setInterval'], now: 1_000_000 });
  const meter = new DbMeter();
  const db = guardDb({ query: async () => [], exec: async () => {}, close: async () => {}, snapshot: async () => [] } as never, meter);
  const m = new Maintenance();
  const ran: Record<string, number[]> = { a: [], b: [], c: [], d: [] };
  let work = false;
  let broken = false;
  const t0 = Date.now();
  const mark = (k: string) => async () => { if (k === 'd' && broken) throw err('53000'); ran[k].push((Date.now() - t0) / 60_000); };
  m.add({ name: 'a', everyMs: 30 * 60_000, maxMs: 6 * 3600_000, run: mark('a') });
  m.add({ name: 'b', everyMs: 5 * 3600_000, maxMs: 6 * 3600_000, run: mark('b') });
  m.add({ name: 'c', everyMs: 60_000, maxMs: 30 * 60_000, pending: () => work, run: mark('c') });
  m.add({ name: 'd', everyMs: 3600_000, maxMs: 6 * 3600_000, run: mark('d') });
  const run = async (min: number) => { for (let i = 0; i < min * 4; i++) { mock.timers.tick(15_000); await m.tick(db); await flushMicro(); } };
  await run(24 * 60);
  assert.equal(ran.a.length, 4);
  assert.deepEqual(ran.a, ran.b, 'todas na mesma janela');
  assert.equal(ran.c.length, 0, 'sem trabalho pendente, nem consulta');
  assert.ok(ran.a.every((t, i) => !i || t - ran.a[i - 1] <= 6 * 60 + 0.5), 'nenhum prazo estourado');
  // alguém usa o banco: as que já gostariam de rodar pegam carona
  await run(40);
  const n = ran.a.length;
  await db.query('select 1');
  await run(1);
  assert.equal(ran.a.length, n + 1, 'carona');
  // trabalho pendente: respeita o prazo de 30 min mesmo com o banco dormindo
  work = true;
  const at = (Date.now() - t0) / 60_000;
  await run(31);
  assert.ok(ran.c.length >= 1 && ran.c[0] - at <= 30.5);
  // falha: continua devendo, com espera crescente
  broken = true;
  const failedFrom = ran.d.length;
  await run(6 * 60 + 5);
  broken = false;
  await run(61);
  assert.ok(ran.d.length > failedFrom, 'voltou a rodar depois da falha, sem esperar mais 6 h');
  mock.timers.reset();
  step('manutenção: uma janela só (4 por dia), carona, prazos respeitados, nada pendente = nenhuma consulta, falha repetida com espera');
}

// ---------- avisos com hora marcada ----------
{
  mock.timers.enable({ apis: ['Date', 'setInterval'], now: 1_000_000 });
  let reads = 0;
  let due: number | null = null;
  let fired = 0;
  let slow: (() => void) | null = null;
  let hold = false;
  let down = false;
  const c = dueClock({
    name: 'teste',
    tickMs: 30_000,
    next: async () => {
      reads++;
      if (down) throw err('53000');
      const v = due;
      if (hold) await new Promise<void>((r) => (slow = r));
      return v === null ? null : new Date(v).toISOString();
    },
    fire: async () => { fired++; due = null; },
  });
  const run = async (sec: number) => { for (let i = 0; i < sec / 30; i++) { mock.timers.tick(30_000); await flushMicro(); } };
  await run(8 * 3600);
  assert.equal(reads, 1, '8 h sem evento: uma leitura só');
  // o evento é criado ENQUANTO a leitura anterior está em andamento (antes, esse aviso se perdia por até 6 h)
  hold = true;
  c.changed();
  await run(30);
  due = Date.now() + 10 * 60_000;
  c.changed();
  hold = false;
  slow!();
  await run(60);
  await run(11 * 60);
  assert.equal(fired, 1, 'o aviso criado durante a leitura não se perde');
  down = true;
  c.changed();
  const r0 = reads;
  await run(3600);
  assert.ok(reads - r0 <= 18, `banco fora por 1 h: ${reads - r0} tentativas (antes: 120)`);
  down = false;
  due = Date.now() + 60_000;
  await run(7 * 60);
  assert.equal(fired, 2, 'voltou: avisa');
  c.stop();
  mock.timers.reset();
  step('lembretes/eventos: uma leitura em 8 h, nenhum aviso perdido, poucas tentativas com o banco fora');
}

// ---------- telemetria em lote ----------
{
  const db = await createDb();
  let fail = false;
  let writes = 0;
  const flaky = { ...db, query: async (sql: string, p?: unknown[]) => { writes++; if (fail) throw err('53000'); return db.query(sql, p); } } as typeof db;
  const send = (id: string) => ingestHealth(id, { metrics: { voice_samples: { sum: 1, count: 1 }, voice_rtt: { sum: 30, count: 1 }, turn_mb: { sum: 2.5, count: 0 } }, errors: [{ message: 'Falha de ana@exemplo.com', version: 'v1' }] });
  for (let i = 0; i < 10; i++) (send('u1'), send('u2'));
  for (let i = 0; i < 5; i++) countStat('messages');
  assert.equal(writes, 0, 'receber não toca no banco');
  fail = true;
  await assert.rejects(flushTelemetry(flaky));
  send('u1');
  fail = false;
  writes = 0;
  await flushTelemetry(flaky);
  assert.equal(writes, 3, 'tudo em 3 gravações (eram 85)');
  const [h] = await db.query<{ sum: number; count: number }>(`select sum, count from call_health where metric = 'voice_rtt'`);
  assert.deepEqual([Number(h.sum), Number(h.count)], [630, 21], 'a gravação que falhou não perdeu nem dobrou nada');
  const [t] = await db.query<{ sum: number }>(`select sum from call_health where metric = 'turn_mb'`);
  assert.equal(Number(t.sum), 52.5);
  const [e] = await db.query<{ message: string; count: number; version: string }>('select message, count, version from client_errors');
  assert.deepEqual([e.message, e.count, e.version], ['Falha de [email]', 21, 'v1']);
  const [s] = await db.query<{ count: number; day: string }>(`select count, to_char(day, 'YYYY-MM-DD') as day from daily_stats where metric = 'messages'`);
  assert.deepEqual([s.count, s.day], [5, today()]);
  countStat('messages');
  await flushTelemetry(flaky);
  assert.equal((await db.query<{ count: number }>(`select count from daily_stats where metric = 'messages'`))[0].count, 6, 'soma no que já existia');
  writes = 0;
  await flushTelemetry(flaky);
  assert.equal(writes, 0, 'nada novo: nenhuma consulta');
  assert.throws(() => ingestHealth('u3', { metrics: { quem_sou_eu: { sum: 1, count: 1 } } }));
  assert.throws(() => { for (let i = 0; i < 25; i++) send('u4'); }, /tentativas/i);
  await flushTelemetry(db);
  await db.close();
  step('telemetria: mesmos totais, dia e limpeza de dados pessoais; falha não perde nem duplica; limite por conta mantido');
}
console.log('\nTUDO CERTO (economia e falhas do banco)');
process.exit(0);
