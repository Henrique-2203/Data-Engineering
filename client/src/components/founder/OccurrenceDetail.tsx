import { ArrowLeft, Check, ExternalLink, Info, UserCheck, UserMinus, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ACTION_LABEL, OCCURRENCE_KINDS, STATE_LABEL, type OccurrenceDetail as Detail } from '../../../../shared/ops';
import { ApiError } from '../../lib/api';
import { askText } from '../../lib/ask';
import { opsApi } from '../../lib/opsApi';
import { openModal, toast, useApp } from '../../store/app';
import { loadOccurrences, loadOps, loadResolved } from '../../store/founderOps';
import { useNotifications } from '../../store/notifications';
import { categoryIcon, categoryLabel, fullDate, PriorityTag, relTime, Skeleton, StateBox, useNow } from './meta';
import { StateChip } from './OccurrenceList';

/**
 * Detalhe de uma OCORRÊNCIA (problema ativo). Mostra o estado operacional REAL, impacto, horários, falhas relacionadas, responsável,
 * histórico, ação recomendada e o link autorizado. Só oferece ações que se aplicam: reconhecer, assumir, devolver e (só incidentes técnicos)
 * resolver com motivo. Denúncia, chamado e apoio se resolvem pelo fluxo real: aqui só há o link. Ler uma notificação não muda nada disto.
 */
export function OccurrenceDetail({ id, onClose }: { id: string; onClose(): void }) {
  const me = useApp((s) => s.me);
  const engine = useNotifications((s) => s.engine);
  const [o, setO] = useState<Detail | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'missing' | 'error'>('loading');
  const [busy, setBusy] = useState(false);
  const now = useNow();

  const load = useCallback(() => {
    setState((s) => (s === 'ok' ? s : 'loading'));
    opsApi.detail(id).then(
      (r) => {
        setO(r.occurrence);
        setState('ok');
      },
      (e) => setState(e instanceof ApiError && (e.status === 404 || e.status === 403) ? 'missing' : 'error'),
    );
  }, [id]);
  useEffect(load, [load]);

  async function act(action: 'acknowledge' | 'investigate' | 'release' | 'resolve') {
    let reason: string | undefined;
    if (action === 'resolve') {
      const r = await askText({ title: 'Por que está resolvida?', placeholder: 'Ex.: troquei a chave do provedor', confirmLabel: 'Resolver', maxLength: 200 });
      if (!r || r.trim().length < 3) return;
      reason = r.trim();
    }
    setBusy(true);
    try {
      const r = await opsApi.act(id, action, reason);
      setO(r.occurrence);
      void loadOccurrences();
      void loadResolved().catch(() => {});
      void loadOps({ engine: engine === 'ready' });
    } catch (e) {
      toast((e as Error).message || 'Não foi possível concluir a ação.');
      load();
    } finally {
      setBusy(false);
    }
  }

  const k = o ? OCCURRENCE_KINDS[o.kind] : null;
  const mine = !!o && !!me && o.assignee === me.username;
  return (
    <aside className="fc-detail" aria-label="Detalhes da ocorrência">
      <div className="fc-detail-head">
        <button className="fc-iconbtn fc-back" onClick={onClose} aria-label="Voltar">
          <ArrowLeft size={20} />
        </button>
        <h3>Ocorrência</h3>
        <button className="fc-iconbtn fc-close-d" onClick={onClose} aria-label="Fechar detalhes">
          <X size={20} />
        </button>
      </div>
      <div className="fc-detail-body">
        {state === 'missing' && <StateBox tone="warn" title="Ocorrência indisponível">Ela não existe mais, já foi removida ou você não tem acesso.</StateBox>}
        {state === 'error' && !o && <StateBox tone="bad" title="Não foi possível abrir">Verifique a conexão e tente de novo.</StateBox>}
        {state === 'loading' && !o && <Skeleton lines={4} />}
        {o && k && state !== 'missing' && (
          <>
            <div className="fc-d-top" style={{ ['--pc' as string]: `var(--p${o.priority})` }}>
              <span className="fc-d-ico">{categoryIcon(o.category)}</span>
              <div>
                <PriorityTag p={o.priority} /> <StateChip o={o} />
                <h4>{k.title}</h4>
              </div>
            </div>
            <section>
              <h5>{o.state === 'resolved' ? 'Impacto (histórico)' : 'Impacto'}</h5>
              <p>{k.impact}</p>
            </section>
            <section>
              <h5>{o.state === 'resolved' ? 'Ação recomendada (histórico)' : 'Ação recomendada'}</h5>
              <p>{k.action}</p>
              {o.state === 'resolved' && <p className="fc-muted">Informação do momento da ocorrência: não é uma pendência atual.</p>}
            </section>
            <dl className="fc-facts">
              <div>
                <dt>Estado</dt>
                <dd>
                  {STATE_LABEL[o.state]}
                  {o.state === 'resolved' && o.resolvedSource && <span className="fc-muted"> ({o.resolvedSource === 'entity' ? 'resolvido na entidade real' : o.resolvedSource === 'recovery' ? 'recuperação comprovada' : 'manual'})</span>}
                </dd>
              </div>
              <div>
                <dt>Categoria · serviço</dt>
                <dd>
                  {categoryLabel(o.category)} · {k.service}
                </dd>
              </div>
              <div>
                <dt>Primeira ocorrência</dt>
                <dd>{fullDate(o.firstAt)}</dd>
              </div>
              <div>
                <dt>Última ocorrência</dt>
                <dd>
                  {fullDate(o.lastAt)} <span className="fc-muted">({relTime(o.lastAt, now)})</span>
                </dd>
              </div>
              <div>
                <dt>Relacionadas</dt>
                <dd>
                  {o.count} {o.count === 1 ? 'registro' : 'falhas agrupadas'}
                  {o.reopenCount > 0 ? ` · reaberta ${o.reopenCount}×` : ''}
                </dd>
              </div>
              <div>
                <dt>Responsável</dt>
                <dd>{o.assignee ? `@${o.assignee}` : 'ninguém ainda'}</dd>
              </div>
              {o.resolutionReason && (
                <div>
                  <dt>Motivo</dt>
                  <dd>{o.resolutionReason}</dd>
                </div>
              )}
            </dl>
            <div className="fc-d-actions">
              {o.state === 'pending' && (
                <button className="fc-btn" disabled={busy} onClick={() => void act('acknowledge')}>
                  <Check size={16} /> Reconhecer
                </button>
              )}
              {o.state !== 'resolved' && !mine && (
                <button className="fc-btn" disabled={busy} onClick={() => void act('investigate')}>
                  <UserCheck size={16} /> Assumir investigação
                </button>
              )}
              {o.state === 'investigating' && mine && (
                <button className="fc-btn" disabled={busy} onClick={() => void act('release')}>
                  <UserMinus size={16} /> Devolver
                </button>
              )}
              {o.state !== 'resolved' && k.source === 'technical' && (
                <button className="fc-btn" disabled={busy} onClick={() => void act('resolve')}>
                  <Check size={16} /> Marcar como resolvida
                </button>
              )}
              <button className="fc-btn primary" onClick={() => openModal({ kind: 'adminReports', tab: k.tab, ticketId: o.kind === 'support' && o.entityId ? o.entityId : undefined })}>
                <ExternalLink size={16} /> {o.state === 'resolved' ? 'Ver na seção' : k.source === 'entity' ? 'Abrir e resolver na seção' : 'Abrir seção'}
              </button>
            </div>
            {k.source === 'entity' && o.state !== 'resolved' && (
              <p className="fc-note">
                <Info size={14} aria-hidden /> A resolução acontece no fluxo real (denúncia, chamado ou apoio). Esta ocorrência se resolve sozinha quando a entidade deixa de estar aberta; reconhecer e assumir são só acompanhamento.
              </p>
            )}
            <section>
              <h5>Histórico</h5>
              <ol className="fc-history">
                {o.history.map((h, i) => (
                  <li key={i}>
                    <b>{ACTION_LABEL[h.action]}</b>
                    <span className="fc-muted">
                      {' '}
                      · {fullDate(h.at)}
                      {h.actor ? ` · @${h.actor}` : ' · automático'}
                    </span>
                    {h.reason && <p>{h.reason}</p>}
                  </li>
                ))}
              </ol>
            </section>
            <p className="fc-note">
              <Info size={14} aria-hidden /> Ler uma notificação não reconhece nem resolve uma ocorrência: o estado operacional é este.
            </p>
          </>
        )}
      </div>
    </aside>
  );
}
