import type { Router } from 'express';
import { z } from 'zod';
import type { Db } from './db.ts';
import type { requireAuth } from './auth.ts';
import { parse, wrap } from './http.ts';
import { limit } from './security.ts';
import type { Realtime } from './realtime.ts';
import { PRESENCE_STATUSES, isPresenceStatus, type PresenceStatus } from '../../shared/presence.ts';

/**
 * Status manual de presença (Avatar & Presence 2.0): Online, Ocupado, Ausente ou Indisponível (invisível).
 * Fica gravado por conta (vale em qualquer aparelho e depois de reconectar) e é sincronizado em tempo real
 * entre as sessões da pessoa. O servidor valida o valor: o cliente nunca decide o que os outros veem.
 */
export function registerPresenceRoutes(r: Router, db: Db, rt: Realtime, auth: ReturnType<typeof requireAuth>) {
  r.get(
    '/me/presence',
    auth,
    wrap(async (req) => {
      const [row] = await db.query<{ presence_status: string }>('select presence_status from users where id = $1', [req.user!.id]);
      return { status: isPresenceStatus(row?.presence_status) ? row.presence_status : 'online' };
    }),
  );

  r.put(
    '/me/presence',
    auth,
    wrap(async (req) => {
      limit(`presence:${req.user!.id}`, 20, 60_000, 'Você mudou o status muitas vezes. Espere um minuto.');
      const { status } = parse(z.object({ status: z.enum(PRESENCE_STATUSES as [PresenceStatus, ...PresenceStatus[]], { message: 'Status inválido.' }) }), req.body);
      await db.query('update users set presence_status = $2 where id = $1', [req.user!.id, status]);
      await rt.setManualPresence(req.user!.id, status);
      return { status };
    }),
  );
}

/** Quem está em Ocupado (grava no banco, vale mesmo com o app fechado): só recebe avisos essenciais. */
export async function busyUserIds(db: Db, userIds: string[]): Promise<Set<string>> {
  if (!userIds.length) return new Set();
  const rows = await db.query<{ id: string }>("select id from users where id = any($1) and presence_status = 'busy'", [userIds]);
  return new Set(rows.map((r) => r.id));
}
