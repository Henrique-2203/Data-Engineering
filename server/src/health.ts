import type { Router } from 'express';
import type { Db } from './db.ts';
import type { Realtime } from './realtime.ts';
import { HttpError, wrap } from './http.ts';
import { type HealthMetric, flushTelemetry, ingestHealth } from './telemetry.ts';
import { isPlatformAdmin } from './reports.ts';
import type { requireAuth } from './auth.ts';
import { capacity, overLimits } from './capacity.ts';

/**
 * Saúde das calls (Painel da equipe → Saúde). O app manda, a cada minuto de call, NÚMEROS de qualidade
 * (atraso, perda, FPS da transmissão...) e os erros do site. Aqui eles viram SOMAS POR DIA: não se
 * guarda quem mandou, de qual call, nem IP. Dá para saber "como as calls estão", nunca "como está a
 * call de Fulano". Quem não quiser, desliga em Configurações → Privacidade e dados.
 */
export { HEALTH_METRICS, cleanError, type HealthMetric } from './telemetry.ts';

const TODAY = `(now() at time zone 'America/Sao_Paulo')::date`;

export function registerHealthRoutes(r: Router, db: Db, rt: Realtime, auth: ReturnType<typeof requireAuth>) {
  // Reserva do envio pelo tempo real ('telemetry:call-health', em realtime.ts): fechar a página, ou aplicativo ainda na versão antiga.
  r.post(
    '/telemetry/call-health',
    auth,
    wrap(async (req) => {
      ingestHealth(req.user!.id, req.body);
      return { ok: true };
    }),
  );

  r.get(
    '/admin/capacity',
    auth,
    wrap(async (req) => {
      if (!isPlatformAdmin(req.user!.username)) throw new HttpError(404, 'Rota não encontrada.');
      const c = await capacity(db, rt);
      return { ...c, warnings: overLimits(c).map((o) => o.text) };
    }),
  );

  r.get(
    '/admin/call-health',
    auth,
    wrap(async (req) => {
      if (!isPlatformAdmin(req.user!.username)) throw new HttpError(404, 'Rota não encontrada.');
      await flushTelemetry(db); // o painel mostra também o que ainda estava na memória
      const days = [7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 7;
      const rows = await db.query<{ day: string; metric: HealthMetric; sum: number; count: number }>(
        `select to_char(day, 'YYYY-MM-DD') as day, metric, sum::float as sum, count::int as count from call_health where day > ${TODAY} - $1::int order by day`,
        [days],
      );
      const totals: Record<string, { sum: number; count: number }> = {};
      const byDay: Record<string, Record<string, { sum: number; count: number }>> = {};
      for (const row of rows) {
        totals[row.metric] = { sum: (totals[row.metric]?.sum ?? 0) + row.sum, count: (totals[row.metric]?.count ?? 0) + row.count };
        (byDay[row.day] ??= {})[row.metric] = { sum: row.sum, count: row.count };
      }
      const [{ month }] = await db.query<{ month: number }>(
        `select coalesce(sum(sum), 0)::float as month from call_health where metric = 'turn_mb' and date_trunc('month', day) = date_trunc('month', ${TODAY})`,
      );
      const errors = await db.query<{ message: string; total: number; version: string | null; last: string }>(
        `select message, sum(count)::int as total, max(version) as version, max(last_at) as last from client_errors
         where day > ${TODAY} - $1::int group by message order by total desc limit 15`,
        [days],
      );
      return { days, totals, byDay, turnMonthMb: Math.round(month), errors, live: rt.liveCounts() };
    }),
  );
}
