import { Router, type RequestHandler } from 'express';
import { dbStorageFault } from '../db.ts';
import { z } from 'zod';
import type { Db } from '../db.ts';
import { config } from '../config.ts';
import { HttpError, parse, wrap } from '../http.ts';
import { limit } from '../security.ts';
import { OpsError } from './ops.ts';
import { ADMIN_CATEGORIES, DELIVERY_MODES, LOCKED_CATEGORIES, type DeliveryMode, type NotificationCategory, type NotificationItem, type NotificationPage, type NotificationPriority, type NotificationPreference, type ReadChangesPage } from '../../../shared/notifications.ts';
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
/** menor cursor possível ('-' é menor que qualquer id): recupera desde o começo */
const EPOCH_CURSOR = encodeCursor('1970-01-01T00:00:00.000000Z', '-');
/** sobreposição ao retomar: cobre um registro gravado fora de ordem por pouco tempo (o cliente deduplica por id) */
const OVERLAP = `interval '5 seconds'`;
const TS = (col: string) => `to_char((${col}) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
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
    // `staff`: a conta é da equipe AGORA (o cliente usa para mostrar "permissão revogada"; a autorização real continua em cada rota)
    wrap(async (req) => {
      const e = engine();
      return e ? { enabled: true, staff: e.isAdminNow(req.user!.username) } : { enabled: false };
    }),
  );

  r.get(
    '/notifications/unread-count',
    auth,
    wrap(async (req) => {
      eng();
      limit(`notif-read:${req.user!.id}`, 240, 60_000);
      const admin = adminNow(req);
      const rows = await db.query<{ scope: string; priority: number; n: number }>(
        `select scope, priority::int as priority, count(*)::int as n from notifications where user_id = $1 and read_at is null and (scope = 'personal' or $2::boolean)
           and (expires_at is null or expires_at > now()) group by scope, priority`,
        [req.user!.id, admin],
      );
      const sum = (scope: string) => rows.filter((x) => x.scope === scope).reduce((a, x) => a + x.n, 0);
      const byScope = { admin: sum('admin'), personal: sum('personal') };
      // contagem EXATA por prioridade (P0..P4), por escopo: a interface não precisa baixar páginas só para contar
      const by = (scope: string) => [0, 1, 2, 3, 4].map((p) => rows.find((x) => x.scope === scope && x.priority === p)?.n ?? 0);
      return { unread: byScope.admin + byScope.personal, byScope, byPriority: { admin: by('admin'), personal: by('personal') } };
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
      // estados honestos (resultado por fila e por tentativa) e saúde do motor: contagens e classes de erro, nunca ids, endpoints, chaves ou tokens
      const outcomes = await db.query<{ channel: string; outcome: string | null; n: number }>(`select channel, outcome, count(*)::int as n from notification_outbox where outcome is not null group by channel, outcome order by channel, outcome`);
      const deliveries = await db.query<{ channel: string; status: string; n: number }>(`select channel, status, count(*)::int as n from notification_deliveries group by channel, status order by channel, status`);
      const e = eng();
      return {
        queue,
        outcomes,
        deliveries,
        oldestDueSeconds: oldest?.seconds ?? 0,
        recent,
        health: { leaseLost: e.leaseLost, publishFailures: e.publishFailureCount, lastPublishFailures: e.publishFailures, reconcile: e.reconcileStats, fcm: e.fcmHealth(), publishRecovery: e.recoveryHealth(), storage: dbStorageFault() },
        testMode: e.testMode,
      };
    }),
  );

  // ---- central de operações (N3): ocorrências ativas, acompanhamento e histórico. TODA ação é checada no servidor (equipe agora). ----
  const opsCall = async <T>(fn: () => Promise<T>) => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof OpsError) throw new HttpError(e.status, e.message);
      throw e;
    }
  };
  r.get(
    '/ops/occurrences',
    auth,
    wrap(async (req) => {
      eng();
      staffOnly(req);
      limit(`ops-read:${req.user!.id}`, 120, 60_000);
      // fresh=1: o botão "Atualizar" da pessoa força a conferência das fontes (senão vale o intervalo mínimo de 15 s)
      const q = parse(z.object({ state: z.enum(['open', 'resolved']).default('open'), fresh: z.enum(['1']).optional() }), req.query);
      return opsCall(() => eng().ops.overview(q.state, q.fresh === '1'));
    }),
  );
  r.get(
    '/ops/occurrences/:id',
    auth,
    wrap(async (req) => {
      eng();
      staffOnly(req);
      limit(`ops-read:${req.user!.id}`, 120, 60_000);
      const id = String(req.params.id);
      if (!/^[\w-]{1,64}$/.test(id)) throw new HttpError(404, 'Ocorrência não encontrada.');
      const o = await eng().ops.get(id);
      if (!o) throw new HttpError(404, 'Ocorrência não encontrada.');
      return { occurrence: o };
    }),
  );
  r.post(
    '/ops/occurrences/:id/:action',
    auth,
    wrap(async (req) => {
      eng();
      staffOnly(req);
      limit(`ops-write:${req.user!.id}`, 60, 60_000);
      const id = String(req.params.id);
      if (!/^[\w-]{1,64}$/.test(id)) throw new HttpError(404, 'Ocorrência não encontrada.');
      const { action } = parse(z.object({ action: z.enum(['acknowledge', 'investigate', 'release', 'resolve']) }), { action: req.params.action });
      const { reason } = parse(z.object({ reason: z.string().max(200).optional() }), req.body ?? {});
      return { occurrence: await opsCall(() => eng().ops.act(id, req.user!.id, action, reason)) };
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
  // simula falhas de e-mail pelo CAMINHO REAL (motor → ocorrência), só no laboratório
  r.post(
    '/notifications/test-ops',
    auth,
    wrap(async (req) => {
      testOnly(req);
      limit(`notif-test:${req.user!.id}`, 20, 60_000);
      const { email } = parse(z.object({ email: z.number().int().min(1).max(20) }), req.body ?? {});
      for (let i = 0; i < email; i++) await eng().noteEmailFailure(Date.now() + i);
      return { ok: true };
    }),
  );
  r.post(
    '/notifications/test-event',
    auth,
    wrap(async (req) => {
      testOnly(req);
      limit(`notif-test:${req.user!.id}`, 20, 60_000);
      // gera um evento de teste SÓ para quem pediu (nada vai para o resto da equipe); a prioridade (0 a 4) serve para o laboratório
      const { priority, count } = parse(z.object({ priority: z.number().int().min(0).max(4).optional(), count: z.number().int().min(1).max(200).default(1) }), req.body ?? {});
      let created = 0;
      for (let i = 0; i < count; i++) {
        const out = await eng().publish({ type: 'test_event', priority: priority as NotificationPriority | undefined, dedupeKey: `test:${req.user!.id}:${Date.now()}:${i}:${Math.random().toString(36).slice(2, 8)}`, recipients: [req.user!.id] });
        created += out?.created ?? 0;
      }
      return { created };
    }),
  );

  /** Cursor para RETOMAR depois: 5 s antes do item mais novo visível (ou o começo, se a conta não tem nenhum). */
  const resumeCursor = async (userId: string, admin: boolean) => {
    const [r] = await db.query<{ at: string | null }>(
      `select ${TS(`max(n.created_at) - ${OVERLAP}`)} as at from notifications n
       where n.user_id = $1 and (n.scope = 'personal' or $2::boolean) and (n.expires_at is null or n.expires_at > now())`,
      [userId, admin],
    );
    return r?.at ? encodeCursor(r.at, '-') : EPOCH_CURSOR;
  };
  /** Cursor de leitura para retomar: 5 s antes de agora (leituras anteriores já estão no campo `read` dos itens). */
  const readCursorNow = async () => encodeCursor((await db.query<{ at: string }>(`select ${TS(`now() - ${OVERLAP}`)} as at`))[0].at, '-');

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
          // uma ou várias categorias separadas por vírgula (ex.: signups,waitlist): filtro feito no servidor, junto da paginação
          category: z.string().max(200).optional(),
          priority: z.coerce.number().int().min(0).max(4).optional(),
          unread: z.enum(['1', 'true']).optional(),
        }),
        req.query,
      );
      if (q.cursor && q.after) throw new HttpError(400, 'Use "cursor" (mais antigas) OU "after" (recuperar as novas), não os dois.');
      const categories = q.category ? [...new Set(q.category.split(',').map((c) => c.trim()).filter((c) => /^[a-z_]{1,24}$/.test(c)))].slice(0, 10) : null;
      if (q.category && !categories?.length) throw new HttpError(400, 'Categoria inválida.');
      const before = decodeCursor(q.cursor);
      const after = decodeCursor(q.after);
      const recovery = !!after;
      const rows = await db.query<NotificationItem>(
        `select ${COLS} from notifications n
         where n.user_id = $1 and (n.scope = 'personal' or $2::boolean)
           and ($3::text is null or n.scope = $3) and ($4::text[] is null or n.category = any($4::text[]))
           and ($5::int is null or n.priority = $5) and ($6::boolean is false or n.read_at is null)
           and (n.expires_at is null or n.expires_at > now())
           and ($7::timestamptz is null or (n.created_at, n.id) < ($7::timestamptz, $8::text))
           and ($9::timestamptz is null or (n.created_at, n.id) > ($9::timestamptz, $10::text))
         order by n.created_at ${recovery ? 'asc' : 'desc'}, n.id ${recovery ? 'asc' : 'desc'} limit $11::int`,
        [req.user!.id, admin, q.scope ?? null, categories, q.priority ?? null, !!q.unread, before?.at ?? null, before?.id ?? null, after?.at ?? null, after?.id ?? null, q.limit + 1],
      );
      const items = rows.slice(0, q.limit);
      const more = rows.length > q.limit;
      const last = items[items.length - 1];
      const [{ n }] = await db.query<{ n: number }>(`select count(*)::int as n from notifications where user_id = $1 and read_at is null and (scope = 'personal' or $2::boolean) and (expires_at is null or expires_at > now())`, [req.user!.id, admin]);
      // os cursores de retomada só vêm quando é SEGURO adotá-los: 1ª página do modo normal, ou última página da recuperação
      const settled = recovery ? !more : !q.cursor;
      const out: NotificationPage = {
        items,
        direction: recovery ? 'asc' : 'desc',
        nextCursor: !recovery && more && last ? encodeCursor(last.createdAt, last.id) : null,
        nextAfter: recovery ? (last ? encodeCursor(last.createdAt, last.id) : (q.after ?? null)) : null,
        hasMore: more,
        resumeCursor: settled ? await resumeCursor(req.user!.id, admin) : null,
        readCursor: settled ? await readCursorNow() : null,
        unread: n,
      };
      return out;
    }),
  );

  /**
   * Estado de leitura feito em OUTRO aparelho desde `since`, em ordem crescente (por data de leitura). O cliente aplica por id
   * (idempotente) e, no fim (hasMore=false), guarda `readCursor` para a próxima reconexão.
   */
  r.get(
    '/notifications/read-changes',
    auth,
    wrap(async (req) => {
      eng();
      limit(`notif-read:${req.user!.id}`, 240, 60_000);
      const admin = adminNow(req);
      const q = parse(z.object({ since: z.string().max(200).optional(), limit: z.coerce.number().int().min(1).max(200).default(100) }), req.query);
      const since = decodeCursor(q.since) ?? { at: '1970-01-01T00:00:00.000000Z', id: '-' };
      const rows = await db.query<{ id: string; readAt: string }>(
        `select n.id, ${TS('n.read_at')} as "readAt" from notifications n
         where n.user_id = $1 and (n.scope = 'personal' or $2::boolean) and n.read_at is not null and (n.read_at, n.id) > ($3::timestamptz, $4::text)
         order by n.read_at, n.id limit $5::int`,
        [req.user!.id, admin, since.at, since.id, q.limit + 1],
      );
      const items = rows.slice(0, q.limit);
      const more = rows.length > q.limit;
      const last = items[items.length - 1];
      const out: ReadChangesPage = { items, hasMore: more, next: last ? encodeCursor(last.readAt, last.id) : (q.since ?? EPOCH_CURSOR), readCursor: more ? null : await readCursorNow() };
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
      // IDEMPOTENTE: no máximo UMA confirmação por notificação e canal (repetir a chamada não infla o diagnóstico). Confirmar que o cliente
      // MOSTROU não é prova de que a pessoa LEU: a leitura é o campo `read`, outro estado.
      const [ob] = await db.query<{ id: string }>('select id from notification_outbox where notification_id = $1 and channel = $2', [id, channel]);
      const ins = ob
        ? await db.query<{ id: string }>(
            `insert into notification_deliveries (outbox_id, notification_id, channel, status, detail) values ($1, $2, $3, 'client_confirmed', 'confirmado pelo cliente')
             on conflict (notification_id, channel) where status = 'client_confirmed' do nothing returning id`,
            [ob.id, id, channel],
          )
        : [];
      return { ok: true, first: ins.length > 0 };
    }),
  );

  return r;
}

export const notificationsAvailable = () => config.notificationEngine.enabled;
