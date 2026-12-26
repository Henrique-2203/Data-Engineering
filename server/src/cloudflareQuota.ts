import { config } from './config.ts';
import type { Db } from './db.ts';
import { maintenance } from './maintenance.ts';
import { flushTelemetry, today, unsavedCloudflareMb } from './telemetry.ts';

/**
 * Quanto do mês já passou pela Cloudflare (TURN + servidor de mídia, uma franquia só). Este número protege DINHEIRO: chegando em
 * CLOUDFLARE_TURN_LIMIT_MB, os dois pausam até o mês virar. Por isso não pode sumir como as outras estatísticas, que ficam até 1 h
 * na memória para o banco poder dormir.
 *
 * Reserva adiantada: no primeiro uso, o servidor grava no banco uma reserva (0,4% do limite; 2 GB no padrão de 500 GB) que JÁ CONTA
 * como gasta. O uso ainda não gravado fica sempre dentro dela: chegando na metade, é gravado na hora, mesmo com o banco dormindo.
 *  - o processo morreu sem aviso: a reserva fica no banco e vale como gasto até o mês virar. A conta erra para MAIS, nunca para menos;
 *  - desligamento normal (deploy, hospedagem dormindo): grava o uso certo e devolve a reserva;
 *  - custo: no máximo ~500 gravações para gastar o limite INTEIRO do mês, qualquer que seja o limite (não uma por minuto).
 */
const HOLD = 'quota_hold_mb';
export const holdMb = () => config.cloudflareTurn.limitMb / 250;
const inUse = () => !!(config.cloudflareTurn.keyId && config.cloudflareTurn.apiToken) || !!(config.cloudflareSfu.appId && config.cloudflareSfu.appToken);

/** dia em que ESTE processo gravou a reserva (vale para o mês daquele dia) */
let heldOn: string | null = null;
const held = () => heldOn?.slice(0, 7) === today().slice(0, 7);

const needsWork = () => inUse() && unsavedCloudflareMb() > 0 && (!held() || unsavedCloudflareMb() >= holdMb() / 2);

async function hold(db: Db) {
  if (held()) return;
  const day = today();
  await db.query(
    `insert into call_health (day, metric, sum, count) values ($1::date, $2, $3, 0)
     on conflict (day, metric) do update set sum = call_health.sum + excluded.sum`,
    [day, HOLD, holdMb()],
  );
  heldOn = day;
}
let last: Promise<void> = Promise.resolve();
/** Garante a reserva ANTES de a Cloudflare começar a ser usada. Uma por vez. Falhou: quem chamou não segue. */
export function holdQuota(db: Db): Promise<void> {
  const run = last.then(() => hold(db));
  last = run.catch(() => {});
  return run;
}

/** desligamento normal: só depois de o uso certo estar gravado */
export async function releaseQuota(db: Db) {
  await last;
  if (!heldOn || unsavedCloudflareMb() > 0) return;
  await db.query('update call_health set sum = greatest(0, sum - $3) where day = $1::date and metric = $2', [heldOn, HOLD, holdMb()]);
  heldOn = null;
}

/** MB do mês, contando o que está na memória e as reservas */
export async function cloudflareMonthMb(db: Db): Promise<number> {
  await flushTelemetry(db);
  const [{ month }] = await db.query<{ month: number }>(
    `select coalesce(sum(sum), 0)::float as month from call_health
     where metric in ('turn_mb', 'sfu_mb', '${HOLD}') and date_trunc('month', day) = date_trunc('month', (now() at time zone 'America/Sao_Paulo')::date)`,
  );
  return month;
}

export function startQuotaGuard() {
  maintenance.add({
    name: 'cota da Cloudflare',
    // só tem o que fazer no primeiro uso e a cada meia reserva; aí não espera carona (o relógio olha a memória a cada 15 s)
    everyMs: 0,
    maxMs: 0,
    firstMs: 0,
    retryMaxMs: 60_000,
    pending: needsWork,
    run: async (db) => {
      await holdQuota(db);
      if (unsavedCloudflareMb() >= holdMb() / 2) await flushTelemetry(db);
    },
  });
}
