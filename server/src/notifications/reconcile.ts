import type { Db } from '../db.ts';
import type { PublishInput } from './engine.ts';
import type { NotificationPriority } from '../../../shared/notifications.ts';

/**
 * Reconciliação: rede de segurança para a consistência entre o FATO de negócio e o AVISO.
 *
 * Por que existe: o fato (chamado, denúncia, cadastro...) é gravado ANTES do aviso, em instruções separadas (o banco não tem transação
 * entre as duas coisas). Se o processo cair ou o banco falhar entre as duas, o fato existe e o aviso não. A reconciliação procura, nas
 * últimas horas, fatos que deveriam ter aviso e NÃO têm (anti-join pela chave de deduplicação) e publica o que faltou, com a MESMA
 * chave que o produtor usaria. Rodar de novo é inofensivo (idempotente: a chave única impede duplicar).
 *
 * Limites honestos:
 *  - só olha fatos criados depois de o motor ter sido ligado pela 1ª vez (nunca inunda a equipe com histórico antigo);
 *  - não cobre fatos que não ficam gravados no banco: "e-mail falhando" (contagem em memória) e "capacidade" (leitura do momento);
 *  - não recupera avisos de fatos que já foram resolvidos (chamado respondido, denúncia resolvida): o estado de negócio manda.
 */
export type ReconcilePublish = (input: PublishInput) => Promise<{ created: number; duplicate: boolean } | null>;

const MAX_PER_SOURCE = 200;

interface Row {
  id: string;
  key: string;
  priority?: NotificationPriority;
}

export interface ReconcileResult {
  checked: number;
  published: number;
  bySource: Record<string, number>;
  /** fonte -> classe do erro (uma fonte que falha não impede as outras de serem conferidas) */
  errors: Record<string, string>;
}

export async function reconcileEvents(db: Db, publish: ReconcilePublish, sinceMs: number): Promise<ReconcileResult> {
  const since = new Date(sinceMs).toISOString();
  const missing = (key: string) => `not exists (select 1 from notification_events e where e.dedupe_key = ${key})`;
  const sources: { source: string; type: PublishInput['type']; entityType: string; sql: string }[] = [
    {
      source: 'support_new',
      type: 'support_new',
      entityType: 'support_ticket',
      sql: `select t.id, 'support-new:' || t.id as key from support_tickets t where t.status = 'open' and t.created_at >= $1::timestamptz and ${missing(`'support-new:' || t.id`)} order by t.created_at limit ${MAX_PER_SOURCE}`,
    },
    {
      // resposta da PESSOA (não a primeira mensagem do chamado e não a da equipe), só se o chamado continua aguardando a equipe
      source: 'support_user_reply',
      type: 'support_user_reply',
      entityType: 'support_ticket',
      sql: `select t.id, 'support-reply:' || m.id as key from support_messages m join support_tickets t on t.id = m.ticket_id
            where not m.from_team and t.status = 'open' and m.created_at >= $1::timestamptz
              and exists (select 1 from support_messages f where f.ticket_id = m.ticket_id and (f.created_at, f.id) < (m.created_at, m.id))
              and ${missing(`'support-reply:' || m.id`)} order by m.created_at limit ${MAX_PER_SOURCE}`,
    },
    {
      source: 'report_new',
      type: 'report_new',
      entityType: 'report',
      sql: `select r.id, 'report-new:' || r.id as key, case when r.reason in ('minors', 'selfharm') then 1 else 2 end as priority from reports r
            where r.status = 'open' and r.created_at >= $1::timestamptz and ${missing(`'report-new:' || r.id`)} order by r.created_at limit ${MAX_PER_SOURCE}`,
    },
    {
      // mesma chave do produtor (apoio.ts): usuário + instante do "já fiz o Pix"
      source: 'apoio_pending',
      type: 'apoio_pending',
      entityType: 'supporter',
      sql: `select s.user_id as id, 'apoio-pending:' || s.user_id || ':' || (extract(epoch from s.claimed_at) * 1000000)::bigint as key from supporters s
            where s.status = 'pending' and s.claimed_at >= $1::timestamptz and ${missing(`'apoio-pending:' || s.user_id || ':' || (extract(epoch from s.claimed_at) * 1000000)::bigint`)} order by s.claimed_at limit ${MAX_PER_SOURCE}`,
    },
    {
      source: 'signup_new',
      type: 'signup_new',
      entityType: 'user',
      sql: `select u.id, 'signup-new:' || u.id as key from users u where not u.is_bot and u.created_at >= $1::timestamptz and ${missing(`'signup-new:' || u.id`)} order by u.created_at limit ${MAX_PER_SOURCE}`,
    },
    {
      source: 'waitlist_new',
      type: 'waitlist_new',
      entityType: 'waitlist',
      sql: `select w.id, 'waitlist-new:' || w.id as key from waitlist w where w.created_at >= $1::timestamptz and ${missing(`'waitlist-new:' || w.id`)} order by w.created_at limit ${MAX_PER_SOURCE}`,
    },
    {
      source: 'backup_failed',
      type: 'backup_failed',
      entityType: 'backup',
      sql: `select b.id, 'backup-failed:' || b.id as key from backups b where b.ok = false and b.finished_at >= $1::timestamptz and ${missing(`'backup-failed:' || b.id`)} order by b.finished_at limit ${MAX_PER_SOURCE}`,
    },
  ];
  const out: ReconcileResult = { checked: 0, published: 0, bySource: {}, errors: {} };
  for (const s of sources) {
    let rows: Row[];
    try {
      rows = await db.query<Row>(s.sql, [since]);
    } catch (e) {
      out.errors[s.source] = String((e as { code?: string })?.code ?? (e as Error)?.message ?? 'erro').slice(0, 40);
      continue;
    }
    out.checked += rows.length;
    for (const r of rows) {
      const res = await publish({ type: s.type, dedupeKey: r.key, entityType: s.entityType, entityId: r.id, ...(r.priority ? { priority: r.priority } : {}) });
      if (res && res.created > 0) {
        out.published++;
        out.bySource[s.source] = (out.bySource[s.source] ?? 0) + 1;
      }
    }
  }
  return out;
}
