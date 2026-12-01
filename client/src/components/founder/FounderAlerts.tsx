import { CheckCheck } from 'lucide-react';
import { useState } from 'react';
import type { NotificationCategory, NotificationPriority } from '../../../../shared/notifications';
import { toast } from '../../store/app';
import { markAllAdminRead, useNotifications } from '../../store/notifications';
import { EngineGate } from './EngineGate';
import { CATEGORY_META, categoryLabel, useNow } from './meta';
import { NotificationList } from './NotificationList';
import { useNotificationList } from './useNotificationList';

type Pri = 'all' | 0 | 1 | 2;
const CHIPS: { id: Pri; label: string }[] = [
  { id: 'all', label: 'Todas' },
  { id: 0, label: 'Críticas' },
  { id: 1, label: 'Urgentes' },
  { id: 2, label: 'Pendências' },
];
const ADMIN_CATS = Object.keys(CATEGORY_META).filter((c) => c !== 'daily') as NotificationCategory[];

/**
 * Central de alertas: todas as notificações administrativas, mais novas primeiro, com filtros que valem para TODO o histórico
 * (feitos no servidor). Prioridade e "não lidas" são coisas diferentes: ler não resolve a pendência.
 */
export function FounderAlerts({ initial, selectedId, onOpen }: { initial?: { priority?: 0 | 1 | 2; unread?: boolean }; selectedId: string | null; onOpen(id: string): void }) {
  const [pri, setPri] = useState<Pri>(initial?.priority ?? 'all');
  const [unread, setUnread] = useState(!!initial?.unread);
  const [cat, setCat] = useState<NotificationCategory | ''>('');
  const engine = useNotifications((s) => s.engine);
  const unreadAdmin = useNotifications((s) => s.unreadAdmin);
  const now = useNow();
  const list = useNotificationList({ priority: pri === 'all' ? undefined : (pri as NotificationPriority), unread, categories: cat ? [cat] : undefined }, engine === 'ready');
  const [busy, setBusy] = useState(false);
  const filtered = pri !== 'all' || unread || !!cat;

  return (
    <EngineGate>
      <div className="fc-toolbar" role="group" aria-label="Filtros de alertas">
        <div className="fc-chips">
          {CHIPS.map((c) => (
            <button key={String(c.id)} className={`fc-chip${pri === c.id ? ' on' : ''}${c.id !== 'all' ? ` p${c.id}` : ''}`} aria-pressed={pri === c.id} onClick={() => setPri(c.id)}>
              {c.label}
            </button>
          ))}
          <button className={`fc-chip${unread ? ' on' : ''}`} aria-pressed={unread} onClick={() => setUnread(!unread)}>
            Não lidas{unreadAdmin ? ` (${unreadAdmin})` : ''}
          </button>
        </div>
        <label className="fc-select">
          <span className="sr-only">Categoria</span>
          <select value={cat} onChange={(e) => setCat(e.target.value as NotificationCategory | '')} aria-label="Filtrar por categoria">
            <option value="">Todas as categorias</option>
            {ADMIN_CATS.map((c) => (
              <option key={c} value={c}>
                {categoryLabel(c)}
              </option>
            ))}
          </select>
        </label>
        <button
          className="fc-btn"
          aria-label="Marcar tudo como lido"
          disabled={busy || !unreadAdmin}
          onClick={async () => {
            setBusy(true);
            try {
              await markAllAdminRead();
              toast('Alertas administrativos marcados como lidos.');
            } catch (e) {
              toast((e as Error).message || 'Não foi possível marcar como lidas.');
            } finally {
              setBusy(false);
            }
          }}
        >
          <CheckCheck size={16} /> <span className="fc-lbl-long">Marcar tudo como lido</span>
          <span className="fc-lbl-short">Marcar tudo</span>
        </button>
      </div>
      <NotificationList
        items={list.items}
        now={now}
        loading={list.loading}
        loadingMore={list.loadingMore}
        error={list.error}
        hasMore={list.hasMore}
        engineReady={engine === 'ready'}
        selectedId={selectedId}
        onOpen={onOpen}
        loadMore={list.loadMore}
        reload={list.reload}
        emptyTitle={filtered ? 'Nenhum alerta com esse filtro' : 'Nenhum alerta ainda'}
        emptyText={filtered ? 'Tente outro filtro. A busca olha todo o histórico, não só o que já está na tela.' : 'Quando algo acontecer (chamado, denúncia, apoio...), aparece aqui.'}
      />
    </EngineGate>
  );
}
