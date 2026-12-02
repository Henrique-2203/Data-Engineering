import { randomUUID } from 'node:crypto';
import type { Router } from 'express';
import webpush from 'web-push';
import { z } from 'zod';
import type { Db } from './db.ts';
import type { requireAuth } from './auth.ts';
import { HttpError, parse, wrap } from './http.ts';
import { limit } from './security.ts';
import { deviceLabel } from './auth.ts';
import type { DeviceAdapter, DeviceChannel, DeviceDelivery, DeviceMessage, DeviceRow } from './notifications/adapters.ts';

/**
 * Notificações no celular / com o site fechado (Web Push). O texto vai criptografado até o
 * aparelho: o serviço de push (Google, Mozilla, Apple, Microsoft) só entrega, não consegue ler.
 * As chaves VAPID são geradas uma vez e guardadas no banco (ou vêm de VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY).
 */

// o servidor só manda requisições para serviços de push conhecidos (evita usar o Resenha para acessar outros endereços)
const PUSH_HOSTS = [/(^|\.)fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/, /(^|\.)push\.apple\.com$/];
export const allowedPushEndpoint = (endpoint: string) => {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && !u.port && PUSH_HOSTS.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
};

let keys: { publicKey: string; privateKey: string } | null = null;
/** em testes: guarda o que seria enviado em vez de mandar */
const testOutbox: { userId: string; payload: PushPayload }[] = [];
/** modo de laboratório/testes (PUSH_TEST_OUTBOX=1): nada sai de verdade e o resultado é marcado como SIMULADO */
export const pushSimulated = () => process.env.PUSH_TEST_OUTBOX === '1';
export const recordPushOutbox = (userId: string, payload: PushPayload) => void testOutbox.push({ userId, payload });

async function vapid(db: Db) {
  if (keys) return keys;
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    keys = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  } else {
    const fresh = webpush.generateVAPIDKeys();
    await db.query('insert into server_secrets (name, value) values ($1, $2) on conflict (name) do nothing', ['vapid', JSON.stringify(fresh)]);
    const [row] = await db.query<{ value: string }>('select value from server_secrets where name = $1', ['vapid']);
    keys = JSON.parse(row.value);
  }
  const contact = process.env.VAPID_SUBJECT || `mailto:${process.env.PRIVACY_CONTACT || 'resenha.brasilgames@gmail.com'}`;
  webpush.setVapidDetails(contact, keys!.publicKey, keys!.privateKey);
  return keys!;
}

export interface PushPayload {
  title: string;
  body: string;
  channelId?: string | null;
  guildId?: string | null;
  tag?: string;
  kind?: 'test' | 'engine';
  /** Notification Engine: id da notificação (o service worker abre /app?n=<id>; nunca uma URL) e prioridade */
  nid?: string;
  priority?: number;
  /** suporte: id do chamado (o service worker abre /app?suporte=<id>; nunca uma URL) */
  sid?: string;
  /** teste de instalação: id da instalação e do recibo (o service worker confirma que mostrou) */
  did?: string;
  rid?: string;
}

export interface PushSub {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** Resultado de uma rodada de envio: aceito pelo provedor NÃO quer dizer que a pessoa viu. */
export interface PushOutcome {
  total: number;
  accepted: number;
  /** falhas que valem nova tentativa (rede, 5xx, 429) */
  temporary: number;
  /** inscrições encerradas pelo aparelho/provedor (404/410) ou recusadas (4xx): não adianta repetir */
  permanent: number;
  /** o resultado de CADA inscrição (id interno; nunca endpoint nem chaves), para o motor não reenviar a quem já aceitou */
  results: { id: string; result: 'accepted' | 'temporary' | 'permanent' }[];
}

/** Inscrições Web Push ATIVAS (instalações expiradas não recebem; a linha some junto com a sessão, por FK). */
export const loadSubscriptions = (db: Db, userIds: string[]) =>
  db.query<PushSub>("select id, user_id, endpoint, p256dh, auth from push_subscriptions where user_id = any($1) and state = 'active' and channel = 'webpush'", [userIds]);

/** Instalações ATIVAS de todos os canais (a credencial vem junto, só para o adaptador usar). */
export const loadDevices = (db: Db, userIds: string[]) =>
  db.query<DeviceRow>(
    "select id, user_id, install_id, platform, channel, endpoint, p256dh, auth, name, bind_id from push_subscriptions where user_id = any($1) and state = 'active' order by created_at",
    [userIds],
  );

/** Adaptador do canal Web Push (o único real hoje): entrega pelo serviço de push do navegador, com os controles por inscrição de sempre. */
export function createWebPushAdapter(db: Db, send: typeof sendToSubscriptions = sendToSubscriptions): DeviceAdapter {
  return {
    channel: 'webpush',
    implemented: true,
    simulated: false,
    async send(_db: Db, devices: DeviceRow[], msg: DeviceMessage): Promise<DeviceDelivery[]> {
      const subs = devices.filter((d) => d.p256dh && d.auth).map((d) => ({ id: d.id, user_id: d.user_id, endpoint: d.endpoint, p256dh: d.p256dh!, auth: d.auth! }));
      const out = await send(db, subs, msg as PushPayload);
      // remetente sem resultado por inscrição (simulado/antigo): usa os totais, sem inventar quem foi quem
      const results = out.results?.length ? out.results : subs.map((s, i) => ({ id: s.id, result: i < out.accepted ? ('accepted' as const) : i < out.accepted + out.temporary ? ('temporary' as const) : ('permanent' as const) }));
      const byId = new Map(results.map((r) => [r.id, r.result]));
      return devices.map((d) => {
        const r = byId.get(d.id);
        return r ? { id: d.id, result: r } : { id: d.id, result: 'permanent' as const, detail: 'sem chaves' };
      });
    },
  };
}

/** Manda para as inscrições dadas e atualiza/limpa as inscrições (mesmas regras de sempre). */
export async function sendToSubscriptions(db: Db, subs: PushSub[], payload: PushPayload): Promise<PushOutcome> {
  const out: PushOutcome = { total: subs.length, accepted: 0, temporary: 0, permanent: 0, results: [] };
  if (!subs.length) return out;
  await vapid(db);
  const body = JSON.stringify({ ...payload, title: payload.title.slice(0, 120), body: payload.body.slice(0, 240) });
  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, { TTL: 6 * 3600, urgency: 'high', timeout: 10_000 });
        out.accepted++;
        out.results.push({ id: s.id, result: 'accepted' });
        await db.query("update push_subscriptions set last_used_at = now(), failures = 0, last_attempt_at = now(), last_result = 'accepted', last_detail = null where id = $1", [s.id]);
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        // inscrição cancelada no aparelho: fica "expirada" (não recebe mais; a pessoa vê e o aparelho se reinscreve ao abrir o app)
        if (status === 404 || status === 410) {
          out.permanent++;
          out.results.push({ id: s.id, result: 'permanent' });
          await db.query("update push_subscriptions set state = 'expired', expired_at = now(), last_attempt_at = now(), last_result = 'permanent', last_detail = 'inscrição encerrada pelo aparelho ou provedor' where id = $1", [s.id]);
        } else {
          // 4xx (menos 429) é recusa do provedor; o resto (rede, 5xx, 429) vale tentar de novo
          if (typeof status === 'number' && status >= 400 && status < 500 && status !== 429) {
            out.permanent++;
            out.results.push({ id: s.id, result: 'permanent' });
          } else {
            out.temporary++;
            out.results.push({ id: s.id, result: 'temporary' });
          }
          const permanent = typeof status === 'number' && status >= 400 && status < 500 && status !== 429;
          await db.query("update push_subscriptions set failures = failures + 1, last_attempt_at = now(), last_result = $2, last_detail = $3 where id = $1", [s.id, permanent ? 'permanent' : 'temporary', permanent ? 'recusada pelo provedor' : 'falha temporária']);
        }
      }
    }),
  );
  // aparelhos que falham sempre (sem internet há muito tempo, app desinstalado...)
  await db.query("update push_subscriptions set state = 'expired', expired_at = now() where failures >= 20 and state = 'active'");
  return out;
}

/**
 * Manda a notificação para os aparelhos inscritos destas pessoas.
 * `onlyAway`: pula quem está com o Resenha aberto e visível em algum aparelho (lá a página já avisa).
 */
export async function sendPush(db: Db, userIds: string[], payload: PushPayload, opts: { onlyAway?: { isActive(userId: string): boolean } } = {}) {
  const targets = [...new Set(userIds)].filter((id) => !opts.onlyAway?.isActive(id));
  if (!targets.length) return 0;
  const subs = await loadSubscriptions(db, targets);
  if (!subs.length) return 0;
  if (process.env.PUSH_TEST_OUTBOX === '1') {
    for (const s of subs) testOutbox.push({ userId: s.user_id, payload });
    return subs.length;
  }
  return (await sendToSubscriptions(db, subs, payload)).accepted;
}

export function registerPushRoutes(r: Router, db: Db, auth: ReturnType<typeof requireAuth>) {
  r.get(
    '/push/key',
    auth,
    wrap(async () => ({ key: (await vapid(db)).publicKey })),
  );

  /**
   * Registra/renova a instalação DESTA sessão. Compatível com clientes antigos (só endpoint e chaves). Segurança:
   *  - a conta vem da SESSÃO (req.user), nunca do corpo; o installId é só um nome aleatório que o app criou;
   *  - o mesmo endpoint (segredo do navegador) em outra conta TRANSFERE a instalação para quem está logado agora (troca de conta);
   *  - installId igual em OUTRA conta nunca transfere nada (só vale dentro da própria conta: renovação do endpoint).
   */
  r.post(
    '/push/subscribe',
    auth,
    wrap(async (req) => {
      const uid = req.user!.id;
      limit(`push-sub:${uid}`, 20, 60 * 60_000);
      const body = parse(
        z.object({
          endpoint: z.string().url().max(1000),
          keys: z.object({ p256dh: z.string().min(20).max(200), auth: z.string().min(8).max(100) }),
          installId: z.string().regex(/^[\w-]{8,64}$/).optional(),
          name: z.string().trim().min(1).max(40).optional(),
          platform: z.enum(['web', 'android', 'windows', 'ios', 'unknown']).optional(),
          permission: z.enum(['granted', 'denied', 'default']).optional(),
        }),
        req.body,
      );
      if (!allowedPushEndpoint(body.endpoint)) throw new HttpError(400, 'Serviço de notificação não suportado.');
      const name = body.name ?? deviceLabel(req.headers['user-agent'] as string | undefined).slice(0, 40);
      const session = req.sessionHash ?? null;
      // 1) o mesmo endpoint: é a mesma instalação (a conta pode ter mudado)
      let [row] = await db.query<{ id: string }>('select id from push_subscriptions where endpoint = $1', [body.endpoint]);
      // 2) renovação: mesma conta e mesmo installId com endpoint novo
      if (!row && body.installId) [row] = await db.query<{ id: string }>('select id from push_subscriptions where user_id = $1 and install_id = $2', [uid, body.installId]);
      if (row) {
        // se a conta já tem OUTRA linha com este installId (troca de conta de volta), ela é a velha: sai para não duplicar
        if (body.installId) await db.query('delete from push_subscriptions where user_id = $1 and install_id = $2 and id <> $3', [uid, body.installId, row.id]);
        await db.query(
          `update push_subscriptions set user_id = $2, endpoint = $3, p256dh = $4, auth = $5, install_id = coalesce($6, install_id), platform = coalesce($7, platform),
             permission = coalesce($8, permission), name = coalesce(name, $9), state = 'active', expired_at = null, failures = 0, session_hash = $10, last_seen_at = now(), last_used_at = now()
           where id = $1`,
          [row.id, uid, body.endpoint, body.keys.p256dh, body.keys.auth, body.installId ?? null, body.platform ?? null, body.permission ?? 'granted', name, session],
        );
        return { ok: true, deviceId: row.id };
      }
      const [{ n }] = await db.query<{ n: number }>('select count(*)::int as n from push_subscriptions where user_id = $1', [uid]);
      if (n >= 10) await db.query('delete from push_subscriptions where id = (select id from push_subscriptions where user_id = $1 order by last_seen_at limit 1)', [uid]);
      const id = randomUUID();
      await db.query(
        `insert into push_subscriptions (id, user_id, endpoint, p256dh, auth, install_id, platform, channel, name, permission, session_hash)
         values ($1, $2, $3, $4, $5, $6, $7, 'webpush', $8, $9, $10)`,
        [id, uid, body.endpoint, body.keys.p256dh, body.keys.auth, body.installId ?? null, body.platform ?? 'web', name, body.permission ?? 'granted', session],
      );
      return { ok: true, deviceId: id };
    }),
  );

  /** Sair deste aparelho: remove a instalação (por endpoint ou pelo installId, sempre dentro da própria conta). */
  r.post(
    '/push/unsubscribe',
    auth,
    wrap(async (req) => {
      const { endpoint, installId } = parse(z.object({ endpoint: z.string().max(1000).optional(), installId: z.string().regex(/^[\w-]{8,64}$/).optional() }), req.body);
      if (endpoint) await db.query('delete from push_subscriptions where endpoint = $1 and user_id = $2', [endpoint, req.user!.id]);
      if (installId) await db.query('delete from push_subscriptions where install_id = $1 and user_id = $2', [installId, req.user!.id]);
    }),
  );

  r.post(
    '/push/test',
    auth,
    wrap(async (req) => {
      limit(`push-test:${req.user!.id}`, 5, 10 * 60_000, 'Espere um pouco para testar de novo.');
      const sent = await sendPush(db, [req.user!.id], { title: 'Resenha', body: 'Notificações ligadas! É assim que elas vão aparecer.', kind: 'test', tag: 'test' });
      if (!sent) throw new HttpError(400, 'Nenhum aparelho recebeu. Desligue e ligue as notificações de novo.');
      return { sent };
    }),
  );

  if (process.env.PUSH_TEST_OUTBOX === '1') {
    r.get('/push/test-outbox', (_req, res) => {
      res.json({ items: testOutbox });
    });
  }
}
