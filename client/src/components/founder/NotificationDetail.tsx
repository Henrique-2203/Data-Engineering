import { ArrowLeft, Check, ExternalLink, Info, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ApiError } from '../../lib/api';
import { notificationsApi } from '../../lib/notificationsApi';
import { toast } from '../../store/app';
import { ingest, markRead, useNotifications } from '../../store/notifications';
import { categoryIcon, categoryLabel, fullDate, isTarget, openTarget, PriorityTag, relTime, Skeleton, StateBox, targetLabel, useNow } from './meta';

/**
 * Detalhe de uma notificação. Mostra só o que a API realmente tem: o que aconteceu (texto genérico), categoria, prioridade, horário,
 * leitura, referência da entidade e UMA ação: abrir a seção real do painel (destino da lista fechada). Sem botões de "resolver":
 * ler não resolve; o estado operacional por alerta ainda não existe.
 */
export function NotificationDetail({ id, onClose }: { id: string; onClose(): void }) {
  const stored = useNotifications((s) => s.byId[id]);
  const [state, setState] = useState<'loading' | 'ok' | 'missing' | 'error'>(stored && !stored.partial ? 'ok' : 'loading');
  const [busy, setBusy] = useState(false);
  const now = useNow();

  // sempre confere no servidor (autorização + dados completos); notificação inexistente, expirada ou de outra conta = resposta segura
  useEffect(() => {
    let alive = true;
    const g = useNotifications.getState().gen;
    setState(useNotifications.getState().byId[id] && !useNotifications.getState().byId[id].partial ? 'ok' : 'loading');
    notificationsApi.detail(id).then(
      async (r) => {
        if (!alive || g !== useNotifications.getState().gen) return;
        ingest([r.item], g);
        setState('ok');
        // abrir o detalhe = ver; marca como lida (a leitura não resolve nada no negócio)
        if (!r.item.read) await markRead([id]).catch(() => {});
      },
      (e) => {
        if (!alive) return;
        setState(e instanceof ApiError && (e.status === 404 || e.status === 403) ? 'missing' : 'error');
      },
    );
    return () => {
      alive = false;
    };
  }, [id]);

  const n = stored;
  const head = (
    <div className="fc-detail-head">
      <button className="fc-iconbtn fc-back" onClick={onClose} aria-label="Voltar">
        <ArrowLeft size={20} />
      </button>
      <h3>Detalhes</h3>
      <button className="fc-iconbtn fc-close-d" onClick={onClose} aria-label="Fechar detalhes">
        <X size={20} />
      </button>
    </div>
  );

  return (
    <aside className="fc-detail" aria-label="Detalhes da notificação">
      {head}
      <div className="fc-detail-body">
        {state === 'missing' && <StateBox tone="warn" title="Notificação indisponível">Ela não existe mais, já expirou ou não pertence a esta conta.</StateBox>}
        {state === 'error' && !n && <StateBox tone="bad" title="Não foi possível abrir">Verifique a conexão e tente de novo.</StateBox>}
        {state === 'loading' && !n && <Skeleton lines={4} />}
        {n && state !== 'missing' && (
          <>
            <div className="fc-d-top" style={{ ['--pc' as string]: `var(--p${n.priority})` }}>
              <span className="fc-d-ico">{categoryIcon(n.category)}</span>
              <div>
                <PriorityTag p={n.priority} />
                <h4>{n.title}</h4>
              </div>
            </div>
            <section>
              <h5>O que aconteceu</h5>
              <p>{n.body}</p>
              <p className="fc-muted">Por privacidade, o aviso é genérico: os detalhes ficam dentro da seção correspondente do painel, com login.</p>
            </section>
            <dl className="fc-facts">
              <div>
                <dt>Categoria</dt>
                <dd>{categoryLabel(n.category)}</dd>
              </div>
              <div>
                <dt>Prioridade</dt>
                <dd>
                  {n.priority === 0 ? 'P0' : `P${n.priority}`} · {['Crítico', 'Urgente', 'Pendência', 'Informativo', 'Concluído'][n.priority]}
                </dd>
              </div>
              <div>
                <dt>Quando</dt>
                <dd>
                  {fullDate(n.createdAt)} <span className="fc-muted">({relTime(n.createdAt, now)})</span>
                </dd>
              </div>
              <div>
                <dt>Leitura</dt>
                <dd>{n.read ? `Lida${n.readAt ? ` em ${fullDate(n.readAt)}` : ''}` : 'Não lida'}</dd>
              </div>
              {n.entityId && (
                <div>
                  <dt>Referência</dt>
                  <dd>
                    <code>…{n.entityId.slice(-6)}</code> <span className="fc-muted">(identificador interno)</span>
                  </dd>
                </div>
              )}
            </dl>
            <div className="fc-d-actions">
              <button className="fc-btn primary" onClick={() => openTarget({ target: isTarget(n.target) ? n.target : 'center', entityId: n.entityId })}>
                <ExternalLink size={16} /> {targetLabel(n.target)}
              </button>
              {!n.read && (
                <button
                  className="fc-btn"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await markRead([n.id]);
                    } catch (e) {
                      toast((e as Error).message || 'Não foi possível marcar como lida.');
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  <Check size={16} /> Marcar como lida
                </button>
              )}
            </div>
            <p className="fc-note">
              <Info size={14} aria-hidden /> Ler este aviso não resolve nada: um chamado, uma denúncia ou um apoio só mudam de estado na própria seção.
            </p>
          </>
        )}
      </div>
    </aside>
  );
}
