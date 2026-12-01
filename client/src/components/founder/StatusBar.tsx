import { AlertTriangle, ChevronDown, ChevronUp, CircleHelp, Clock, CheckCircle2, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import type { PlatformStatus } from '../../store/founderOps';
import { relTime } from './meta';

const ICON = {
  loading: <Clock size={16} />,
  ok: <CheckCircle2 size={16} />,
  issues: <AlertTriangle size={16} />,
  partial: <CircleHelp size={16} />,
  unknown: <CircleHelp size={16} />,
  stale: <Clock size={16} />,
} as const;

/** Status da plataforma COMPACTO: estado, indicador, última atualização e atualizar; as explicações completas ficam na expansão. */
export function StatusBar({ status, now, busy, onRefresh }: { status: PlatformStatus; now: number; busy: boolean; onRefresh(): void }) {
  const [open, setOpen] = useState(false);
  const hasMore = status.detail || status.problems.length > 0;
  return (
    <div className={`fc-status ${status.kind}`}>
      <div className="fc-status-row">
        <span className="fc-status-ico" aria-hidden>
          {ICON[status.kind]}
        </span>
        <div className="fc-status-main" role="status">
          <b>{status.title}</b>
          <span className="fc-muted">{status.updatedAt ? `atualizado ${relTime(new Date(status.updatedAt).toISOString(), now)}` : status.kind === 'loading' ? 'consultando…' : 'sem consulta atual'}</span>
        </div>
        <button className="fc-iconbtn" aria-label="Atualizar indicadores" title="Atualizar" disabled={busy} onClick={onRefresh}>
          <RefreshCw size={16} className={busy ? 'spin' : ''} />
        </button>
        {hasMore && (
          <button className="fc-iconbtn" aria-expanded={open} aria-label={open ? 'Recolher explicação do status' : 'Ver explicação do status'} onClick={() => setOpen(!open)}>
            {open ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
          </button>
        )}
      </div>
      {open && (
        <div className="fc-status-more">
          <p>{status.detail}</p>
          {status.problems.length > 0 && (
            <ul>
              {status.problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
