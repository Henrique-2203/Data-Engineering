import { AlertTriangle, ArrowRight, Bell, CheckCircle2, CircleHelp, Clock, RefreshCw, Siren, TrendingUp } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { openModal, useApp } from '../../store/app';
import { buildCards, buildIndicators, loadOps, platformStatus, useOps, type OpsCard, type Period, type PlatformKind } from '../../store/founderOps';
import { byNewest, useNotifications } from '../../store/notifications';
import { NotificationRow } from './NotificationList';
import { PRIORITY_META, PriorityTag, relTime, Skeleton, StateBox, categoryLabel, useNow } from './meta';

const nf = new Intl.NumberFormat('pt-BR');
const greeting = (d: Date) => (d.getHours() < 12 ? 'Bom dia!' : d.getHours() < 18 ? 'Boa tarde!' : 'Boa noite!');

type Go = (tab: 'alerts' | 'activity', filter?: { priority?: 0 | 1 | 2; unread?: boolean }) => void;

const STATUS_ICON: Record<PlatformKind, React.ReactNode> = {
  loading: <Clock size={18} />,
  ok: <CheckCircle2 size={18} />,
  issues: <AlertTriangle size={18} />,
  partial: <CircleHelp size={18} />,
  unknown: <CircleHelp size={18} />,
  stale: <Clock size={18} />,
};

function Spark({ values }: { values: number[] }) {
  const max = Math.max(1, ...values);
  const w = 100;
  const h = 28;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * w},${h - 2 - (v / max) * (h - 6)}`).join(' ');
  return (
    <svg className="fc-spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden>
      <polyline points={pts} fill="none" stroke="#3ddc97" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function OpsCardView({ c, go, loading }: { c: OpsCard; go: Go; loading: boolean }) {
  const m = PRIORITY_META[c.priority];
  const title = ['Críticos', 'Urgentes', 'Pendências'][c.priority];
  return (
    <article className="fc-ops" style={{ ['--pc' as string]: m.color }} aria-label={title}>
      <button className="fc-ops-main" onClick={() => go('alerts', { priority: c.priority })} aria-label={`${title}: ver alertas ${m.label.toLowerCase()}s`}>
        <span className="fc-ops-label">
          <i aria-hidden /> {title} <small>{m.short}</small>
        </span>
        <strong className="fc-ops-value">{loading ? <span className="fc-skel-num" /> : c.value === null ? <span title="Indisponível">—</span> : nf.format(c.value)}</strong>
        <span className="fc-ops-sub">{loading ? 'consultando…' : c.value === null ? 'indisponível' : c.limited ? 'parcial' : c.value === 1 ? 'em aberto agora' : 'em aberto agora'}</span>
      </button>
      {!loading && c.note && <p className="fc-ops-note">{c.note}</p>}
      {c.rows.length > 0 && (
        <ul className="fc-ops-rows">
          {c.rows.map((r) => (
            <li key={r.label}>
              <button className="fc-link" onClick={() => openModal({ kind: 'adminReports', tab: r.tab })}>
                {r.label}
              </button>
              <b>{r.n}</b>
            </li>
          ))}
        </ul>
      )}
      <div className="fc-ops-foot">
        <span className="fc-unreadpill" title="Notificações não lidas desta prioridade (não é o mesmo que pendência em aberto)">
          <Bell size={13} aria-hidden /> {c.unreadNotifications === null ? 'não lidas: —' : `${c.unreadNotifications} não lida${c.unreadNotifications === 1 ? '' : 's'}`}
        </span>
      </div>
    </article>
  );
}

export function FounderOverview({ go, onOpen }: { go: Go; onOpen(id: string): void }) {
  const me = useApp((s) => s.me);
  const connected = useApp((s) => s.connected);
  const engine = useNotifications((s) => s.engine);
  const lastSync = useNotifications((s) => s.lastSyncAt);
  const byId = useNotifications((s) => s.byId);
  const ops = useOps();
  const now = useNow();
  const [period, setPeriod] = useState<Period>('7');

  // consulta ao abrir (e quando o motor fica pronto); depois só por evento: botão, recuperação de notificações ou reconexão
  useEffect(() => {
    if (engine === 'unknown' || engine === 'loading') return;
    void loadOps({ engine: engine === 'ready' });
  }, [engine]);
  const firstSync = useRef(lastSync);
  useEffect(() => {
    if (lastSync === firstSync.current || engine !== 'ready') return;
    firstSync.current = lastSync;
    const t = setTimeout(() => void loadOps({ engine: true }), 1500);
    return () => clearTimeout(t);
  }, [lastSync, engine]);

  const cards = useMemo(() => buildCards(ops), [ops]);
  const status = useMemo(() => platformStatus(ops, now), [ops, now]);
  const stats = ops.stats.state === 'ok' ? ops.stats.data : ops.stats.state === 'error' ? ops.stats.last?.data : undefined;
  const apoio = ops.apoio.state === 'ok' ? ops.apoio.data : ops.apoio.state === 'error' ? ops.apoio.last?.data : undefined;
  const indicators = useMemo(() => buildIndicators(stats, apoio, period), [stats, apoio, period]);

  const recent = useMemo(() => Object.values(byId).filter((n) => n.scope === 'admin').sort(byNewest).slice(0, 5), [byId]);
  const critical = useMemo(() => Object.values(byId).filter((n) => n.scope === 'admin' && n.priority === 0 && !n.read).sort(byNewest)[0], [byId]);

  const loading = (k: keyof typeof ops) => (ops[k] as { state: string }).state === 'loading';
  const urgentLoading = loading('reports') && loading('system');
  const pendingLoading = loading('reports') && loading('support') && loading('apoio') && loading('capacity');
  const allClear = !pendingLoading && !urgentLoading && cards[1].value === 0 && cards[2].value === 0 && !cards[1].limited && !cards[2].limited;
  const failed = (['reports', 'support', 'apoio', 'capacity', 'system', 'stats'] as const).filter((k) => ops[k].state === 'error');
  const updatedAt = Math.max(0, ...(['capacity', 'system', 'reports', 'support', 'apoio'] as const).map((k) => (ops[k].state === 'ok' ? (ops[k] as { at: number }).at : 0)));

  return (
    <div className="fc-home">
      {/* 2. saudação e status real da plataforma */}
      <section className="fc-hello" aria-label="Saudação e status da plataforma">
        <div>
          <h2>
            {greeting(new Date(now))} {me?.displayName ? <span className="fc-name">{me.displayName.split(' ')[0]}</span> : null}
          </h2>
          <p className="fc-muted">{new Date(now).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
        </div>
        <div className={`fc-status ${status.kind}`} role="status">
          <span className="fc-status-ico">{STATUS_ICON[status.kind]}</span>
          <div>
            <b>{status.title}</b>
            <p>{status.detail}</p>
            {status.problems.length > 0 && (
              <ul>
                {status.problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            )}
          </div>
          <button className="fc-iconbtn" aria-label="Atualizar indicadores" title={updatedAt ? `Atualizado ${relTime(new Date(updatedAt).toISOString(), now)}` : 'Atualizar'} disabled={ops.loading} onClick={() => void loadOps({ engine: engine === 'ready' })}>
            <RefreshCw size={16} className={ops.loading ? 'spin' : ''} />
          </button>
        </div>
      </section>
      {!connected && (
        <StateBox tone="warn" title="Sem conexão em tempo real">
          Os dados abaixo são da última consulta{updatedAt ? ` (${relTime(new Date(updatedAt).toISOString(), now)})` : ''}. Quando a conexão voltar, tudo é atualizado sozinho.
        </StateBox>
      )}
      {failed.length > 0 && (
        <StateBox tone="bad" title="Parte dos dados não carregou" action={<button className="fc-btn" onClick={() => void loadOps({ engine: engine === 'ready' })}>Tentar de novo</button>}>
          Sem resposta de: {failed.map((k) => ({ reports: 'denúncias', support: 'suporte', apoio: 'apoios', capacity: 'capacidade', system: 'sistema', stats: 'números' })[k]).join(', ')}. Esses itens aparecem como indisponíveis (não como zero).
        </StateBox>
      )}

      {/* 3. destaque de incidente crítico: só com um acontecimento P0 real */}
      {critical && (
        <section className="fc-critical" aria-label="Incidente crítico">
          <Siren size={22} aria-hidden />
          <div>
            <div className="fc-critical-top">
              <PriorityTag p={0} /> <span className="fc-muted">{categoryLabel(critical.category)} · {relTime(critical.createdAt, now)}</span>
            </div>
            <h3>{critical.title}</h3>
            <p>{critical.body}</p>
          </div>
          <button className="fc-btn primary" onClick={() => onOpen(critical.id)}>
            Investigar <ArrowRight size={16} />
          </button>
        </section>
      )}

      {/* 4. central de operações (ANTES do crescimento) */}
      <section aria-labelledby="fc-ops-h">
        <div className="fc-sec-head">
          <h3 id="fc-ops-h">Central de operações</h3>
          <span className="fc-muted">pendências reais, não notificações</span>
        </div>
        <div className="fc-ops-grid">
          {cards.map((c, i) => (
            <OpsCardView key={i} c={c} go={go} loading={i === 0 ? false : i === 1 ? urgentLoading : pendingLoading} />
          ))}
        </div>
        {allClear && (
          <StateBox tone="ok" icon={<CheckCircle2 size={20} />} title="Tudo em dia">
            Nenhuma pendência operacional encontrada nas fontes consultadas (denúncias, suporte, apoios, limites do plano, backups e e-mail).
          </StateBox>
        )}
      </section>

      {/* 5. indicadores de crescimento */}
      <section aria-labelledby="fc-growth-h">
        <div className="fc-sec-head">
          <h3 id="fc-growth-h">
            <TrendingUp size={16} aria-hidden /> Crescimento
          </h3>
          <div className="fc-seg small" role="radiogroup" aria-label="Período">
            {(
              [
                ['today', 'Hoje'],
                ['7', '7 dias'],
                ['30', '30 dias'],
              ] as [Period, string][]
            ).map(([id, label]) => (
              <button key={id} role="radio" aria-checked={period === id} className={period === id ? 'on' : ''} onClick={() => setPeriod(id)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="fc-growth-grid">
          {indicators.map((i) => {
            const src = i.id === 'apoio' ? ops.apoio : ops.stats;
            const isLoading = src.state === 'loading';
            return (
              <article key={i.id} className="fc-ind">
                <span className="fc-ind-label">{i.label}</span>
                <strong className="fc-ind-value">{isLoading ? <span className="fc-skel-num" /> : i.value === null ? <span title="Indisponível">—</span> : nf.format(i.value)}</strong>
                <span className="fc-ind-hint">{isLoading ? 'consultando…' : i.value === null ? 'indisponível (falha na consulta)' : i.hint}</span>
                {i.spark && i.spark.length > 1 && <Spark values={i.spark} />}
              </article>
            );
          })}
        </div>
      </section>

      {/* 6. atividades recentes */}
      <section aria-labelledby="fc-recent-h">
        <div className="fc-sec-head">
          <h3 id="fc-recent-h">Atividades recentes</h3>
          <button className="fc-link" onClick={() => go('activity')}>
            Ver todas <ArrowRight size={14} />
          </button>
        </div>
        {engine === 'off' && <StateBox title="Notificações desativadas">As atividades aparecem quando o motor de notificações for ligado.</StateBox>}
        {engine === 'denied' && <StateBox tone="warn" title="Sem permissão">Esta conta não faz mais parte da equipe.</StateBox>}
        {engine === 'error' && <StateBox tone="bad" title="Não foi possível consultar as notificações">Tente atualizar em instantes.</StateBox>}
        {(engine === 'loading' || engine === 'unknown') && <Skeleton lines={3} />}
        {engine === 'ready' && recent.length === 0 && <StateBox title="Nenhuma atividade ainda">Quando algo acontecer, aparece aqui.</StateBox>}
        {engine === 'ready' && recent.length > 0 && (
          <ul className="fc-list">
            {recent.map((n) => (
              <NotificationRow key={n.id} n={n} now={now} onOpen={onOpen} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
