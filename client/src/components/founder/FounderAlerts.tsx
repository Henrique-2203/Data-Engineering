import { CheckCheck, SlidersHorizontal, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { loadOccurrences, loadResolved, useOps, view as sourceView } from '../../store/founderOps';
import type { NotificationCategory, NotificationPriority } from '../../../../shared/notifications';
import { toast } from '../../store/app';
import { markAllAdminRead, useNotifications } from '../../store/notifications';
import { EngineGate } from './EngineGate';
import { CATEGORY_META, categoryLabel, PRIORITY_META, Skeleton, StateBox, useNow } from './meta';
import { NotificationList } from './NotificationList';
import { CoverageList, OccurrenceRow, OccurrenceSections } from './OccurrenceList';
import { useNotificationList } from './useNotificationList';

type View = 'attention' | 'all' | 'unread';
const VIEWS: { id: View; label: string }[] = [
  { id: 'attention', label: 'Atenção' },
  { id: 'all', label: 'Todas' },
  { id: 'unread', label: 'Não lidas' },
];
const ADMIN_CATS = Object.keys(CATEGORY_META).filter((c) => c !== 'daily') as NotificationCategory[];

/**
 * Central de alertas. Visão padrão "Atenção": P0 e P1 primeiro, depois P2, agrupadas por severidade e paginadas por prioridade no
 * servidor. "Todas" e "Não lidas": uma lista cronológica única. Filtros de prioridade e categoria ficam num painel compacto, e os
 * filtros ativos sempre aparecem como etiquetas removíveis. Prioridade e "não lida" são coisas diferentes: ler não resolve a pendência.
 */
export function FounderAlerts({ initial, selectedId, selectedOccId, onOpen, onOpenOccurrence }: { initial?: { priority?: 0 | 1 | 2; unread?: boolean }; selectedId: string | null; selectedOccId: string | null; onOpen(id: string): void; onOpenOccurrence(id: string): void }) {
  const [view, setView] = useState<View>(initial?.unread ? 'unread' : 'attention');
  const [pri, setPri] = useState<NotificationPriority | undefined>(initial?.priority);
  const [cat, setCat] = useState<NotificationCategory | ''>('');
  const [panel, setPanel] = useState(false);
  const engine = useNotifications((s) => s.engine);
  const unreadAdmin = useNotifications((s) => s.unreadAdmin);
  const now = useNow();
  const [busy, setBusy] = useState(false);
  const [occView, setOccView] = useState<'open' | 'resolved'>('open');
  const occ = useOps((s) => s.occ);
  const occResolved = useOps((s) => s.occResolved);
  const cur = sourceView(occView === 'open' ? occ : occResolved);
  useEffect(() => {
    if (engine !== 'ready') return;
    if (occView === 'open') void loadOccurrences();
    else void loadResolved();
  }, [engine, occView]);

  // a lista cronológica (Todas / Não lidas) só existe nessas visões
  const flat = useNotificationList({ priority: pri, unread: view === 'unread', categories: cat ? [cat] : undefined }, engine === 'ready' && view !== 'attention');
  // ocorrências (problemas ativos) filtradas aqui mesmo: são poucas (limite de 200) e vêm todas de uma vez do servidor
  const occItems = useMemo(() => (cur.data?.items ?? []).filter((o) => (pri === undefined || o.priority === pri) && (!cat || o.category === cat)), [cur.data, pri, cat]);
  const occUnreadHint = unreadAdmin ?? null;
  const activeCount = (pri !== undefined ? 1 : 0) + (cat ? 1 : 0);
  const pickView = (v: View) => {
    setView(v);
    if (v === 'attention' && pri !== undefined && pri > 2) setPri(undefined); // P3/P4 não são "atenção"
  };
  const priChips: { id: NotificationPriority | undefined; label: string }[] = [
    { id: undefined, label: 'Todas' },
    { id: 0, label: 'Críticas' },
    { id: 1, label: 'Urgentes' },
    { id: 2, label: 'Pendências' },
    ...(view === 'attention' ? [] : [{ id: 3 as const, label: 'Informativas' }, { id: 4 as const, label: 'Concluídas' }]),
  ];

  return (
    <EngineGate>
      <div className="fc-bar">
        <div className="fc-seg3" role="radiogroup" aria-label="Visão dos alertas">
          {VIEWS.map((v) => (
            <button key={v.id} role="radio" aria-checked={view === v.id} className={view === v.id ? 'on' : ''} onClick={() => pickView(v.id)}>
              {v.label}
              {v.id === 'unread' && !!unreadAdmin && <b className="fc-seg-n">{unreadAdmin > 99 ? '99+' : unreadAdmin}</b>}
            </button>
          ))}
        </div>
        <button className={`fc-iconbtn fc-filterbtn${activeCount ? ' active' : ''}`} aria-expanded={panel} aria-controls="fc-filters" aria-label={`Filtros${activeCount ? ` (${activeCount} ativo${activeCount > 1 ? 's' : ''})` : ''}`} title="Filtros" onClick={() => setPanel(!panel)}>
          <SlidersHorizontal size={18} />
          {activeCount > 0 && <b className="fc-dotn">{activeCount}</b>}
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
              toast('Alertas administrativos marcados como lidos.');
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
      {panel && (
        <div id="fc-filters" className="fc-filters" role="group" aria-label="Filtros">
          <div>
            <span className="fc-flabel">Prioridade</span>
            <div className="fc-chips">
              {priChips.map((c) => (
                <button key={String(c.id)} className={`fc-chip${pri === c.id ? ' on' : ''}${c.id !== undefined && c.id <= 2 ? ` p${c.id}` : ''}`} aria-pressed={pri === c.id} onClick={() => setPri(c.id)}>
                  {c.label}
                </button>
              ))}
            </div>
          </div>
          <label className="fc-select">
            <span className="fc-flabel">Categoria</span>
            <select value={cat} onChange={(e) => setCat(e.target.value as NotificationCategory | '')} aria-label="Filtrar por categoria">
              <option value="">Todas as categorias</option>
              {ADMIN_CATS.map((c) => (
                <option key={c} value={c}>
                  {categoryLabel(c)}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {activeCount > 0 && (
        <div className="fc-active" aria-label="Filtros ativos">
          {pri !== undefined && (
            <button className="fc-tag" onClick={() => setPri(undefined)} aria-label={`Remover filtro de prioridade ${PRIORITY_META[pri].label}`}>
              Prioridade: {PRIORITY_META[pri].label} <X size={13} />
            </button>
          )}
          {cat && (
            <button className="fc-tag" onClick={() => setCat('')} aria-label={`Remover filtro de categoria ${categoryLabel(cat)}`}>
              Categoria: {categoryLabel(cat)} <X size={13} />
            </button>
          )}
          <button
            className="fc-link"
            onClick={() => {
              setPri(undefined);
              setCat('');
            }}
          >
            Limpar
          </button>
        </div>
      )}

      {view === 'attention' ? (
        <div className="fc-attention">
          <div className="fc-subbar" role="radiogroup" aria-label="Ocorrências">
            {(['open', 'resolved'] as const).map((v) => (
              <button key={v} role="radio" aria-checked={occView === v} className={occView === v ? 'on' : ''} onClick={() => setOccView(v)}>
                {v === 'open' ? `Em aberto${occ.state === 'ok' ? ` (${occ.data.items.length})` : ''}` : 'Resolvidas'}
              </button>
            ))}
          </div>
          {cur.status === 'loading' && <Skeleton lines={4} />}
          {cur.status === 'missing' && (
            <StateBox tone="bad" title="Não foi possível carregar as ocorrências" action={<button className="fc-btn" onClick={() => void (occView === 'open' ? loadOccurrences() : loadResolved())}>Tentar de novo</button>}>
              A central de operações não respondeu. Isso não quer dizer que não haja problemas.
            </StateBox>
          )}
          {cur.status === 'stale' && <StateBox tone="warn" title="Dados desatualizados">A última atualização falhou; a lista abaixo é de uma consulta anterior.</StateBox>}
          {cur.data?.limited && (
            <StateBox tone="warn" title="Lista limitada">
              Mostrando {cur.data.items.length} de {cur.data.total} ocorrências{occView === 'resolved' ? ' resolvidas nos últimos 30 dias (as mais recentes)' : ' em aberto (limite da lista)'}. Os contadores da central de operações usam o total real; consulte o restante nas seções do painel.
            </StateBox>
          )}
          {cur.data && occView === 'open' && <OccurrenceSections items={occItems} now={now} selectedId={selectedOccId} onOpen={onOpenOccurrence} />}
          {cur.data && occView === 'resolved' && occItems.length > 0 && (
            <ul className="fc-list">
              {occItems.map((o) => (
                <OccurrenceRow key={o.id} o={o} now={now} selected={selectedOccId === o.id} onOpen={onOpenOccurrence} />
              ))}
            </ul>
          )}
          {cur.data && occItems.length === 0 && (
            <StateBox tone={occView === 'open' && !activeCount ? 'ok' : 'info'} title={activeCount ? 'Nenhuma ocorrência com esse filtro' : occView === 'open' ? 'Nenhuma ocorrência em aberto' : 'Nenhuma ocorrência resolvida nos últimos 30 dias'}>
              {occView === 'open' && !activeCount ? 'Nenhum problema ativo nos monitores que estão funcionando (veja abaixo o que é monitorado).' : 'Tente outro filtro.'}
            </StateBox>
          )}
          {cur.data && occView === 'open' && (
            <button className="fc-link fc-unread-link" onClick={() => setView('unread')}>
              {occUnreadHint ? `${occUnreadHint} notificaç${occUnreadHint === 1 ? 'ão não lida' : 'ões não lidas'}` : 'Notificações não lidas'} (histórico de avisos, separado das ocorrências) →
            </button>
          )}
          {cur.data && <CoverageList coverage={cur.data.coverage} />}
        </div>
      ) : (
        <NotificationList
          items={flat.items}
          now={now}
          loading={flat.loading}
          loadingMore={flat.loadingMore}
          error={flat.error}
          hasMore={flat.hasMore}
          engineReady={engine === 'ready'}
          selectedId={selectedId}
          onOpen={onOpen}
          loadMore={flat.loadMore}
          reload={flat.reload}
          emptyTitle={view === 'unread' && !activeCount ? 'Nenhum alerta não lido' : activeCount || view === 'unread' ? 'Nenhum alerta com esse filtro' : 'Nenhum alerta ainda'}
          emptyText={activeCount ? 'A busca olha todo o histórico, não só o que já está na tela.' : view === 'unread' ? 'Você está em dia com os avisos.' : 'Quando algo acontecer (chamado, denúncia, apoio...), aparece aqui.'}
        />
      )}
    </EngineGate>
  );
}
