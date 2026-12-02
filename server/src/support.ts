import { randomUUID } from 'node:crypto';
import type { Router } from 'express';
import { z } from 'zod';
import type { Db } from './db.ts';
import type { Realtime } from './realtime.ts';
import { config } from './config.ts';
import { HttpError, parse, wrap } from './http.ts';
import { limit } from './security.ts';
import { userJson, type requireAuth } from './auth.ts';
import { alertUser } from './account.ts';
import { sendPush } from './push.ts';
import { getEngine, notify } from './notifications/hub.ts';
import { isPlatformAdmin } from './reports.ts';
import type { SupportCategory, SupportTicket } from '../../shared/types.ts';

/**
 * Suporte: a pessoa abre um chamado pelo app (a boia 🛟 no pé da coluna de servidores) e a equipe
 * (PLATFORM_ADMINS) responde pelo Painel da equipe. Quem abriu é avisado da resposta no app, no
 * celular (se ligou as notificações) e por e-mail (se tem e-mail confirmado).
 */
const CATEGORIES = ['bug', 'call', 'account', 'question', 'idea', 'other'] as const satisfies readonly SupportCategory[];

const MAX_REOPENS = 3;
const REOPEN_DAYS = 30;
const TICKET_SELECT = `select t.id, t.category, t.subject, t.status, t.created_at as "createdAt", t.updated_at as "updatedAt",
    t.user_unread as "unread", ${userJson('u')} as user, t.diagnostics,
    t.closed_by as "closedBy", t.closed_at as "closedAt", t.reopen_count::int as "reopenCount",
    (t.status = 'closed' and t.reopen_count < ${MAX_REOPENS} and t.closed_at > now() - interval '${REOPEN_DAYS} days') as "canReopen",
    coalesce((select json_agg(json_build_object('id', m.id, 'fromTeam', m.from_team, 'body', m.body, 'createdAt', m.created_at, 'kind', m.kind) order by m.created_at, m.id)
      from support_messages m where m.ticket_id = t.id), '[]'::json) as messages
  from support_tickets t join users u on u.id = t.user_id`;

export function registerSupportRoutes(r: Router, db: Db, rt: Realtime, auth: ReturnType<typeof requireAuth>) {
  const requireAdmin = (username: string | undefined) => {
    if (!isPlatformAdmin(username)) throw new HttpError(404, 'Rota não encontrada.');
  };
  const admins = async () => (config.platformAdmins.length ? db.query<{ id: string }>('select id from users where username = any($1)', [config.platformAdmins]) : []);
  /** Contadores da equipe: `open` = aguardando a EQUIPE; `answered` = aguardando a PESSOA (não é pendência da equipe). */
  const counts = async () => {
    const [c] = await db.query<{ open: number; answered: number }>("select count(*) filter (where status = 'open')::int as open, count(*) filter (where status = 'answered')::int as answered from support_tickets");
    return c;
  };
  const notifyAdmins = async (ticketId?: string) => {
    const c = await counts();
    for (const a of await admins()) {
      rt.emitUser(a.id, 'support:count', c);
      if (ticketId) rt.emitUser(a.id, 'support:changed', { id: ticketId }); // o painel atualiza o chamado aberto, sem polling
    }
  };
  const ticket = async (id: string) => (await db.query<SupportTicket>(`${TICKET_SELECT} where t.id = $1`, [id]))[0];
  const body = z.string().trim().min(3, 'Escreva um pouco mais.').max(4000, 'Mensagem muito longa (até 4000 letras).');
  // id gerado pelo aparelho para cada mensagem: reenviar (duplo toque, rede lenta) NÃO duplica a mensagem
  const clientId = z.string().regex(/^[\w-]{8,64}$/).optional();
  const idOf = (req: { params: { id?: unknown } }) => {
    const id = String(req.params.id);
    if (!/^[\w-]{1,64}$/.test(id)) throw new HttpError(404, 'Chamado não encontrado.');
    return id;
  };
  /** O chamado é DESTA pessoa (dono)? Equipe que não é dona não age como "a pessoa". */
  const mine = async (req: { params: { id?: unknown }; user?: { id: string } }) => {
    const t = await ticket(idOf(req));
    if (!t || t.user.id !== req.user!.id) throw new HttpError(404, 'Chamado não encontrado.');
    return t;
  };
  const CLOSED = 'Este chamado está encerrado. Reabra para continuar a conversa.';

  /**
   * Grava UMA mensagem e muda o estado numa ÚNICA instrução SQL (atômica): se o chamado foi encerrado no meio do caminho, nada é gravado.
   * `mid` nulo = mensagem repetida (mesmo clientId): nada mais acontece (sem aviso duplicado).
   */
  async function post(t: { id: string }, o: { fromTeam: boolean; kind: 'message' | 'still_needs_help'; text: string; clientId?: string }) {
    const [res] = await db.query<{ ok: number; mid: string | null }>(
      `with t as (
         update support_tickets set status = $2, updated_at = now(), user_unread = $3::boolean where id = $1 and status <> 'closed' returning id
       ), m as (
         insert into support_messages (id, ticket_id, from_team, body, kind, client_id)
         select $4, t.id, $5::boolean, $6, $7, $8 from t
         on conflict (ticket_id, client_id) where client_id is not null do nothing returning id
       )
       select (select count(*) from t)::int as ok, (select id from m) as mid`,
      [t.id, o.fromTeam ? 'answered' : 'open', o.fromTeam, randomUUID(), o.fromTeam, o.text, o.kind, o.clientId ?? null],
    );
    if (!res.ok) throw new HttpError(409, CLOSED);
    return res.mid;
  }
  const afterUserMessage = async (t: { id: string }, mid: string | null, uid: string) => {
    if (mid) await notify({ type: 'support_user_reply', dedupeKey: `support-reply:${mid}`, entityType: 'support_ticket', entityId: t.id });
    rt.emitUser(uid, 'support:sync', { id: t.id }); // os OUTROS aparelhos da pessoa atualizam
    await notifyAdmins(t.id);
  };

  // ---------- quem pede ajuda ----------
  r.get(
    '/support',
    auth,
    wrap(async (req) => ({
      tickets: await db.query<SupportTicket>(`${TICKET_SELECT} where t.user_id = $1 order by t.updated_at desc limit 50`, [req.user!.id]),
    })),
  );

  r.post(
    '/support',
    auth,
    wrap(async (req) => {
      const uid = req.user!.id;
      limit(`support:${uid}`, 5, 24 * 60 * 60_000, 'Você já abriu vários chamados hoje. Responda num chamado aberto ou tente amanhã.');
      const b = parse(
        z.object({
          category: z.enum(CATEGORIES),
          subject: z.string().trim().min(3, 'Dê um título curto.').max(100, 'Título muito longo.'),
          message: body,
          // informações técnicas que a pessoa aceitou mandar (navegador, versão do app)
          device: z.string().max(300).optional(),
          // "Relatar problema da call": só números (a pessoa vê tudo antes de mandar)
          diagnostics: z.record(z.string(), z.unknown()).optional(),
        }),
        req.body,
      );
      const diagnostics = b.diagnostics ? JSON.stringify(b.diagnostics) : null;
      if (diagnostics && diagnostics.length > 64_000) throw new HttpError(413, 'Diagnóstico grande demais.');
      const id = randomUUID();
      await db.query('insert into support_tickets (id, user_id, category, subject, diagnostics) values ($1, $2, $3, $4, $5)', [
        id,
        uid,
        b.category,
        b.subject,
        diagnostics,
      ]);
      const text = b.device ? `${b.message}\n\n— Aparelho: ${b.device}` : b.message;
      await db.query('insert into support_messages (id, ticket_id, from_team, body) values ($1, $2, false, $3)', [randomUUID(), id, text]);
      await notify({ type: 'support_new', dedupeKey: `support-new:${id}`, entityType: 'support_ticket', entityId: id });
      await notifyAdmins(id);
      return { ticket: await ticket(id) };
    }),
  );

  /** Mensagem na conversa. Pessoa → volta para a fila da equipe; equipe → aguarda a pessoa. Chamado encerrado: só reabrindo (409). */
  r.post(
    '/support/:id/messages',
    auth,
    wrap(async (req) => {
      const me = req.user!;
      limit(`support-msg:${me.id}`, 30, 60 * 60_000, 'Muitas mensagens seguidas. Espere um pouco.');
      const t = await ticket(idOf(req));
      const admin = isPlatformAdmin(me.username);
      if (!t || (t.user.id !== me.id && !admin)) throw new HttpError(404, 'Chamado não encontrado.');
      const { message, clientId: cid } = parse(z.object({ message: body, clientId }), req.body);
      const fromTeam = admin && t.user.id !== me.id;
      const mid = await post(t, { fromTeam, kind: 'message', text: message, clientId: cid });
      if (mid && fromTeam) {
        // a resposta da equipe avisa a pessoa (app, celular e e-mail), SEM o conteúdo do chamado nos avisos externos
        rt.emitUser(t.user.id, 'support:update', { id: t.id });
        await sendPush(db, [t.user.id], { title: 'Suporte do Resenha respondeu', body: 'Você tem uma resposta nova no seu chamado.', tag: `support:${t.id}`, sid: t.id }, { onlyAway: rt });
        // Android nativo (N4.2): mesmo texto genérico e só o id do chamado; só sai com o FCM real ligado (motor + flag + credenciais)
        await getEngine()?.deliverDirectFcm(t.user.id, { title: 'Suporte do Resenha respondeu', body: 'Você tem uma resposta nova no seu chamado.', tag: `support:${t.id}`, kind: 'support', sid: t.id, priority: 2 });
        await alertUser(db, t.user.id, 'O suporte do Resenha respondeu', [
          'A equipe respondeu o seu chamado de suporte.',
          'Para ler e responder, abra o Resenha e clique na boia 🛟 (Suporte), no pé da coluna de servidores, à esquerda. Ela fica com um número enquanto tiver resposta nova.',
        ], '');
      }
      if (!fromTeam) await afterUserMessage(t, mid, me.id);
      else await notifyAdmins(t.id);
      return { ticket: await ticket(t.id) };
    }),
  );

  /** "Ainda preciso de ajuda": a pessoa explica o que não funcionou e o chamado volta para a fila da equipe. */
  r.post(
    '/support/:id/need-help',
    auth,
    wrap(async (req) => {
      const me = req.user!;
      limit(`support-msg:${me.id}`, 30, 60 * 60_000, 'Muitas mensagens seguidas. Espere um pouco.');
      const t = await mine(req);
      const { message, clientId: cid } = parse(z.object({ message: body, clientId }), req.body);
      const mid = await post(t, { fromTeam: false, kind: 'still_needs_help', text: message, clientId: cid });
      await afterUserMessage(t, mid, me.id);
      return { ticket: await ticket(t.id) };
    }),
  );

  /**
   * "Funcionou!": a pessoa confirma a solução e o chamado é ENCERRADO (encerramento efetivo, `closed_by = 'user'`). Diferente de uma
   * simples resposta da equipe (que só deixa o chamado aguardando a pessoa). Repetir não faz nada.
   */
  r.post(
    '/support/:id/resolve',
    auth,
    wrap(async (req) => {
      const t = await mine(req);
      await closeTicket(t.id, 'user');
      rt.emitUser(t.user.id, 'support:sync', { id: t.id });
      await notifyAdmins(t.id);
      return { ticket: await ticket(t.id) };
    }),
  );

  /** Encerra (atômico) e registra o evento na conversa; só de chamado ainda aberto ou respondido. */
  async function closeTicket(id: string, by: 'user' | 'team') {
    await db.query(
      `with t as (
         update support_tickets set status = 'closed', closed_by = $2, closed_at = now(), updated_at = now(), user_unread = false
         where id = $1 and status <> 'closed' returning id
       )
       insert into support_messages (id, ticket_id, from_team, body, kind)
       select $3, t.id, $4::boolean, $5, $6 from t`,
      [id, by, randomUUID(), by === 'team', by === 'team' ? 'A equipe encerrou este chamado.' : 'Funcionou! Problema resolvido.', by === 'team' ? 'closed_by_team' : 'solved'],
    );
  }

  /** Reabrir o PRÓPRIO chamado encerrado: ação explícita, com explicação, no máximo 3 vezes e até 30 dias depois de encerrar. */
  r.post(
    '/support/:id/reopen',
    auth,
    wrap(async (req) => {
      const me = req.user!;
      limit(`support-reopen:${me.id}`, 8, 24 * 60 * 60_000, 'Você reabriu chamados demais hoje. Tente amanhã ou abra um novo.');
      const t = await mine(req);
      const { message, clientId: cid } = parse(z.object({ message: body, clientId }), req.body);
      const [res] = await db.query<{ ok: number; mid: string | null }>(
        `with t as (
           update support_tickets set status = 'open', closed_by = null, closed_at = null, reopen_count = reopen_count + 1, updated_at = now(), user_unread = false
           where id = $1 and status = 'closed' and reopen_count < $2::int and closed_at > now() - make_interval(days => $3::int) returning id
         ), m as (
           insert into support_messages (id, ticket_id, from_team, body, kind, client_id)
           select $4, t.id, false, $5, 'reopened', $6 from t
           on conflict (ticket_id, client_id) where client_id is not null do nothing returning id
         )
         select (select count(*) from t)::int as ok, (select id from m) as mid`,
        [t.id, MAX_REOPENS, REOPEN_DAYS, randomUUID(), message, cid ?? null],
      );
      if (!res.ok) {
        if (t.status !== 'closed') throw new HttpError(409, 'Este chamado não está encerrado.');
        throw new HttpError(409, `Este chamado não pode mais ser reaberto (no máximo ${MAX_REOPENS} vezes e até ${REOPEN_DAYS} dias depois de encerrar). Abra um novo chamado.`);
      }
      await afterUserMessage(t, res.mid, me.id);
      return { ticket: await ticket(t.id) };
    }),
  );

  /** A pessoa leu a resposta (tira o aviso de "nova resposta"). */
  r.post(
    '/support/:id/read',
    auth,
    wrap(async (req) => {
      await db.query('update support_tickets set user_unread = false where id = $1 and user_id = $2', [String(req.params.id), req.user!.id]);
    }),
  );

  /** Encerrar (compatível): a pessoa dona = "Funcionou!"; a equipe encerra com o aviso registrado na conversa. */
  r.post(
    '/support/:id/close',
    auth,
    wrap(async (req) => {
      const me = req.user!;
      const t = await ticket(idOf(req));
      const admin = isPlatformAdmin(me.username);
      if (!t || (t.user.id !== me.id && !admin)) throw new HttpError(404, 'Chamado não encontrado.');
      const byTeam = admin && t.user.id !== me.id;
      await closeTicket(t.id, byTeam ? 'team' : 'user');
      rt.emitUser(t.user.id, 'support:sync', { id: t.id });
      await notifyAdmins(t.id);
      return { ticket: await ticket(t.id) };
    }),
  );

  // ---------- equipe ----------
  r.get(
    '/admin/support',
    auth,
    wrap(async (req) => {
      requireAdmin(req.user!.username);
      const { status } = parse(z.object({ status: z.enum(['open', 'answered', 'closed', 'all']).default('open') }), req.query);
      return {
        tickets: await db.query<SupportTicket>(
          `${TICKET_SELECT} where ($1 = 'all' or t.status = $1) order by ${status === 'open' ? 't.updated_at asc' : 't.updated_at desc'} limit 100`,
          [status],
        ),
      };
    }),
  );

  r.get(
    '/admin/support/count',
    auth,
    wrap(async (req) => {
      requireAdmin(req.user!.username);
      return counts();
    }),
  );

  /** Um chamado só (acesso direto vindo do Founder Center ou de uma notificação). */
  r.get(
    '/admin/support/:id',
    auth,
    wrap(async (req) => {
      requireAdmin(req.user!.username);
      const t = await ticket(idOf(req));
      if (!t) throw new HttpError(404, 'Chamado não encontrado.');
      return { ticket: t };
    }),
  );
}
