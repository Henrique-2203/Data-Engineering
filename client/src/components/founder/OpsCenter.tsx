import { Bell, ChevronDown, ChevronRight, ChevronUp } from 'lucide-react';
import { useState } from 'react';
import { openModal } from '../../store/app';
import type { OpsCard } from '../../store/founderOps';
import { PRIORITY_META, relTime, useNow } from './meta';
import { StateChip } from './OccurrenceList';
import { OCCURRENCE_KINDS } from '../../../../shared/ops';

const nf = new Intl.NumberFormat('pt-BR');
const NAME = ['Críticos', 'Urgentes', 'Pendências'] as const;

type Go = (tab: 'alerts', filter?: { priority?: 0 | 1 | 2; unread?: boolean }) => void;

/**
 * Central de operações COMPACTA: três cartões lado a lado (nome, número real ou "—", estado resumido e a cor da prioridade).
 * Tocar num cartão abre, logo abaixo, o detalhamento OPERACIONAL daquela prioridade (o que está em aberto e onde resolver) —
 * separado do histórico de notificações. Ler uma notificação nunca resolve uma pendência.
 */
export function OpsCenter({ cards, loading, go, onOpenOccurrence }: { cards: OpsCard[]; loading: boolean[]; go: Go; onOpenOccurrence?(id: string): void }) {
  const [open, setOpen] = useState<0 | 1 | 2 | null>(null);
  const now = useNow();
  const sel = open === null ? null : cards[open];
  return (
    <div className="fc-opsc">
      <div className="fc-ops-grid" role="group" aria-label="Central de operações">
        {cards.map((c, i) => {
          const m = PRIORITY_META[c.priority];
          const isLoading = loading[i];
          return (
            <button
              key={c.priority}
              type="button"
              className={`fc-ops${open === i ? ' open' : ''}${c.stale ? ' stale' : ''}`}
              style={{ ['--pc' as string]: m.color }}
              aria-expanded={open === i}
              aria-controls="fc-ops-detail"
              aria-label={`${NAME[i]}: ${isLoading ? 'consultando' : c.value === null ? 'indisponível' : `${c.value} ${c.state}`}. ${open === i ? 'Recolher' : 'Ver'} detalhes`}
              onClick={() => setOpen(open === i ? null : (i as 0 | 1 | 2))}
            >
              <span className="fc-ops-label">
                <i aria-hidden /> {NAME[i]}
              </span>
              <strong className="fc-ops-value">{isLoading ? <span className="fc-skel-num" /> : c.value === null ? '—' : nf.format(c.value)}</strong>
              <span className="fc-ops-state">{isLoading ? 'consultando' : c.state === 'cobertura parcial' ? 'parcial' : c.state}</span>
              {open === i ? <ChevronUp size={14} className="fc-ops-chev" aria-hidden /> : <ChevronDown size={14} className="fc-ops-chev" aria-hidden />}
            </button>
          );
        })}
      </div>
      {sel && (
        <section id="fc-ops-detail" className="fc-ops-detail" style={{ ['--pc' as string]: PRIORITY_META[sel.priority].color }} aria-label={`Detalhes de ${NAME[sel.priority]}`}>
          <header>
            <h4>
              <i aria-hidden /> {NAME[sel.priority]} <small>{PRIORITY_META[sel.priority].short}</small>
            </h4>
            <button className="fc-link" onClick={() => setOpen(null)}>
              Recolher <ChevronUp size={14} />
            </button>
          </header>
          <div className="fc-ops-body">
            <div>
              <h5>O que está em aberto</h5>
              {sel.value === null && <p className="fc-muted">{sel.note ?? 'Indisponível no momento.'}</p>}
              {sel.value !== null && sel.rows.length === 0 && sel.occurrences.length === 0 && <p className="fc-muted">Nada em aberto nesta prioridade{sel.limited ? ', nas fontes que responderam' : ''}.</p>}
              {sel.rows.length > 0 && sel.occurrences.length === 0 && (
                <ul className="fc-ops-rows">
                  {sel.rows.map((r) => (
                    <li key={r.label}>
                      <button className="fc-ops-link" onClick={() => openModal({ kind: 'adminReports', tab: r.tab })}>
                        <span>{r.label}</span>
                        <b>{r.n}</b>
                        <ChevronRight size={16} aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {sel.occurrences.length > 0 && onOpenOccurrence && (
                <ul className="fc-ops-occ" aria-label="Ocorrências">
                  {sel.occurrences.slice(0, 5).map((o) => (
                    <li key={o.id}>
                      <button className="fc-ops-link" onClick={() => onOpenOccurrence(o.id)}>
                        <span>
                          {OCCURRENCE_KINDS[o.kind].title} <small className="fc-muted">· {relTime(o.lastAt, now)}</small>
                        </span>
                        <StateChip o={o} />
                        <ChevronRight size={16} aria-hidden />
                      </button>
                    </li>
                  ))}
                  {sel.occurrences.length > 5 && <li className="fc-muted fc-ops-note">e mais {sel.occurrences.length - 5}: veja em Alertas → Atenção.</li>}
                </ul>
              )}
              {sel.coverage && (
                <p className="fc-ops-note">
                  Monitorado: {sel.coverage.monitored.length ? sel.coverage.monitored.join(', ') : 'nada'}. Sem monitoramento: {sel.coverage.missing.length ? sel.coverage.missing.join(', ') : 'nada'}.
                </p>
              )}
              {sel.value !== null && sel.note && <p className="fc-ops-note">{sel.note}</p>}
              {sel.value === null && sel.priority !== 0 && <p className="fc-ops-note">Tente atualizar em instantes.</p>}
            </div>
            <div>
              <h5>Notificações relacionadas</h5>
              <p className="fc-muted">
                {sel.unreadNotifications === null ? 'Contagem de não lidas indisponível.' : sel.unreadNotifications === 0 ? 'Nenhum aviso não lido desta prioridade.' : `${nf.format(sel.unreadNotifications)} aviso${sel.unreadNotifications === 1 ? '' : 's'} não lido${sel.unreadNotifications === 1 ? '' : 's'} desta prioridade.`}
              </p>
              <button className="fc-btn" onClick={() => go('alerts', { priority: sel.priority })}>
                <Bell size={16} /> Ver alertas {sel.priority === 0 ? 'críticos' : sel.priority === 1 ? 'urgentes' : 'de pendências'}
              </button>
              <p className="fc-ops-note">Ler um aviso não resolve nada: a pendência só some quando é tratada na seção correspondente.</p>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
