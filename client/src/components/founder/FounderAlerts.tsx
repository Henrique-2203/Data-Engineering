import { CheckCheck, SlidersHorizontal, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { NotificationCategory, NotificationPriority } from '../../../../shared/notifications';
import { toast } from '../../store/app';
import { markAllAdminRead, useNotifications } from '../../store/notifications';
import { EngineGate } from './EngineGate';
import { CATEGORY_META, categoryLabel, PRIORITY_META, StateBox, useNow } from './meta';
import { NotificationList } from './NotificationList';
import { useNotificationList } from './useNotificationList';

type View = 'attention' | 'all' | 'unread';
const VIEWS: { id: View; label: string }[] = [
  { id: 'attention', label: 'Atenção' },
  { id: 'all', label: 'Todas' },
  { id: 'unread', label: 'Não lidas' },
];
const SEV_NAME = ['Críticos', 'Urgentes', 'Pendências'];
const ADMIN_CATS = Object.keys(CATEGORY_META).filter((c) => c !== 'daily') as NotificationCategory[];

interface SectionState {
  loading: boolean;
  count: number;
  error: boolean;
}

/** Uma seção de severidade (P0, P1 ou P2) com paginação PRÓPRIA no servidor: a ordem por prioridade vale para todo o histórico. */
function SeveritySection({ p, cat, now, selectedId, onOpen, report }: { p: 0 | 1 | 2; cat?: NotificationCategory; now: number; selectedId: string | null; onOpen(id: string): void; report(p: number, s: SectionState): void }) {
  const engine = useNotifications((s) => s.engine);
  const list = useNotificationList({ priority: p as NotificationPriority, categories: cat ? [cat] : undefined }, engine === 'ready');
  useEffect(() => {
    report(p, { loading: list.loading, count: list.items.length, error: !!list.error });
  }, [p, list.loading, list.items.length, list.error, report]);
  if (!list.items.length && !list.loading && !list.error) return null;
  const m = PRIORITY_META[p];
  return (
    <section className="fc-sev" style={{ ['--pc' as string]: m.color }} aria-label={`${SEV_NAME[p]} (${m.short})`}>
      <h4>
        <i aria-hidden /> {SEV_NAME[p]} <small>{m.short}</small>
      </h4>
      <NotificationList bare items={list.items} now={now} loading={list.loading} loadingMore={list.loadingMore} error={list.error} hasMore={list.hasMore} engineReady selectedId={selectedId} onOpen={onOpen} loadMore={list.loadMore} reload={list.reload} emptyTitle="" emptyText="" />
    </section>
  );
}

/**
 * Central de alertas. Visão padrão "Atenção": P0 e P1 primeiro, depois P2, agrupadas por severidade e paginadas por prioridade no
 * servidor. "Todas" e "Não lidas": uma lista cronológica única. Filtros de prioridade e categoria ficam num painel compacto, e os
 * filtros ativos sempre aparecem como etiquetas removíveis. Prioridade e "não lida" são coisas diferentes: ler não resolve a pendência.
 */
export function FounderAlerts({ initial, selectedId, onOpen }: { initial?: { priority?: 0 | 1 | 2; unread?: boolean }; selectedId: string | null; onOpen(id: string): void }) {
  const [view, setView] = useState<View>(initial?.unread ? 'unread' : 'attention');
  const [pri, setPri] = useState<NotificationPriority | undefined>(initial?.priority);
  const [cat, setCat] = useState<NotificationCategory | ''>('');
  const [panel, setPanel] = useState(false);
  const engine = useNotifications((s) => s.engine);
  const unreadAdmin = useNotifications((s) => s.unreadAdmin);
  const now = useNow();
  const [busy, setBusy] = useState(false);
  const [sections, setSections] = useState<Record<number, SectionState>>({});
  const report = useMemo(() => (p: number, s: SectionState) => setSections((x) => (x[p] && x[p].loading === s.loading && x[p].count === s.count && x[p].error === s.error ? x : { ...x, [p]: s })), []);

  // a lista cronológica (Todas / Não lidas) só existe nessas visões
  const flat = useNotificationList({ priority: pri, unread: view === 'unread', categories: cat ? [cat] : undefined }, engine === 'ready' && view !== 'attention');
  const attentionPris = (pri === undefined ? [0, 1, 2] : pri <= 2 ? [pri] : []) as (0 | 1 | 2)[];
  const secs = attentionPris.map((p) => sections[p]);
  const attentionLoading = secs.some((s) => !s || s.loading);
  const attentionEmpty = !attentionLoading && secs.every((s) => s && s.count === 0 && !s.error);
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
          {attentionPris.map((p) => (
            <SeveritySection key={`${p}-${cat}`} p={p} cat={cat || undefined} now={now} selectedId={selectedId} onOpen={onOpen} report={report} />
          ))}
          {attentionEmpty && (
            <StateBox tone="ok" title={activeCount ? 'Nenhum alerta com esse filtro' : 'Nada pedindo atenção'}>
              {activeCount ? 'A busca olha todo o histórico, não só o que já está na tela.' : 'Não há avisos críticos, urgentes nem de pendências. Veja "Todas" para o histórico completo.'}
            </StateBox>
          )}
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
