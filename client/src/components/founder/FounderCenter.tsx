import { Bell, Home, ListChecks, LayoutPanelLeft, SlidersHorizontal, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { closeModal, openModal, useApp } from '../../store/app';
import { setViewContext } from '../../lib/socket';
import { initNotifications, syncNotifications, useNotifications } from '../../store/notifications';
import { Avatar } from '../Avatar';
import './founder.css';
import { FounderActivity } from './FounderActivity';
import { FounderAlerts } from './FounderAlerts';
import { FounderOverview } from './FounderOverview';
import { FounderPreferences } from './FounderPreferences';
import { NotificationDetail } from './NotificationDetail';
import { OccurrenceDetail } from './OccurrenceDetail';
import { setFounderOpen } from '../../store/founderOps';
import { NotificationBell } from './NotificationBell';
import { relTime, StateBox, useNow } from './meta';

type Tab = 'home' | 'alerts' | 'activity' | 'settings';
const NAV: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: 'home', label: 'Início', icon: <Home size={22} /> },
  { id: 'alerts', label: 'Alertas', icon: <Bell size={22} /> },
  { id: 'activity', label: 'Atividades', icon: <ListChecks size={22} /> },
  { id: 'settings', label: 'Ajustes', icon: <SlidersHorizontal size={22} /> },
];
const TITLE: Record<Tab, string> = { home: 'Início', alerts: 'Central de alertas', activity: 'Atividades', settings: 'Preferências' };

/** Avisa quando os dados podem estar velhos (sem conexão em tempo real ou falha ao sincronizar). */
function SyncBanner() {
  const connected = useApp((s) => s.connected);
  const engine = useNotifications((s) => s.engine);
  const syncError = useNotifications((s) => s.syncError);
  const last = useNotifications((s) => s.lastSyncAt);
  const now = useNow();
  if (engine !== 'ready') return null;
  if (syncError)
    return (
      <StateBox tone="bad" title="Não foi possível atualizar" action={<button className="fc-btn" onClick={() => void syncNotifications()}>Tentar de novo</button>}>
        {syncError} Os dados abaixo podem estar desatualizados{last ? ` (última atualização ${relTime(new Date(last).toISOString(), now)})` : ''}.
      </StateBox>
    );
  if (!connected)
    return (
      <StateBox tone="warn" title="Sem conexão em tempo real">
        Mostrando o último estado{last ? ` (${relTime(new Date(last).toISOString(), now)})` : ''}. Ao reconectar, o que faltou é recuperado automaticamente.
      </StateBox>
    );
  return null;
}

/**
 * Founder Center: a visão do fundador dentro do Resenha (não é outro app). Quatro áreas (Início, Alertas, Atividades, Ajustes),
 * barra inferior no celular e menu lateral no computador. O painel completo da equipe continua acessível (botão do menu).
 */
export function FounderCenter({ tab: initialTab, notificationId, filter }: { tab?: Tab; notificationId?: string; filter?: { priority?: 0 | 1 | 2; unread?: boolean } }) {
  const me = useApp((s) => s.me);
  const admin = useApp((s) => s.isPlatformAdmin);
  const engine = useNotifications((s) => s.engine);
  const unread = useNotifications((s) => s.unreadAdmin);
  const [tab, setTab] = useState<Tab>(initialTab ?? (notificationId ? 'alerts' : 'home'));
  const [selected, setSelected] = useState<string | null>(notificationId ?? null);
  const [selectedOcc, setSelectedOcc] = useState<string | null>(null);
  // ocorrência e notificação nunca ficam abertas juntas (um painel de detalhes só)
  const hasDetail = !!selected || !!selectedOcc;
  const [alertsKey, setAlertsKey] = useState(0);
  const [alertsFilter, setAlertsFilter] = useState(filter);
  const scroller = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  // leitores de tela e teclado começam dentro da janela
  useEffect(() => {
    root.current?.focus({ preventScroll: true });
  }, []);
  // trocar de área volta ao topo (a rolagem é do contêiner, que é o mesmo)
  useEffect(() => {
    scroller.current?.scrollTo(0, 0);
  }, [tab, alertsKey]);

  useEffect(() => {
    setFounderOpen(true);
    return () => setFounderOpen(false);
  }, []);
  // informa ao servidor o que esta instalação está vendo (só informativo para decidir avisos; nunca autoriza nada)
  useEffect(() => {
    setViewContext(`founder-${tab}`);
    return () => setViewContext(null);
  }, [tab]);
  useEffect(() => {
    if (admin && (engine === 'unknown' || engine === 'error')) void initNotifications();
  }, [admin, engine]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('.ask-backdrop')) return;
      if (selected || selectedOcc) {
        setSelected(null);
        setSelectedOcc(null);
      } else closeModal();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected, selectedOcc]);

  // a autorização real é do servidor; aqui só evita mostrar a tela a quem não é da equipe
  if (!admin)
    return (
      <div className="fc" role="dialog" aria-modal="true" aria-label="Founder Center">
        <div className="fc-denied">
          <StateBox tone="warn" title="Área da equipe">Esta área é só para a equipe do Resenha.</StateBox>
          <button className="fc-btn" onClick={closeModal}>Fechar</button>
        </div>
      </div>
    );

  const go = (t: Tab, f?: { priority?: 0 | 1 | 2; unread?: boolean }) => {
    if (t === 'alerts') {
      setAlertsFilter(f);
      setAlertsKey((k) => k + 1);
    }
    setSelected(null);
    setSelectedOcc(null);
    setTab(t);
  };
  const open = (id: string) => {
    setSelectedOcc(null);
    setSelected(id);
  };
  const openOcc = (id: string) => {
    setSelected(null);
    setSelectedOcc(id);
  };

  let page: ReactNode;
  if (tab === 'home') page = <FounderOverview go={(t, f) => go(t, f)} onOpen={open} onOpenOccurrence={openOcc} />;
  else if (tab === 'alerts') page = <FounderAlerts key={alertsKey} initial={alertsFilter} selectedId={selected} selectedOccId={selectedOcc} onOpen={open} onOpenOccurrence={openOcc} />;
  else if (tab === 'activity') page = <FounderActivity selectedId={selected} onOpen={open} />;
  else page = <FounderPreferences />;

  return (
    <div className={`fc${hasDetail || tab === 'alerts' || tab === 'activity' ? ' with-detail' : ''}`} role="dialog" aria-modal="true" aria-label="Founder Center" tabIndex={-1} ref={root}>
      <aside className="fc-side" aria-label="Founder Center">
        <div className="fc-brand">
          <img src="/icon.svg" alt="" width={32} height={32} />
          <div>
            <b>Resenha</b>
            <span>Founder Center</span>
          </div>
        </div>
        <nav aria-label="Seções do Founder Center">
          {NAV.map((n) => (
            <button key={n.id} className={tab === n.id ? 'active' : ''} aria-current={tab === n.id ? 'page' : undefined} onClick={() => go(n.id)}>
              {n.icon}
              <span>{n.label}</span>
              {n.id === 'alerts' && !!unread && <b className="fc-count">{unread > 99 ? '99+' : unread}</b>}
            </button>
          ))}
        </nav>
        <button className="fc-fullpanel" onClick={() => openModal({ kind: 'adminReports' })}>
          <LayoutPanelLeft size={18} /> <span>Painel da equipe completo</span>
        </button>
      </aside>

      <div className="fc-body">
        <header className="fc-header">
          <div className="fc-brand mini">
            <img src="/icon.svg" alt="" width={28} height={28} />
            <div>
              <b>Resenha</b>
              <span>Founder Center</span>
            </div>
          </div>
          <h1 className="fc-title">{TITLE[tab]}</h1>
          <div className="fc-header-actions">
            <NotificationBell onClick={() => go('alerts', { unread: true })} />
            <button className="fc-iconbtn" aria-label="Meu perfil e configurações" title="Meu perfil" onClick={() => openModal({ kind: 'userSettings' })}>
              {me ? <Avatar user={me} size={28} /> : null}
            </button>
            <button className="fc-iconbtn" aria-label="Fechar Founder Center" title="Fechar (Esc)" onClick={closeModal}>
              <X size={22} />
            </button>
          </div>
        </header>
        <div className="fc-scroll" ref={scroller}>
          <main className={`fc-content${hasDetail ? ' has-detail' : ''}`}>
            <SyncBanner />
            {page}
            <button className="fc-btn fc-fullpanel-m" onClick={() => openModal({ kind: 'adminReports' })}>
              <LayoutPanelLeft size={16} /> Painel da equipe completo
            </button>
          </main>
        </div>
      </div>

      {!hasDetail && (tab === 'alerts' || tab === 'activity') && (
        <aside className="fc-detail-empty" aria-label="Detalhes">
          <p>Selecione um item da lista para ver os detalhes aqui.</p>
        </aside>
      )}
      {hasDetail && (
        <>
          <div className="fc-detail-backdrop" onClick={() => { setSelected(null); setSelectedOcc(null); }} />
          {selectedOcc ? <OccurrenceDetail key={selectedOcc} id={selectedOcc} onClose={() => setSelectedOcc(null)} /> : <NotificationDetail key={selected!} id={selected!} onClose={() => setSelected(null)} />}
        </>
      )}

      <nav className="fc-bottom" aria-label="Navegação do Founder Center">
        {NAV.map((n) => (
          <button key={n.id} className={tab === n.id ? 'active' : ''} aria-current={tab === n.id ? 'page' : undefined} onClick={() => go(n.id)}>
            <span className="fc-bn-ico">
              {n.icon}
              {n.id === 'alerts' && !!unread && <b className="fc-count">{unread > 99 ? '99+' : unread}</b>}
            </span>
            <span>{n.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
