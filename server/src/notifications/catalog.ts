import type { NotificationCategory, NotificationPriority, NotificationScope, NotificationTarget } from '../../../shared/notifications.ts';

/**
 * Catálogo FECHADO de tipos de evento. Cada tipo define categoria, prioridade-base, destino interno e o texto, que é
 * SEMPRE genérico: nada de assunto de chamado, detalhes de denúncia, nomes, e-mails, IPs ou valores. Os detalhes só
 * aparecem dentro do app, depois de autenticar e autorizar. Quem publica só escolhe o tipo (e, onde permitido,
 * a gravidade); nunca escreve o texto.
 */
export interface EventType {
  category: NotificationCategory;
  scope: NotificationScope;
  /** prioridade-base */
  priority: NotificationPriority;
  title: string;
  body: string;
  target: NotificationTarget;
  /** dias até a notificação sair da central */
  keepDays: number;
  /** agrupa notificações parecidas: só a primeira de cada janela gera aviso imediato (as outras ficam na central) */
  group?: { key: string; windowMin: number };
  /** o publicador pode subir/baixar a prioridade dentro destes limites (ex.: denúncia grave) */
  priorityRange?: [NotificationPriority, NotificationPriority];
}

export const EVENT_TYPES = {
  // ---- suporte ----
  support_new: { category: 'support', scope: 'admin', priority: 2, title: 'Novo chamado de suporte', body: 'Um chamado aguarda a equipe.', target: 'admin:support', keepDays: 30, group: { key: 'support', windowMin: 10 } },
  support_user_reply: { category: 'support', scope: 'admin', priority: 2, title: 'Nova resposta em um chamado', body: 'Uma pessoa respondeu a um chamado de suporte.', target: 'admin:support', keepDays: 30, group: { key: 'support', windowMin: 10 } },
  // ---- denúncias: a base é P2; só assuntos graves (definidos pelo servidor) sobem para P1. Nunca P0 automático. ----
  report_new: { category: 'reports', scope: 'admin', priority: 2, title: 'Nova ocorrência', body: 'Uma nova ocorrência aguarda análise da equipe.', target: 'admin:reports', keepDays: 30, priorityRange: [1, 2] },
  // ---- apoio: confirmação continua no fluxo manual existente; aqui é só o aviso de pendência (sem valores) ----
  apoio_pending: { category: 'apoio', scope: 'admin', priority: 2, title: 'Apoio aguardando confirmação', body: 'Um apoio aguarda a conferência da equipe.', target: 'admin:apoio', keepDays: 30 },
  // ---- crescimento ----
  signup_new: { category: 'signups', scope: 'admin', priority: 3, title: 'Nova conta criada', body: 'Uma nova conta entrou no Resenha.', target: 'admin:users', keepDays: 14, group: { key: 'signups', windowMin: 60 } },
  waitlist_new: { category: 'waitlist', scope: 'admin', priority: 3, title: 'Novo nome na lista de espera', body: 'Alguém entrou na lista de espera.', target: 'admin:waitlist', keepDays: 14, group: { key: 'waitlist', windowMin: 60 } },
  // ---- infraestrutura ----
  email_failing: { category: 'infra', scope: 'admin', priority: 1, title: 'Envio de e-mails falhando', body: 'O envio de e-mails falhou várias vezes seguidas.', target: 'admin:system', keepDays: 30 },
  capacity_warning: { category: 'infra', scope: 'admin', priority: 2, title: 'Perto do limite do plano', body: 'Um limite do plano passou de 80%.', target: 'admin:system', keepDays: 30 },
  // ---- operações (N3): único produtor de P0, só com evidência objetiva (docs/NOTIFICATION-ENGINE.md §15) ----
  ops_critical: { category: 'infra', scope: 'admin', priority: 0, title: 'Incidente crítico detectado', body: 'Um monitor detectou um problema crítico. Abra o Founder Center.', target: 'center', keepDays: 30 },
  backup_failed: { category: 'backups', scope: 'admin', priority: 1, title: 'Falha no backup', body: 'O último backup não foi concluído.', target: 'admin:backups', keepDays: 30 },
  backup_ok: { category: 'backups', scope: 'admin', priority: 4, title: 'Backup concluído', body: 'O backup foi concluído e conferido.', target: 'admin:backups', keepDays: 14 },
  // ---- somente testes (o endpoint de teste é bloqueado em produção) ----
  test_event: { category: 'infra', scope: 'admin', priority: 3, title: 'Notificação de teste', body: 'Este é um teste do motor de notificações.', target: 'admin:system', keepDays: 1, priorityRange: [0, 4] },
} as const satisfies Record<string, EventType>;

export type EventTypeName = keyof typeof EVENT_TYPES;
export const isEventType = (t: string): t is EventTypeName => Object.hasOwn(EVENT_TYPES, t);

/** Quanto tempo uma ENTREGA (push) ainda vale a pena depois da criação, por prioridade. */
export const DELIVERY_TTL_MS: Record<NotificationPriority, number> = { 0: 24 * 3600_000, 1: 24 * 3600_000, 2: 12 * 3600_000, 3: 6 * 3600_000, 4: 0 };
