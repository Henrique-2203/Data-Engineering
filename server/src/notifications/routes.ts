import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { Db } from '../db.ts';
import { config } from '../config.ts';
import { HttpError, parse, wrap } from '../http.ts';
import { limit } from '../security.ts';
import { ADMIN_CATEGORIES, DELIVERY_MODES, LOCKED_CATEGORIES, type DeliveryMode, type NotificationCategory, type NotificationItem, type NotificationPage, type NotificationPreference } from '../../../shared/notifications.ts';
import { type NotificationEngine, type RealtimeLike, clearTestOutbox, getTestOutbox } from './engine.ts';

/**
 * API do Notification Engine. TUDO exige login e cada resposta é filtrada no SERVIDOR:
 *  - só devolve notificações da própria conta;
 *  - as administrativas só se a conta é da equipe AGORA (conferido a cada requisição, então revogar corta o acesso na hora);
 *  - com o motor desligado (padrão) tudo responde 404, exceto /notifications/status.
 */

const COLS = `n.id, n.scope, n.category, n.priority::int as priority, n.title, n.body, n.target, n.entity_id as "entityId", n.group_key as "groupKey",
  (n.read_at is not null) as read, to_char(n.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "createdAt",
  to_char(n.read_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "readAt",
  to_char(n.expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "expiresAt"`;

const encodeCursor = (createdAt: string, id: string) => Buffer.from(`${createdAt}|${id}`).toString('base64url');
function decodeCursor(c: string | undefined): { at: string; id: string } | null {
  if (!c) return null;
  const [at, id] = Buffer.from(c, 'base64url').toString().split('|');
  if (!at || !id || !/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(at) || !/^[\w-]{1,64}$/.test(id)) throw new HttpError(400, 'Cursor inválido.');
  return { at, id };
}

const allowedModes = (category: NotificationCategory): DeliveryMode[] => ((LOCKED_CATEGORIES as readonly string[]).includes(category) ? ['immediate'] : [...DELIVERY_MODES]);

export interface RouteDeps {
  db: Db;
  rt?: RealtimeLike;
  auth: RequestHandler;
  /** devolve o motor em uso (nulo = desligado) */
  engine: () => NotificationEngine | null;
}

export function notificationRoutes({ db, rt, auth, engine }: RouteDeps): Router {
  const r = Router();
  const eng = () => {
    const e = engine();
    if (!e) throw new HttpError(404, 'Rota não encontrada.');
    return e;
  };
  /** a conta é da equipe AGORA? */
  const adminNow = (req: { user?: { username: string } }) => eng().isAdminNow(req.user!.username);
  const staffOnly = (req: { user?: { username: string } }) => {
    if (!adminNow(req)) throw new HttpError(404, 'Rota não encontrada.');
  };
  const testOnly = (req: { user?: { username: string } }) => {
    staffOnly(req);
    if (!eng().testMode) throw new HttpError(404, 'Rota não encontrada.');
  };

  r.get(
    '/notifications/status',
    auth,
    wrap(async () => ({ enabled: !!engine() })),
  );

  r.get(
    '/notifications/unread-count',
    auth,
    wrap(async (req) => {
      eng();
      limit(`notif-read:${req.user!.id}`, 240, 60_000);
      const admin = adminNow(req);
      const rows = await db.query<{ scope: string; n: number }>(
        `select scope, count(*)::int as n from notifications where user_id = $1 and read_at is null and (scope = 'personal' or $2::boolean)
           and (expires_at is null or expires_at > now()) group by scope`,
        [req.user!.id, admin],
      );
      const byScope = { admin: rows.find((x) => x.scope === 'admin')?.n ?? 0, personal: rows.find((x) => x.scope === 'personal')?.n ?? 0 };
      return { unread: byScope.admin + byScope.personal, byScope };
    }),
  );

  r.get(
    '/notifications/preferences',
    auth,
    wrap(async (req) => {
      eng();
      limit(`notif-read:${req.user!.id}`, 240, 60_000);
      // por enquanto só a equipe tem categorias configuráveis (as pessoais chegam na fase N5)
      if (!adminNow(req)) return { preferences: [] as NotificationPreference[] };
      const saved = await db.query<{ category: NotificationCategory; mode: DeliveryMode }>('select category, mode from notification_preferences where user_id = $1', [req.user!.id]);
      const map = new Map(saved.map((p) => [p.category, p.mode]));
      const preferences: NotificationPreference[] = ADMIN_CATEGORIES.map((category) => ({ category, mode: allowedModes(category).includes(map.get(category) as DeliveryMode) ? (map.get(category) as DeliveryMode) : 'immediate', allowed: allowedModes(category) }));
      return { preferences };
    }),
  );

  r.put(
    '/notifications/preferences',
    auth,
    wrap(async (req) => {
      eng();
      limit(`notif-write:${req.user!.id}`, 60, 60_000);
      if (!adminNow(req)) throw new HttpError(403, 'Você ainda não tem categorias de notificação para configurar.');
      const body = parse(z.object({ preferences: z.array(z.object({ category: z.enum(ADMIN_CATEGORIES), mode: z.enum(DELIVERY_MODES) })).min(1).max(ADMIN_CATEGORIES.length) }), req.body);
      for (const p of body.preferences) if (!allowedModes(p.category).includes(p.mode)) throw new HttpError(400, `A categoria "${p.category}" não pode ser desligada nem ir para resumo (só imediato).`);
      for (const p of body.preferences) {
        await db.query(
          `insert into notification_preferences (user_id, category, mode) values ($1, $2, $3)
           on conflict (user_id, category) do update set mode = excluded.mode, updated_at = now()`,
          [req.user!.id, p.category, p.mode],
        );
      }
      return { ok: true };
    }),
  );

  r.post(
    '/notifications/read',
    auth,
    wrap(async (req) => {
      eng();
      limit(`notif-write:${req.user!.id}`, 60, 60_000);
      const admin = adminNow(req);
      const body = parse(
        z.union([
          z.object({ ids: z.array(z.string().max(64)).min(1).max(100) }),
          z.object({ all: z.literal(true), scope: z.enum(['admin', 'personal']).optional(), category: z.string().max(40).optional() }),
        ]),
        req.body,
      );
      // só marca as DA PRÓPRIA conta e às quais ela ainda tem direito (administrativas: só se ainda é da equipe)
      const rows =
        'ids' in body
          ? await db.query<{ id: string }>(
              `update notifications set read_at = now() where user_id = $1 and read_at is null and id = any($2) and (scope = 'personal' or $3::boolean) returning id`,
              [req.user!.id, body.ids, admin],
            )
          : await db.query<{ id: string }>(
              `update notifications set read_at = now() where user_id = $1 and read_at is null and (scope = 'personal' or $2::boolean)
                 and ($3::text is null or scope = $3) and ($4::text is null or category = $4) returning id`,
              [req.user!.id, admin, body.scope ?? null, body.category ?? null],
            );
      const [{ n }] = await db.query<{ n: number }>(`select count(*)::int as n from notifications where user_id = $1 and read_at is null and (scope = 'personal' or $2::boolean) and (expires_at is null or expires_at > now())`, [req.user!.id, admin]);
      // os outros aparelhos da mesma conta atualizam o contador
      if (rows.length) rt?.emitUser(req.user!.id, 'notification:read', { ids: rows.map((x) => x.id), unread: n });
      return { updated: rows.length, unread: n };
    }),
  );

  r.get(
    '/notifications/diagnostics',
    auth,
    wrap(async (req) => {
      eng();
      staffOnly(req);
      limit(`notif-diag:${req.user!.id}`, 30, 60_000);
      const queue = await db.query<{ channel: string; status: string; n: number }>('select channel, status, count(*)::int as n from notification_outbox group by channel, status order by channel, status');
      const [oldest] = await db.query<{ seconds: number | null }>(`select extract(epoch from now() - min(next_attempt_at))::int as seconds from notification_outbox where status in ('queued', 'retry') and next_attempt_at <= now()`);
      // sem ids de pessoas nem de notificações: só o que explica a saúde da fila
      const recent = await db.query(
        `select d.channel, d.status, d.attempt, d.detail, to_char(d.at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as at, n.category, n.priority::int as priority
         from notification_deliveries d left join notifications n on n.id = d.notification_id
         where d.status in ('temp_failed', 'failed', 'expired', 'suppressed') order by d.id desc limit 30`,
      );
      return { queue, oldestDueSeconds: oldest?.seconds ?? 0, recent, testMode: eng().testMode };
    }),
  );

  // ---- só para testes locais: bloqueadas em produção (NODE_ENV=production) e sempre só para a equipe ----
  r.get(
    '/notifications/test-outbox',
    auth,
    wrap(async (req) => {
      testOnly(req);
      return { items: getTestOutbox() };
    }),
  );
  r.delete(
    '/notifications/test-outbox',
    auth,
    wrap(async (req) => {
      testOnly(req);
      clearTestOutbox();
    }),
  );
  r.post(
    '/notifications/test-event',
    auth,
    wrap(async (req) => {
      testOnly(req);
      limit(`notif-test:${req.user!.id}`, 20, 60_000);
      // gera um evento de teste SÓ para quem pediu (nada vai para o resto da equipe)
      const out = await eng().publish({ type: 'test_event', dedupeKey: `test:${req.user!.id}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`, recipients: [req.user!.id] });
      return { created: out?.created ?? 0 };
    }),
  );

  r.get(
    '/notifications',
    auth,
    wrap(async (req) => {
      eng();
      limit(`notif-read:${req.user!.id}`, 240, 60_000);
      const admin = adminNow(req);
      const q = parse(
        z.object({
          limit: z.coerce.number().int().min(1).max(50).default(20),
          cursor: z.string().max(200).optional(),
          after: z.string().max(200).optional(),
          scope: z.enum(['admin', 'personal']).optional(),
          category: z.string().max(40).optional(),
          priority: z.coerce.number().int().min(0).max(4).optional(),
          unread: z.enum(['1', 'true']).optional(),
        }),
        req.query,
      );
      const before = decodeCursor(q.cursor);
      const after = decodeCursor(q.after);
      const rows = await db.query<NotificationItem>(
        `select ${COLS} from notifications n
         where n.user_id = $1 and (n.scope = 'personal' or $2::boolean)
           and ($3::text is null or n.scope = $3) and ($4::text is null or n.category = $4)
           and ($5::int is null or n.priority = $5) and ($6::boolean is false or n.read_at is null)
           and (n.expires_at is null or n.expires_at > now())
           and ($7::timestamptz is null or (n.created_at, n.id) < ($7::timestamptz, $8::text))
           and ($9::timestamptz is null or (n.created_at, n.id) > ($9::timestamptz, $10::text))
         order by n.created_at desc, n.id desc limit $11::int`,
        [req.user!.id, admin, q.scope ?? null, q.category ?? null, q.priority ?? null, !!q.unread, before?.at ?? null, before?.id ?? null, after?.at ?? null, after?.id ?? null, q.limit + 1],
      );
      const page = rows.slice(0, q.limit);
      const [{ n }] = await db.query<{ n: number }>(`select count(*)::int as n from notifications where user_id = $1 and read_at is null and (scope = 'personal' or $2::boolean) and (expires_at is null or expires_at > now())`, [req.user!.id, admin]);
      const last = page[page.length - 1];
      const first = page[0];
      const out: NotificationPage = { items: page, nextCursor: rows.length > q.limit && last ? encodeCursor(last.createdAt, last.id) : null, newestCursor: first ? encodeCursor(first.createdAt, first.id) : null, unread: n };
      return out;
    }),
  );

  r.get(
    '/notifications/:id',
    auth,
    wrap(async (req) => {
      eng();
      limit(`notif-read:${req.user!.id}`, 240, 60_000);
      const id = String(req.params.id);
      if (!/^[\w-]{1,64}$/.test(id)) throw new HttpError(404, 'Notificação não encontrada.');
      const [item] = await db.query<NotificationItem>(`select ${COLS} from notifications n where n.id = $1 and n.user_id = $2 and (n.scope = 'personal' or $3::boolean)`, [id, req.user!.id, adminNow(req)]);
      if (!item) throw new HttpError(404, 'Notificação não encontrada.');
      return { item };
    }),
  );

  r.post(
    '/notifications/:id/read',
    auth,
    wrap(async (req) => {
      eng();
      limit(`notif-write:${req.user!.id}`, 60, 60_000);
      const id = String(req.params.id);
      if (!/^[\w-]{1,64}$/.test(id)) throw new HttpError(404, 'Notificação não encontrada.');
      const admin = adminNow(req);
      const [row] = await db.query<{ id: string }>(`select id from notifications where id = $1 and user_id = $2 and (scope = 'personal' or $3::boolean)`, [id, req.user!.id, admin]);
      if (!row) throw new HttpError(404, 'Notificação não encontrada.');
      await db.query('update notifications set read_at = coalesce(read_at, now()) where id = $1', [id]);
      const [{ n }] = await db.query<{ n: number }>(`select count(*)::int as n from notifications where user_id = $1 and read_at is null and (scope = 'personal' or $2::boolean) and (expires_at is null or expires_at > now())`, [req.user!.id, admin]);
      rt?.emitUser(req.user!.id, 'notification:read', { ids: [id], unread: n });
      return { unread: n };
    }),
  );

  /** O CLIENTE confirma que mostrou a notificação: só aqui nasce o estado "confirmada pelo cliente" (aceite do provedor não é visualização). */
  r.post(
    '/notifications/:id/received',
    auth,
    wrap(async (req) => {
      eng();
      limit(`notif-write:${req.user!.id}`, 120, 60_000);
      const id = String(req.params.id);
      const { channel } = parse(z.object({ channel: z.enum(['socket', 'webpush']) }), req.body);
      if (!/^[\w-]{1,64}$/.test(id)) throw new HttpError(404, 'Notificação não encontrada.');
      const [row] = await db.query<{ id: string }>(`select id from notifications where id = $1 and user_id = $2 and (scope = 'personal' or $3::boolean)`, [id, req.user!.id, adminNow(req)]);
      if (!row) throw new HttpError(404, 'Notificação não encontrada.');
      const [ob] = await db.query<{ id: string }>('select id from notification_outbox where notification_id = $1 and channel = $2', [id, channel]);
      if (ob) await db.query(`insert into notification_deliveries (outbox_id, notification_id, channel, status, detail) values ($1, $2, $3, 'client_confirmed', 'confirmado pelo cliente')`, [ob.id, id, channel]);
      return { ok: true };
    }),
  );

  return r;
}

export const notificationsAvailable = () => config.notificationEngine.enabled;
