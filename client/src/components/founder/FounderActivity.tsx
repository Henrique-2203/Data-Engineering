import { CheckCheck } from 'lucide-react';
import { useState } from 'react';
import { toast } from '../../store/app';
import { markAllAdminRead, useNotifications } from '../../store/notifications';
import { EngineGate } from './EngineGate';
import { ACTIVITY_GROUPS, useNow } from './meta';
import { NotificationList } from './NotificationList';
import { useNotificationList } from './useNotificationList';

/**
 * Atividades: histórico cronológico (por dia) de tudo o que aconteceu, com filtro por grupo de categorias feito no servidor.
 * Um aviso "concluído" (P4) NÃO resolve outro incidente: nada aqui liga estados de negócio pela semelhança de títulos.
 */
export function FounderActivity({ selectedId, onOpen }: { selectedId: string | null; onOpen(id: string): void }) {
  const [group, setGroup] = useState<string>('all');
  const [unread, setUnread] = useState(false);
  const engine = useNotifications((s) => s.engine);
  const unreadAdmin = useNotifications((s) => s.unreadAdmin);
  const now = useNow();
  const g = ACTIVITY_GROUPS.find((x) => x.id === group);
  const list = useNotificationList({ unread, categories: g?.categories }, engine === 'ready');
  const [busy, setBusy] = useState(false);

  return (
    <EngineGate>
      <div className="fc-toolbar" role="group" aria-label="Filtros de atividades">
        <div className="fc-chips">
          <button className={`fc-chip${group === 'all' ? ' on' : ''}`} aria-pressed={group === 'all'} onClick={() => setGroup('all')}>
            Tudo
          </button>
          {ACTIVITY_GROUPS.map((x) => (
            <button key={x.id} className={`fc-chip${group === x.id ? ' on' : ''}`} aria-pressed={group === x.id} onClick={() => setGroup(x.id)}>
              {x.label}
            </button>
          ))}
          <button className={`fc-chip${unread ? ' on' : ''}`} aria-pressed={unread} onClick={() => setUnread(!unread)}>
            Não lidas
          </button>
        </div>
        <button
          className="fc-btn"
          aria-label="Marcar tudo como lido"
          disabled={busy || !unreadAdmin}
          onClick={async () => {
            setBusy(true);
            try {
              await markAllAdminRead();
              toast('Atividades administrativas marcadas como lidas.');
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
        groupByDay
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
        emptyTitle="Nada por aqui"
        emptyText={group !== 'all' || unread ? 'Nenhuma atividade com esse filtro, em todo o histórico.' : 'Ainda não há atividades registradas.'}
      />
      <p className="fc-muted fc-foot">Os avisos agrupam por dia só o que já foi carregado; "Carregar mais" busca os mais antigos no servidor.</p>
    </EngineGate>
  );
}
