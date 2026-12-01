import { api } from './api';
import type { DeliveryMode, NotificationCategory, NotificationItem, NotificationPage, NotificationPriority, NotificationPreference, NotificationScope, ReadChangesPage } from '../../../shared/notifications';

/**
 * Cliente tipado da API de notificações (docs/NOTIFICATION-ENGINE.md §9). Só fala com o servidor: nada é guardado em disco.
 * Com o motor desligado o servidor responde 404 nestas rotas (menos /status): quem chama trata como "motor desativado".
 */
export interface ListFilters {
  scope?: NotificationScope;
  /** uma ou várias categorias separadas por vírgula */
  category?: string;
  priority?: NotificationPriority;
  unread?: boolean;
}

const qs = (o: Record<string, string | number | boolean | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== false) p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};

export const notificationsApi = {
  status: () => api<{ enabled: boolean; staff?: boolean }>('/notifications/status'),
  unreadCount: () => api<{ unread: number; byScope: { admin: number; personal: number }; byPriority?: { admin: number[]; personal: number[] } }>('/notifications/unread-count'),
  /** modo normal: mais novas primeiro; `cursor` leva às mais antigas */
  list: (f: ListFilters & { cursor?: string | null; limit?: number }) =>
    api<NotificationPage>(`/notifications${qs({ limit: f.limit ?? 20, cursor: f.cursor, scope: f.scope, category: f.category, priority: f.priority, unread: f.unread ? '1' : undefined })}`),
  /** modo recuperação: ordem crescente, siga nextAfter até hasMore=false (docs §6.3) */
  recover: (after: string, scope?: NotificationScope) => api<NotificationPage>(`/notifications${qs({ after, limit: 50, scope })}`),
  readChanges: (since: string) => api<ReadChangesPage>(`/notifications/read-changes${qs({ since, limit: 100 })}`),
  detail: (id: string) => api<{ item: NotificationItem }>(`/notifications/${encodeURIComponent(id)}`),
  markRead: (ids: string[]) => api<{ updated: number; unread: number }>('/notifications/read', { body: { ids } }),
  /** "marcar tudo" SÓ no escopo administrativo (nunca toca nas pessoais) */
  markAllAdminRead: () => api<{ updated: number; unread: number }>('/notifications/read', { body: { all: true, scope: 'admin' } }),
  received: (id: string, channel: 'socket' | 'webpush') => api<{ ok: boolean; first: boolean }>(`/notifications/${encodeURIComponent(id)}/received`, { body: { channel } }),
  preferences: () => api<{ preferences: NotificationPreference[] }>('/notifications/preferences'),
  savePreferences: (preferences: { category: NotificationCategory; mode: DeliveryMode }[]) => api<{ ok: boolean }>('/notifications/preferences', { method: 'PUT', body: { preferences } }),
};
