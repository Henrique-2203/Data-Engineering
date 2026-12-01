import { Bell } from 'lucide-react';
import { useMemo } from 'react';
import { openModal, useApp } from '../../store/app';
import { useNotifications } from '../../store/notifications';

/**
 * Sino administrativo: só para a equipe e só com o motor ligado. O número é o contador REAL do servidor (não lidas do escopo
 * administrativo), nunca mensagens não lidas nem notificações pessoais. Fica destacado quando há não lida urgente (P0/P1) carregada.
 */
export function NotificationBell({ onClick, className = '' }: { onClick?: () => void; className?: string }) {
  const admin = useApp((s) => s.isPlatformAdmin);
  const engine = useNotifications((s) => s.engine);
  const unread = useNotifications((s) => s.unreadAdmin);
  const byId = useNotifications((s) => s.byId);
  const urgent = useMemo(() => Object.values(byId).some((n) => n.scope === 'admin' && !n.read && n.priority <= 1), [byId]);
  if (!admin || engine !== 'ready') return null;
  const label = unread ? `Alertas da equipe: ${unread} não lida${unread === 1 ? '' : 's'}${urgent ? ', com item urgente' : ''}` : 'Alertas da equipe';
  return (
    <button type="button" className={`icon-btn fc-bell${urgent ? ' urgent' : ''} ${className}`} aria-label={label} title={label} onClick={onClick ?? (() => openModal({ kind: 'founder', tab: 'alerts' }))}>
      <Bell size={20} />
      {!!unread && <span className="fc-bell-badge">{unread > 99 ? '99+' : unread}</span>}
    </button>
  );
}
