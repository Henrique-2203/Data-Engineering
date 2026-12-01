import { ChevronRight } from 'lucide-react';
import { OCCURRENCE_KINDS, STATE_LABEL, type Detector, type Occurrence } from '../../../../shared/ops';
import { categoryIcon, fullDate, PRIORITY_META, relTime } from './meta';

const SEV = ['Críticos', 'Urgentes', 'Pendências'] as const;
const DETECTOR_LABEL: Record<Detector['state'], string> = { ok: 'Monitorado, sem problema', detected: 'Problema detectado', suspected: 'Suspeita (abaixo do limite)', unavailable: 'Indisponível' };

/** Etiqueta do estado operacional (Pendente · Reconhecido · Em investigação · Resolvido). Não é o mesmo que "lida". */
export function StateChip({ o }: { o: Pick<Occurrence, 'state'> }) {
  return <span className={`fc-chipstate st-${o.state}`}>{STATE_LABEL[o.state]}</span>;
}

/** Uma ocorrência em aberto (ou resolvida): título do catálogo, estado operacional, serviço, falhas agrupadas, horário e responsável. */
export function OccurrenceRow({ o, now, selected, onOpen }: { o: Occurrence; now: number; selected?: boolean; onOpen(id: string): void }) {
  const m = PRIORITY_META[o.priority];
  const k = OCCURRENCE_KINDS[o.kind];
  const when = o.state === 'resolved' && o.resolvedAt ? `resolvida ${relTime(o.resolvedAt, now)}` : relTime(o.lastAt, now);
  return (
    <li>
      <button type="button" className={`fc-row occ${o.state === 'resolved' ? ' read' : ''}${selected ? ' selected' : ''}`} style={{ ['--pc' as string]: m.color }} onClick={() => onOpen(o.id)} aria-label={`${m.label}: ${k.title}. ${STATE_LABEL[o.state]}`}>
        <span className="fc-row-ico" aria-hidden>
          {categoryIcon(o.category)}
        </span>
        <span className="fc-row-main">
          <span className="fc-row-top">
            <b className="fc-row-title">{k.title}</b>
          </span>
          <span className="fc-row-meta">
            <StateChip o={o} />
            <span>{k.service}</span>
            {o.count > 1 && <span>{o.count} falhas</span>}
            {o.reopenCount > 0 && <span>reaberta {o.reopenCount}×</span>}
            {o.assignee && <span>com @{o.assignee}</span>}
            <time dateTime={o.lastAt} title={fullDate(o.lastAt)}>
              {when}
            </time>
          </span>
        </span>
        <ChevronRight size={16} className="fc-row-go" aria-hidden />
      </button>
    </li>
  );
}

/** Ocorrências em aberto, por severidade (P0 → P1 → P2). */
export function OccurrenceSections({ items, now, selectedId, onOpen }: { items: Occurrence[]; now: number; selectedId: string | null; onOpen(id: string): void }) {
  return (
    <div className="fc-sections">
      {([0, 1, 2] as const).map((p) => {
        const list = items.filter((o) => o.priority === p);
        if (!list.length) return null;
        const m = PRIORITY_META[p];
        return (
          <section key={p} className="fc-sev" style={{ ['--pc' as string]: m.color }} aria-label={`${SEV[p]} (${m.short})`}>
            <h4>
              <i aria-hidden /> {SEV[p]} <small>{m.short}</small>
            </h4>
            <ul className="fc-list">
              {list.map((o) => (
                <OccurrenceRow key={o.id} o={o} now={now} selected={selectedId === o.id} onOpen={onOpen} />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/** O que é vigiado de verdade e o que NÃO é: nunca "0 críticos" como prova de ausência de problemas. */
export function CoverageList({ coverage }: { coverage: Detector[] }) {
  return (
    <details className="fc-coverage">
      <summary>O que é monitorado ({coverage.filter((d) => d.state !== 'unavailable').length} de {coverage.length})</summary>
      <ul>
        {coverage.map((d) => (
          <li key={d.id} className={d.state}>
            <b>{d.label}</b> <span className="fc-muted">· {DETECTOR_LABEL[d.state]}</span>
            {d.detail && <p>{d.detail}</p>}
          </li>
        ))}
      </ul>
    </details>
  );
}
