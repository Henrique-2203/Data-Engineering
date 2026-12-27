import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Db } from './db.ts';
import { parse } from './http.ts';
import { limit } from './security.ts';
import { HOUR, maintenance } from './maintenance.ts';

/**
 * Números de uso e de qualidade das calls, juntados na memória e gravados em lote.
 *
 * Antes cada aparelho em call fazia, a cada minuto, um pedido com várias gravações (uma por número): bastavam duas pessoas
 * numa call para o banco nunca dormir. Aqui nada muda no que é guardado: continuam sendo só SOMAS POR DIA, sem quem mandou,
 * de qual call nem IP. O dia é o do momento em que o número chegou (horário de Brasília), não o da gravação.
 *
 * Quando grava: de carona, assim que alguém usa o banco; senão em até 1 h (qualidade das calls e erros) ou 6 h (visitas e
 * contadores); antes de qualquer tela ou limite que leia esses números; e ao desligar o servidor. Se o processo morrer sem
 * aviso, perde-se no máximo esse intervalo de estatística (nunca mensagem, conta ou arquivo). Os MB que passam pela Cloudflare não são
 * estatística, protegem dinheiro: têm reserva própria (server/src/cloudflareQuota.ts).
 */
export const HEALTH_METRICS = [
  // conexões com cada pessoa da call
  'conn_ok',
  'conn_fail',
  'conn_ms',
  'resume',
  // voz (amostras de 1 minuto)
  'voice_samples',
  'voice_rtt',
  'voice_loss',
  'voice_bad',
  'relayed_samples',
  'turn_mb',
  // transmissão pelo servidor de mídia da Cloudflare (divide a mesma franquia grátis do TURN)
  'sfu_mb',
  // minha transmissão (amostras de 1 minuto)
  'stream_samples',
  'stream_capture',
  'stream_sent',
  'stream_viewer',
  'stream_ok40',
  'stream_turbo',
  'stream_encode_ms',
  'stream_light',
  // FPS escolhido x entregue, e o que segurou (captura do PC, codificação ou internet)
  'stream_target',
  'stream_viewers',
  'stream_at_target',
  'stream_lim_capture',
  'stream_lim_encode',
  'stream_lim_net',
  'stream_lab',
  // transmissões que estou assistindo
  'watch_samples',
  'watch_fps',
  'watch_low',
] as const;
export type HealthMetric = (typeof HEALTH_METRICS)[number];

/** Tira do texto do erro o que poderia identificar alguém (e-mails, números longos, ids, endereços). */
export function cleanError(msg: string) {
  return msg
    .replace(/https?:\/\/\S+/g, '[url]')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '[id]')
    .replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, '[ip]')
    .replace(/\d{5,}/g, '[n]')
    .slice(0, 200);
}

const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
/** hoje em Brasília (AAAA-MM-DD) */
export const today = () => dayFormat.format(new Date());

interface HealthRow { day: string; metric: string; sum: number; count: number }
interface ErrorRow { day: string; hash: string; message: string; count: number; version: string | null; lastAt: string }
interface StatRow { day: string; metric: string; key: string; count: number }

/** textos de erro diferentes guardados entre duas gravações (acima disso, os novos são descartados: alguém inundando) */
const MAX_ERRORS = 500;

let health = new Map<string, HealthRow>();
let errors = new Map<string, ErrorRow>();
let stats = new Map<string, StatRow>();
/** há contador que merece acordar o banco no prazo (os de observação nunca o acordam) */
let statsDue = false;

const addHealth = (r: HealthRow) => {
  const k = `${r.day}|${r.metric}`;
  const cur = health.get(k);
  if (cur) (cur.sum += r.sum), (cur.count += r.count);
  else health.set(k, { ...r });
};
const addError = (r: ErrorRow) => {
  const k = `${r.day}|${r.hash}`;
  const cur = errors.get(k);
  if (cur) {
    cur.count += r.count;
    if (r.lastAt >= cur.lastAt) (cur.version = r.version), (cur.lastAt = r.lastAt);
  } else if (errors.size < MAX_ERRORS) errors.set(k, { ...r });
};
const addStat = (r: StatRow) => {
  const k = `${r.day}|${r.metric}|${r.key}`;
  const cur = stats.get(k);
  if (cur) cur.count += r.count;
  else stats.set(k, { ...r });
};

/** MB da Cloudflare deste mês que ainda não estão no banco */
export function unsavedCloudflareMb() {
  const month = today().slice(0, 7);
  let mb = 0;
  for (const r of health.values()) if ((r.metric === 'turn_mb' || r.metric === 'sfu_mb') && r.day.startsWith(month)) mb += r.sum;
  return mb;
}

/** +1 num contador de hoje. `quiet`: só grava de carona, nunca acorda o banco por ele. */
export function countStat(metric: string, key = '', quiet = false) {
  addStat({ day: today(), metric, key: key.slice(0, 40), count: 1 });
  if (!quiet) statsDue = true;
}

const metric = z.object({ sum: z.number().finite().min(0).max(1e9), count: z.number().int().min(0).max(100_000) });
const healthBody = z.object({
  metrics: z.partialRecord(z.enum(HEALTH_METRICS), metric).default({}),
  errors: z.array(z.object({ message: z.string().max(500), version: z.string().max(20).optional() })).max(10).default([]),
});

/** Recebe os números de um aparelho (pelo tempo real ou pela rota). Só memória: não consulta o banco. */
export function ingestHealth(userId: string, payload: unknown) {
  // cada aparelho manda ~1 vez por minuto; o limite impede alguém de inflar os números
  limit(`health:${userId}`, 20, 10 * 60_000);
  const body = parse(healthBody, payload);
  const day = today();
  for (const [name, m] of Object.entries(body.metrics)) {
    if (m.count || m.sum) addHealth({ day, metric: name, sum: m.sum, count: m.count });
  }
  for (const e of body.errors) {
    const message = cleanError(e.message);
    if (!message.trim()) continue;
    const hash = createHash('sha256').update(message).digest('hex').slice(0, 16);
    addError({ day, hash, message, count: 1, version: e.version ?? null, lastAt: new Date().toISOString() });
  }
}

const col = <T, K extends keyof T>(rows: T[], k: K) => rows.map((r) => r[k]);

async function write<T>(rows: T[], restore: (r: T) => void, run: () => Promise<unknown>) {
  if (!rows.length) return;
  try {
    await run();
  } catch (err) {
    rows.forEach(restore); // nada se perde: volta para a memória e entra na próxima gravação
    throw err;
  }
}

async function flushNow(db: Db) {
  const h = [...health.values()];
  const e = [...errors.values()];
  const s = [...stats.values()];
  const due = statsDue;
  health = new Map();
  errors = new Map();
  stats = new Map();
  statsDue = false;
  const results = await Promise.allSettled([
    write(h, addHealth, () =>
      db.query(
        `insert into call_health (day, metric, sum, count)
         select * from unnest($1::date[], $2::text[], $3::float8[], $4::int[])
         on conflict (day, metric) do update set sum = call_health.sum + excluded.sum, count = call_health.count + excluded.count`,
        [col(h, 'day'), col(h, 'metric'), col(h, 'sum'), col(h, 'count')],
      ),
    ),
    write(e, addError, () =>
      db.query(
        `insert into client_errors (day, hash, message, count, version, last_at)
         select * from unnest($1::date[], $2::text[], $3::text[], $4::int[], $5::text[], $6::timestamptz[])
         on conflict (day, hash) do update set count = client_errors.count + excluded.count, version = excluded.version, last_at = excluded.last_at`,
        [col(e, 'day'), col(e, 'hash'), col(e, 'message'), col(e, 'count'), col(e, 'version'), col(e, 'lastAt')],
      ),
    ),
    write(s, (r) => (addStat(r), (statsDue ||= due)), () =>
      db.query(
        `insert into daily_stats (day, metric, key, count)
         select * from unnest($1::date[], $2::text[], $3::text[], $4::int[])
         on conflict (day, metric, key) do update set count = daily_stats.count + excluded.count`,
        [col(s, 'day'), col(s, 'metric'), col(s, 'key'), col(s, 'count')],
      ),
    ),
  ]);
  const failed = results.find((r) => r.status === 'rejected');
  if (failed) throw (failed as PromiseRejectedResult).reason;
}

let flushing: Promise<void> = Promise.resolve();
/** Grava o que juntou. Quem lê esses números chama antes, para ver tudo. Uma gravação por vez. */
export function flushTelemetry(db: Db): Promise<void> {
  const run = flushing.then(() => flushNow(db));
  flushing = run.catch(() => {});
  return run;
}

export function startTelemetry() {
  const calls = () => health.size > 0 || errors.size > 0;
  maintenance.add({
    name: 'números de uso',
    everyMs: 60_000,
    maxMs: () => (calls() ? HOUR : 6 * HOUR),
    pending: () => calls() || statsDue,
    run: flushTelemetry,
  });
}
