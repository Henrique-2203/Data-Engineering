import { CheckCheck } from 'lucide-react';
import { useState } from 'react';
import { toast } from '../../store/app';
import { markAllAdminRead, useNotifications } from '../../store/notifications';
import { EngineGate } from './EngineGate';
import { ACTIVITY_GROUPS, useNow } from './meta';
import { NotificationList } from './NotificationList';
import { useNotificationList } from './useNotificationList';

/**
 * Atividades: linha do tempo cronológica (mais recente primeiro) de TUDO o que aconteceu, agrupada por dia, com um filtro de categoria
 * compacto (uma única linha de controles). Diferente de Alertas, que organiza por severidade. Um aviso "concluído" (P4) NÃO resolve
 * outro incidente: nada aqui liga estados de negócio pela semelhança de títulos.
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
      <div className="fc-bar" role="group" aria-label="Filtros de atividades">
        <label className="fc-select fc-select-main">
          <span className="sr-only">Categoria</span>
          <select value={group} onChange={(e) => setGroup(e.target.value)} aria-label="Filtrar por categoria">
            <option value="all">Todas as categorias</option>
            {ACTIVITY_GROUPS.map((x) => (
              <option key={x.id} value={x.id}>
                {x.label}
              </option>
            ))}
          </select>
        </label>
        <button className={`fc-chip${unread ? ' on' : ''}`} aria-pressed={unread} onClick={() => setUnread(!unread)}>
          Não lidas
        </button>
        <button
          className="fc-iconbtn"
          aria-label="Marcar tudo como lido"
          title="Marcar tudo como lido"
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
          <CheckCheck size={18} />
        </button>
      </div>
      {(group !== 'all' || unread) && (
        <div className="fc-active" aria-label="Filtros ativos">
          {group !== 'all' && (
            <button className="fc-tag" onClick={() => setGroup('all')} aria-label={`Remover filtro ${g?.label}`}>
              Categoria: {g?.label} ×
            </button>
          )}
          {unread && (
            <button className="fc-tag" onClick={() => setUnread(false)} aria-label="Remover filtro de não lidas">
              Não lidas ×
            </button>
          )}
        </div>
      )}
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
      <p className="fc-muted fc-foot">Os dias agrupam só o que já foi carregado; "Carregar mais antigas" busca o resto no servidor.</p>
    </EngineGate>
  );
}
