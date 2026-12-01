import { ChevronRight } from 'lucide-react';
import type { StoredNotification } from '../../store/notifications';
import { categoryIcon, categoryLabel, fullDate, PRIORITY_META, relTime, Skeleton, StateBox } from './meta';

/** Uma linha de notificação: faixa lateral na cor da prioridade, ícone da categoria, texto genérico do catálogo, horário relativo. */
export function NotificationRow({ n, now, selected, onOpen }: { n: StoredNotification; now: number; selected?: boolean; onOpen(id: string): void }) {
  const m = PRIORITY_META[n.priority];
  return (
    <li>
      <button type="button" className={`fc-row${n.read ? ' read' : ''}${selected ? ' selected' : ''}`} style={{ ['--pc' as string]: m.color }} onClick={() => onOpen(n.id)} aria-label={`${m.label}: ${n.title}${n.read ? '' : ' (não lida)'}`}>
        <span className="fc-row-ico" aria-hidden>
          {categoryIcon(n.category)}
        </span>
        <span className="fc-row-main">
          <span className="fc-row-top">
            <b className="fc-row-title">{n.title}</b>
            {!n.read && <i className="fc-unread" aria-hidden />}
          </span>
          <span className="fc-row-body">{n.body}</span>
          <span className="fc-row-meta">
            <span className="fc-ptag" style={{ ['--pc' as string]: m.color }}>
              <i aria-hidden /> {m.label}
            </span>
            <span>{categoryLabel(n.category)}</span>
            <time dateTime={n.createdAt} title={fullDate(n.createdAt)}>
              {relTime(n.createdAt, now)}
            </time>
          </span>
        </span>
        <ChevronRight size={18} className="fc-row-go" aria-hidden />
      </button>
    </li>
  );
}

interface ListProps {
  items: StoredNotification[];
  now: number;
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
  hasMore: boolean;
  engineReady: boolean;
  selectedId: string | null;
  onOpen(id: string): void;
  loadMore(): void;
  reload(): void;
  emptyTitle: string;
  emptyText: string;
  /** agrupa por dia (página Atividades) */
  groupByDay?: boolean;
}

const dayLabel = (iso: string, now: number) => {
  const d = new Date(iso);
  const t = new Date(now);
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  if (same(d, t)) return 'Hoje';
  if (same(d, new Date(now - 86_400_000))) return 'Ontem';
  return d.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' });
};

export function NotificationList(p: ListProps) {
  if (p.loading && !p.items.length) return <Skeleton lines={5} />;
  if (p.error && !p.items.length)
    return (
      <StateBox tone="bad" title="Não foi possível carregar" action={<button className="fc-btn" onClick={p.reload}>Tentar de novo</button>}>
        {p.error}
      </StateBox>
    );
  if (!p.items.length) return <StateBox tone="ok" title={p.emptyTitle}>{p.emptyText}</StateBox>;
  const rows: React.ReactNode[] = [];
  let lastDay = '';
  for (const n of p.items) {
    if (p.groupByDay) {
      const d = dayLabel(n.createdAt, p.now);
      if (d !== lastDay) {
        lastDay = d;
        rows.push(
          <li key={`d-${d}`} className="fc-day" aria-hidden>
            {d}
          </li>,
        );
      }
    }
    rows.push(<NotificationRow key={n.id} n={n} now={p.now} selected={p.selectedId === n.id} onOpen={p.onOpen} />);
  }
  return (
    <>
      <ul className="fc-list">{rows}</ul>
      {p.error && (
        <p className="fc-inline-err" role="alert">
          {p.error} <button className="fc-link" onClick={p.reload}>Tentar de novo</button>
        </p>
      )}
      {p.hasMore ? (
        <button className="fc-btn fc-more" onClick={p.loadMore} disabled={p.loadingMore}>
          {p.loadingMore ? 'Carregando…' : 'Carregar mais antigas'}
        </button>
      ) : (
        <p className="fc-end">Fim do histórico.</p>
      )}
    </>
  );
}
