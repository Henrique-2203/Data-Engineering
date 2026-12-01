import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { NotificationCategory, NotificationPriority } from '../../../../shared/notifications';
import { notificationsApi } from '../../lib/notificationsApi';
import { byNewest, ingest, useNotifications, type StoredNotification } from '../../store/notifications';

export interface ListFilter {
  priority?: NotificationPriority;
  unread?: boolean;
  categories?: NotificationCategory[];
}

const keyOf = (n: { createdAt: string; id: string }) => `${n.createdAt}|${n.id}`;
const matches = (n: StoredNotification, f: ListFilter) =>
  n.scope === 'admin' && (f.priority === undefined || n.priority === f.priority) && (!f.unread || !n.read) && (!f.categories?.length || f.categories.includes(n.category));

/**
 * Lista paginada de notificações administrativas com FILTRO NO SERVIDOR (o filtro vale para todo o histórico, não só para os itens
 * já carregados). A tela mostra o que está na store (dedupe por id, novidades do Socket.IO/recuperação entram sozinhas) que combina
 * com o filtro e é mais novo que o "piso" da paginação (o que ainda não foi carregado não aparece como se não existisse).
 */
export function useNotificationList(filter: ListFilter, enabled: boolean) {
  const byId = useNotifications((s) => s.byId);
  const gen = useNotifications((s) => s.gen);
  const fkey = JSON.stringify([filter.priority ?? null, !!filter.unread, filter.categories ?? null]);
  const [state, setState] = useState<{ loading: boolean; more: boolean; error: string | null; cursor: string | null; floor: string | null; done: boolean }>({ loading: false, more: false, error: null, cursor: null, floor: null, done: false });
  const seq = useRef(0);

  const fetchPage = useCallback(
    async (cursor: string | null, first: boolean) => {
      const my = ++seq.current;
      const g = useNotifications.getState().gen;
      setState((s) => ({ ...s, loading: first, more: !first, error: null }));
      try {
        const page = await notificationsApi.list({ scope: 'admin', priority: filter.priority, unread: filter.unread, category: filter.categories?.join(','), cursor, limit: 20 });
        if (my !== seq.current || g !== useNotifications.getState().gen) return; // resposta atrasada: descarta
        ingest(page.items, g);
        const last = page.items[page.items.length - 1];
        setState({ loading: false, more: false, error: null, cursor: page.nextCursor, floor: page.hasMore && last ? keyOf(last) : null, done: !page.hasMore });
      } catch (e) {
        if (my !== seq.current) return;
        setState((s) => ({ ...s, loading: false, more: false, error: (e as Error).message || 'Falha ao carregar.' }));
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fkey],
  );

  useEffect(() => {
    if (!enabled) return;
    setState({ loading: true, more: false, error: null, cursor: null, floor: null, done: false });
    void fetchPage(null, true);
    return () => void seq.current++;
  }, [enabled, fetchPage, gen]);

  const items = useMemo(() => {
    const floor = state.floor;
    return Object.values(byId)
      .filter((n) => matches(n, filter) && (floor === null || keyOf(n) >= floor))
      .sort(byNewest);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [byId, state.floor, fkey]);

  return {
    items,
    loading: state.loading,
    loadingMore: state.more,
    error: state.error,
    hasMore: !state.done && state.cursor !== null,
    loadMore: () => state.cursor && !state.more && void fetchPage(state.cursor, false),
    reload: () => void fetchPage(null, true),
  };
}
