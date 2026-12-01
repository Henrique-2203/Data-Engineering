import { useEffect, useState, type ReactNode } from 'react';
import { Activity, Archive, Bell, ClipboardList, Flag, Heart, LifeBuoy, Newspaper, Server, ShieldAlert, UserPlus } from 'lucide-react';
import { NOTIFICATION_TARGETS, PRIORITY_COLOR, type NotificationCategory, type NotificationItem, type NotificationPriority, type NotificationTarget } from '../../../../shared/notifications';
import { openModal } from '../../store/app';

/** Textos e ícones do Founder Center (pt-BR). Tudo vem de listas fechadas: nada de texto ou URL vindo do servidor vira rota. */
export const PRIORITY_META: Record<NotificationPriority, { label: string; short: string; color: string }> = {
  0: { label: 'Crítico', short: 'P0', color: PRIORITY_COLOR[0] },
  1: { label: 'Urgente', short: 'P1', color: PRIORITY_COLOR[1] },
  2: { label: 'Pendência', short: 'P2', color: PRIORITY_COLOR[2] },
  3: { label: 'Informativo', short: 'P3', color: PRIORITY_COLOR[3] },
  4: { label: 'Concluído', short: 'P4', color: PRIORITY_COLOR[4] },
};

export const CATEGORY_META: Record<string, { label: string; icon: ReactNode }> = {
  security: { label: 'Segurança', icon: <ShieldAlert size={18} /> },
  infra: { label: 'Infraestrutura', icon: <Server size={18} /> },
  reports: { label: 'Denúncias', icon: <Flag size={18} /> },
  support: { label: 'Suporte', icon: <LifeBuoy size={18} /> },
  apoio: { label: 'Apoios', icon: <Heart size={18} /> },
  signups: { label: 'Novas contas', icon: <UserPlus size={18} /> },
  waitlist: { label: 'Lista de espera', icon: <ClipboardList size={18} /> },
  stream_health: { label: 'Saúde das transmissões', icon: <Activity size={18} /> },
  backups: { label: 'Backups', icon: <Archive size={18} /> },
  daily: { label: 'Resumo diário', icon: <Newspaper size={18} /> },
};
export const categoryLabel = (c: string) => CATEGORY_META[c]?.label ?? 'Outros';
export const categoryIcon = (c: string) => CATEGORY_META[c]?.icon ?? <Bell size={18} />;

/** Grupos da página Atividades (cada grupo vira um filtro de categorias feito no SERVIDOR). */
export const ACTIVITY_GROUPS: { id: string; label: string; categories: NotificationCategory[] }[] = [
  { id: 'growth', label: 'Crescimento', categories: ['signups', 'waitlist'] },
  { id: 'community', label: 'Comunidade', categories: ['reports'] },
  { id: 'support', label: 'Suporte', categories: ['support'] },
  { id: 'security', label: 'Segurança', categories: ['security'] },
  { id: 'apoio', label: 'Apoios', categories: ['apoio'] },
  { id: 'infra', label: 'Infraestrutura', categories: ['infra', 'stream_health'] },
  { id: 'backups', label: 'Backups', categories: ['backups'] },
];

/** Destinos fechados → aba do painel completo (ou a própria central de alertas). */
const LEGACY_TAB: Record<NotificationTarget, string | null> = {
  'admin:support': 'support',
  'admin:reports': 'open',
  'admin:apoio': 'apoio',
  'admin:waitlist': 'waitlist',
  'admin:users': 'signups',
  'admin:system': 'system',
  'admin:health': 'health',
  'admin:backups': 'system',
  center: null,
};
const TARGET_LABEL: Record<NotificationTarget, string> = {
  'admin:support': 'Abrir Suporte',
  'admin:reports': 'Abrir Denúncias',
  'admin:apoio': 'Abrir Apoios',
  'admin:waitlist': 'Abrir Lista de espera',
  'admin:users': 'Abrir Novas contas',
  'admin:system': 'Abrir Sistema',
  'admin:health': 'Abrir Saúde',
  'admin:backups': 'Abrir Sistema (backups)',
  center: 'Ver na central de alertas',
};
export const isTarget = (t: unknown): t is NotificationTarget => typeof t === 'string' && (NOTIFICATION_TARGETS as readonly string[]).includes(t);
export const targetLabel = (t: unknown) => TARGET_LABEL[isTarget(t) ? t : 'center'];
export const targetTab = (t: unknown) => LEGACY_TAB[isTarget(t) ? t : 'center'];

/** Abre o painel completo na aba do destino (nunca uma URL: só a lista fechada). Destino desconhecido cai na central. */
export function openTarget(n: Pick<NotificationItem, 'target'> & { entityId?: string | null }) {
  const tab = targetTab(n.target);
  // chamado: abre DIRETO a conversa do chamado relacionado (o servidor autoriza; id inválido é ignorado)
  const ticketId = n.target === 'admin:support' && n.entityId && /^[\w-]{1,64}$/.test(n.entityId) ? n.entityId : undefined;
  if (tab) openModal({ kind: 'adminReports', tab, ticketId });
  else openModal({ kind: 'founder', tab: 'alerts' });
}

const rtf = new Intl.RelativeTimeFormat('pt-BR', { numeric: 'auto' });
/** "há 5 min", "ontem"... (o horário completo vai no title e no detalhe) */
export function relTime(iso: string, now = Date.now()) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '—';
  const s = Math.round((t - now) / 1000);
  const a = Math.abs(s);
  if (a < 45) return 'agora';
  if (a < 3600) return rtf.format(Math.round(s / 60), 'minute');
  if (a < 86400) return rtf.format(Math.round(s / 3600), 'hour');
  if (a < 7 * 86400) return rtf.format(Math.round(s / 86400), 'day');
  return new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
}
export const fullDate = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'long', timeStyle: 'short' });

/** Relógio de 1 min só para atualizar horários relativos na tela (sem rede). */
export function useNow(ms = 60_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export function PriorityTag({ p }: { p: NotificationPriority }) {
  const m = PRIORITY_META[p];
  return (
    <span className="fc-ptag" style={{ ['--pc' as string]: m.color }}>
      <i aria-hidden /> {m.label}
    </span>
  );
}

export function Skeleton({ lines = 3 }: { lines?: number }) {
  return (
    <div className="fc-skel" aria-busy="true" aria-label="Carregando">
      {Array.from({ length: lines }, (_, i) => (
        <i key={i} style={{ width: `${90 - i * 12}%` }} />
      ))}
    </div>
  );
}

/** Estado vazio/erro/aviso padronizado (cada situação diz exatamente o que aconteceu). */
export function StateBox({ tone = 'info', icon, title, children, action }: { tone?: 'info' | 'ok' | 'warn' | 'bad'; icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className={`fc-state ${tone}`} role={tone === 'bad' ? 'alert' : 'status'}>
      {icon && <span className="fc-state-icon">{icon}</span>}
      <div>
        <strong>{title}</strong>
        {children && <p>{children}</p>}
        {action && <div className="fc-state-action">{action}</div>}
      </div>
    </div>
  );
}
