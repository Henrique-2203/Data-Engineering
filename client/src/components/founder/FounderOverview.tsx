import { ArrowRight, CheckCircle2, Siren, TrendingUp } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { openModal, useApp } from '../../store/app';
import { allClear, buildCards, buildHighlight, buildIndicators, loadOps, platformStatus, useOps, view, type Period } from '../../store/founderOps';
import { byNewest, useNotifications } from '../../store/notifications';
import { OpsCenter } from './OpsCenter';
import { NotificationRow } from './NotificationList';
import { StatusBar } from './StatusBar';
import { PriorityTag, relTime, Skeleton, StateBox, categoryLabel, useNow } from './meta';

const nf = new Intl.NumberFormat('pt-BR');
const greeting = (d: Date) => (d.getHours() < 12 ? 'Bom dia!' : d.getHours() < 18 ? 'Boa tarde!' : 'Boa noite!');

type Go = (tab: 'alerts' | 'activity', filter?: { priority?: 0 | 1 | 2; unread?: boolean }) => void;

/** Texto de "Tudo em dia": diz o que foi monitorado e o que não é (sem prometer o que não é vigiado). */
function allClearText(ops: ReturnType<typeof useOps.getState>) {
  const cov = view(ops.occ).data?.coverage;
  if (!cov) return 'Nenhuma pendência operacional encontrada nas fontes consultadas (denúncias, suporte, apoios, limites do plano, backups e e-mail).';
  const on = cov.filter((d) => d.state !== 'unavailable').map((d) => d.label.toLowerCase());
  const off = cov.filter((d) => d.state === 'unavailable' && d.id !== 'server').map((d) => d.label.toLowerCase());
  return `Nenhuma pendência operacional encontrada nos monitores ativos (${on.join(', ')}).${off.length ? ` Sem monitoramento: ${off.join(', ')}.` : ''}`;
}

function Spark({ values, note }: { values: number[]; note?: string }) {
  const max = Math.max(1, ...values);
  const w = 100;
  const h = 28;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * w},${h - 2 - (v / max) * (h - 6)}`).join(' ');
  return (
    <svg className="fc-spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role={note ? 'img' : undefined} aria-label={note} aria-hidden={note ? undefined : true}>
      {note && <title>{note}</title>}
      <polyline points={pts} fill="none" stroke="#3ddc97" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function FounderOverview({ go, onOpen, onOpenOccurrence }: { go: Go; onOpen(id: string): void; onOpenOccurrence(id: string): void }) {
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
  // as estatísticas e os apoios são fontes independentes: cada indicador usa só o que precisa e só o dado que existe
  const stats = view(ops.stats).data;
  const apoio = view(ops.apoio).data;
  const indicators = useMemo(() => buildIndicators(stats, apoio, period, now), [stats, apoio, period, now]);

  const recent = useMemo(() => Object.values(byId).filter((n) => n.scope === 'admin').sort(byNewest).slice(0, 5), [byId]);
  const p0 = useMemo(() => Object.values(byId).filter((n) => n.scope === 'admin' && n.priority === 0 && !n.read).sort(byNewest)[0], [byId]);
  const highlight = useMemo(() => buildHighlight(ops, p0 ? { id: p0.id, title: p0.title, body: p0.body } : undefined), [ops, p0]);

  const isLoading = (...k: (keyof typeof ops)[]) => k.every((x) => (ops[x] as { state: string }).state === 'loading');
  const cardLoading = [false, isLoading('reports', 'system'), isLoading('reports', 'support', 'apoio', 'capacity')];
  const clear = allClear(ops);
  const failed = (['reports', 'support', 'apoio', 'capacity', 'system', 'stats'] as const).filter((k) => ops[k].state === 'error');
  const refresh = () => void loadOps({ engine: engine === 'ready', fresh: true });

  return (
    <div className="fc-home">
      {/* 2. saudação e status real da plataforma (compacto) */}
      <section className="fc-hello" aria-label="Saudação e status da plataforma">
        <div>
          <h2>
            {greeting(new Date(now))} {me?.displayName ? <span className="fc-name">{me.displayName.split(' ')[0]}</span> : null}
          </h2>
          <p className="fc-muted">{new Date(now).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
        </div>
        <StatusBar status={status} now={now} busy={ops.loading} onRefresh={refresh} />
      </section>
      {!connected && (
        <StateBox tone="warn" title="Sem conexão em tempo real">
          Os dados são da última consulta. Quando a conexão voltar, tudo é atualizado sozinho.
        </StateBox>
      )}
      {failed.length > 0 && (
        <StateBox tone="bad" title="Parte dos dados não carregou" action={<button className="fc-btn" onClick={refresh}>Tentar de novo</button>}>
          Sem resposta de: {failed.map((k) => ({ reports: 'denúncias', support: 'suporte', apoio: 'apoios', capacity: 'capacidade', system: 'sistema', stats: 'números' })[k]).join(', ')}. O que dependia disso aparece como indisponível, desatualizado ou parcial (nunca como zero).
        </StateBox>
      )}

      {/* 3. destaque: só com dado real. "Ativo" = a entidade continua aberta agora; "recebido" = só há o aviso */}
      {highlight && (
        <section className={`fc-critical ${highlight.kind} p${highlight.priority}`} aria-label={highlight.kind === 'active' ? 'Problema em aberto' : 'Aviso crítico recebido'}>
          <Siren size={20} aria-hidden />
          <div>
            <div className="fc-critical-top">
              <PriorityTag p={highlight.priority} /> <span className="fc-muted">{highlight.kind === 'active' ? 'em aberto agora' : 'aviso recebido'}</span>
            </div>
            <h3>{highlight.title}</h3>
            <p>{highlight.text}</p>
          </div>
          <button className="fc-btn primary" onClick={() => (highlight.occurrenceId ? onOpenOccurrence(highlight.occurrenceId) : highlight.notificationId ? onOpen(highlight.notificationId) : openModal({ kind: 'adminReports', tab: highlight.tab }))}>
            {highlight.kind === 'active' ? 'Analisar' : 'Ver aviso'} <ArrowRight size={16} />
          </button>
        </section>
      )}

      {/* 4. central de operações (ANTES do crescimento) */}
      <section aria-labelledby="fc-ops-h">
        <div className="fc-sec-head">
          <h3 id="fc-ops-h">Central de operações</h3>
          <span className="fc-muted">pendências reais</span>
        </div>
        <OpsCenter cards={cards} loading={cardLoading} go={(t, f) => go(t, f)} onOpenOccurrence={onOpenOccurrence} />
        {clear && (
          <StateBox tone="ok" icon={<CheckCircle2 size={20} />} title="Tudo em dia">
            {allClearText(ops)}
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
                {i.spark && i.spark.length > 1 && <Spark values={i.spark} note={i.sparkNote} />}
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
              <NotificationRow key={n.id} n={n} now={now} onOpen={onOpen} variant="activity" />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
