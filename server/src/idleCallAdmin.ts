import type { Router } from 'express';
import { z } from 'zod';
import type { requireAuth } from './auth.ts';
import { config } from './config.ts';
import type { Db } from './db.ts';
import { HttpError, parse, wrap } from './http.ts';
import { IDLE_COUNTERS } from './idleCall.ts';
import type { Realtime } from './realtime.ts';
import { isPlatformAdmin } from './reports.ts';
import { flushTelemetry } from './telemetry.ts';
import { IDLE_MODES, type IdleMode } from '../../shared/idleCall.ts';

/** Painel da equipe → Saúde → "Chamadas abandonadas": ligar, observar ou desligar (vale na hora) e ver os totais. */
export function registerIdleCallRoutes(r: Router, db: Db, rt: Realtime, auth: ReturnType<typeof requireAuth>) {
  const staff = (username: string) => {
    if (!isPlatformAdmin(username)) throw new HttpError(404, 'Rota não encontrada.');
  };
  // Lida uma vez, na subida (o banco já está acordado); depois vive na memória. Não deu para ler: fica desligada.
  let chosen = false; // a equipe já escolheu depois da subida: a leitura atrasada não passa por cima
  void db
    .query<{ value: { mode?: string } }>(`select value from app_settings where name = 'idle_call'`)
    .then(([row]) => {
      const mode = IDLE_MODES.find((m) => m === row?.value?.mode);
      if (mode && !chosen) rt.setIdleMode(mode);
    })
    .catch((err) => console.warn('[chamadas abandonadas] ficou desligada: não deu para ler a configuração', (err as Error).message));

  const state = async () => {
    await flushTelemetry(db);
    const rows = await db.query<{ metric: string; total: number }>(
      `select metric, sum(count)::int as total from daily_stats
       where metric like 'idle\\_%' and day > (now() at time zone 'America/Sao_Paulo')::date - 30 group by metric`,
    );
    const totals = Object.fromEntries(IDLE_COUNTERS.map((c) => [c, rows.find((x) => x.metric === `idle_${c}`)?.total ?? 0]));
    return { mode: rt.idleMode, locked: config.idleCall.locked, totals };
  };
  r.get('/admin/idle-call', auth, wrap(async (req) => (staff(req.user!.username), state())));
  r.put(
    '/admin/idle-call',
    auth,
    wrap(async (req) => {
      staff(req.user!.username);
      const { mode } = parse(z.object({ mode: z.enum(IDLE_MODES) }), req.body) as { mode: IdleMode };
      if (config.idleCall.locked && mode !== 'off') throw new HttpError(400, 'Travada como desligada no Render (IDLE_CALL=off).');
      chosen = true;
      // Desligar vale antes de gravar. (Com o banco fora desde antes, nem chega aqui: o login não pode ser conferido. Nesse caso, IDLE_CALL=off
      // no Render.) Se só a gravação falhar, avisa: num reinício voltaria o modo antigo.
      if (mode === 'off') rt.setIdleMode('off');
      const saved = db.query(
        `insert into app_settings (name, value, updated_at) values ('idle_call', $1, now())
         on conflict (name) do update set value = excluded.value, updated_at = now()`,
        [JSON.stringify({ mode })],
      );
      if (mode === 'off')
        await saved.catch(() => {
          throw new HttpError(503, 'Desligada agora, mas não deu para gravar: se o servidor reiniciar, volta o modo anterior. Tente de novo ou use IDLE_CALL=off no Render.');
        });
      await saved;
      rt.setIdleMode(mode);
      console.warn(`[chamadas abandonadas] modo alterado para ${mode}`);
      return state();
    }),
  );
}
