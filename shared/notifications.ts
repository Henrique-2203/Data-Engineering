/**
 * Notification Engine: contratos compartilhados entre servidor e cliente (listas FECHADAS e formatos de dados).
 * A interface completa vem na fase N2; aqui ficam só os contratos.
 */

/** P0 crítico · P1 urgente · P2 pendência · P3 informativo · P4 concluído (docs/NOTIFICATION-ENGINE.md) */
export type NotificationPriority = 0 | 1 | 2 | 3 | 4;
export const PRIORITY_NAME = { 0: 'critical', 1: 'urgent', 2: 'attention', 3: 'info', 4: 'done' } as const;
/** Cores aprovadas do Founder Center V2 (docs/FOUNDER-CENTER-DESIGN.md) */
export const PRIORITY_COLOR: Record<NotificationPriority, string> = { 0: '#f16a77', 1: '#f4a259', 2: '#e7be63', 3: '#83a9ee', 4: '#3ddc97' };

export type NotificationScope = 'admin' | 'personal';

/** Categorias com entrega configurável pelo fundador (admin) e as reservadas para a fase N5 (pessoais). */
export const ADMIN_CATEGORIES = ['security', 'infra', 'reports', 'support', 'apoio', 'signups', 'waitlist', 'stream_health', 'backups', 'daily'] as const;
export const PERSONAL_CATEGORIES = ['messages', 'mentions', 'calls', 'friends', 'invites', 'replies', 'favorites', 'streams'] as const;
export type AdminCategory = (typeof ADMIN_CATEGORIES)[number];
export type PersonalCategory = (typeof PERSONAL_CATEGORIES)[number];
export type NotificationCategory = AdminCategory | PersonalCategory;

/** imediato · resumo (sem aviso imediato; entra no Resenha Daily da fase N6) · só na central · desligado (quando permitido) */
export const DELIVERY_MODES = ['immediate', 'digest', 'center', 'off'] as const;
export type DeliveryMode = (typeof DELIVERY_MODES)[number];
/** Segurança e infraestrutura nunca podem ser desligadas nem ir para resumo. */
export const LOCKED_CATEGORIES: readonly NotificationCategory[] = ['security', 'infra'];

/**
 * Destinos internos permitidos (lista fechada). Nunca uma URL: o cliente decide a rota a partir destes nomes
 * e só então carrega os detalhes, já autenticado e autorizado.
 */
export const NOTIFICATION_TARGETS = ['admin:support', 'admin:reports', 'admin:apoio', 'admin:waitlist', 'admin:users', 'admin:system', 'admin:health', 'admin:backups', 'center'] as const;
export type NotificationTarget = (typeof NOTIFICATION_TARGETS)[number];

/** Uma notificação como a API devolve (o servidor só guarda textos genéricos, sem dados de terceiros). */
export interface NotificationItem {
  id: string;
  scope: NotificationScope;
  category: NotificationCategory;
  priority: NotificationPriority;
  title: string;
  body: string;
  target: NotificationTarget;
  /** id seguro da entidade (chamado, denúncia...), para abrir o detalhe depois de autorizar; null se não houver */
  entityId: string | null;
  groupKey: string | null;
  /** estado de LEITURA (separado de prioridade e do estado operacional do incidente) */
  read: boolean;
  createdAt: string;
  readAt: string | null;
  expiresAt: string | null;
}

export interface NotificationPage {
  items: NotificationItem[];
  /** cursor para a próxima página (mais antigas); null = acabou */
  nextCursor: string | null;
  /**
   * cursor do item MAIS NOVO desta página. Guarde o maior que já viu: depois de uma reconexão, GET /notifications?after=<este cursor>
   * devolve só o que chegou enquanto o cliente estava offline (o Socket.IO nunca é a única fonte da verdade).
   */
  newestCursor: string | null;
  unread: number;
}

export interface NotificationPreference {
  category: NotificationCategory;
  mode: DeliveryMode;
  /** modos que esta categoria aceita */
  allowed: DeliveryMode[];
}

/** Evento de Socket.IO ao receber uma notificação: o cliente recupera o resto pela API (a fonte da verdade é o servidor). */
export interface NotificationSocketEvent {
  id: string;
  scope: NotificationScope;
  category: NotificationCategory;
  priority: NotificationPriority;
  title: string;
  body: string;
  target: NotificationTarget;
  createdAt: string;
  unread: number;
}
