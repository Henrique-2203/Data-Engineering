import { useCallback, useEffect, useState } from 'react';
import { PhoneCamera } from './components/PhoneCam';
import type { DmChannel, Friend, Guild, PublicUser } from '../../shared/types';
import { api, hasSession, markSession, migrateLegacySession, setUnauthorizedHandler } from './lib/api';
import { connectSocket, disconnectSocket, refreshBlocks } from './lib/socket';
import { findChannel, goHome, openModal, selectChannel, selectGuild, setDms, setFriends, setGuilds, useApp } from './store/app';
import { disablePush, initPush, pushActive } from './lib/push';
import { androidPushLogout, initAndroidPush } from './lib/androidPush';
import { pendingChangelog } from './components/Changelog';
import { initHealth } from './lib/health';
import { isNotificationId, openNotificationById } from './store/notifications';

let healthStarted = false;
const initHealthOnce = () => {
  if (healthStarted) return;
  healthStarted = true;
  initHealth();
};
import { voice } from './voice/engine';
import { AuthScreen } from './components/AuthScreen';
import { Layout } from './components/Layout';
import { LegalPage, type LegalKind } from './components/LegalPage';
import { Landing } from './components/Landing';
import { isDesktop } from './lib/desktop';

/** /privacidade e /termos são páginas públicas (abrem sem login). */
const legalPage = /^\/(privacidade|termos|seguranca|suporte)\/?$/.exec(location.pathname)?.[1] as LegalKind | undefined;

/** Lê /invite/:code da URL (link de convite) e limpa a barra de endereço. */
function takeInviteFromUrl(): string | null {
  const m = /^\/invite\/([\w-]+)/.exec(location.pathname);
  if (!m) return null;
  history.replaceState(null, '', '/app');
  return m[1];
}

const pendingInvite = { code: takeInviteFromUrl() };

/** /?canal=ID: veio de um toque numa notificação do celular */
function takeChannelFromUrl(): string | null {
  const id = new URLSearchParams(location.search).get('canal');
  if (id) history.replaceState(null, '', location.pathname);
  return id;
}
const pendingChannel = { id: takeChannelFromUrl() };
/** /app?camera=TOKEN: veio do QR Code da câmera do celular (em teste) */
const pendingCamera = { token: new URLSearchParams(location.search).get('camera') };
if (pendingCamera.token) history.replaceState(null, '', location.pathname);
/**
 * /app?n=ID: veio de um toque numa notificação da equipe. Guarda SÓ o id (validado) para retomar depois do login, se a sessão
 * tiver expirado; nada mais fica guardado. Quem não é da equipe ignora (o servidor também recusa).
 */
const NID_KEY = 'resenha.pendingNotification';
function takeNotificationFromUrl(): string | null {
  const params = new URLSearchParams(location.search);
  const id = params.get('n');
  if (id !== null) {
    params.delete('n');
    const rest = params.toString();
    history.replaceState(null, '', location.pathname + (rest ? `?${rest}` : ''));
  }
  try {
    if (isNotificationId(id)) sessionStorage.setItem(NID_KEY, id);
    const kept = sessionStorage.getItem(NID_KEY);
    return isNotificationId(kept) ? kept : null;
  } catch {
    return isNotificationId(id) ? id : null;
  }
}
const pendingNotification = { id: takeNotificationFromUrl() };
const clearPendingNotification = () => {
  pendingNotification.id = null;
  try {
    sessionStorage.removeItem(NID_KEY);
  } catch {
    /* sem armazenamento */
  }
};
/** /app?suporte (lista) ou /app?suporte=ID (toque numa notificação de resposta do suporte: abre direto o chamado; só o id, validado) */
const supportParam = new URLSearchParams(location.search).get('suporte');
const pendingSupport = { open: supportParam !== null, id: supportParam && /^[\w-]{1,64}$/.test(supportParam) ? supportParam : (undefined as string | undefined) };
if (pendingSupport.open) history.replaceState(null, '', location.pathname);

/** Abre o canal da notificação (se ainda tenho acesso). */
function openChannelFromNotification(id: string) {
  if (findChannel(id)) selectChannel(id);
}

/**
 * O site de apresentação (o que é o Resenha, download, lista de espera, suporte) fica em "/" para todo
 * mundo, logado ou não. O app (chat, calls, servidores) fica em "/app". O app de desktop e o app
 * instalado na tela inicial do celular vão direto para o app.
 */
const standalone = !!window.matchMedia?.('(display-mode: standalone)').matches;
const showLanding = !pendingInvite.code && (location.pathname === '/' || location.pathname === '/android') && !isDesktop && !standalone;
// "/entrar" (links antigos) e "/" no app de desktop viram "/app"
if (location.pathname === '/entrar' || (location.pathname === '/' && !showLanding)) {
  history.replaceState(null, '', `/app${location.search}`);
}

export function App() {
  if (legalPage) return <LegalPage kind={legalPage} />;
  if (showLanding) return <Landing />;
  return <MainApp />;
}

function MainApp() {
  const me = useApp((s) => s.me);
  const [camToken, setCamToken] = useState(pendingCamera.token);
  const [booting, setBooting] = useState(hasSession());
  const [bootError, setBootError] = useState<string | null>(null);

  const logout = useCallback(() => {
    // aparelho compartilhado: quem sai para de receber as notificações desta conta aqui
    if (pushActive()) void disablePush();
    // app Android: esquece a associação desta conta, limpa os avisos dela da bandeja e apaga o token (respostas atrasadas são ignoradas)
    androidPushLogout();
    voice.leave();
    disconnectSocket();
    markSession(false);
    useApp.setState({
      me: null,
      guilds: {},
      guildOrder: [],
      dms: {},
      dmOrder: [],
      friends: [],
      messages: {},
      unread: {},
      selectedGuildId: null,
      selectedChannelId: null,
      isPlatformAdmin: false,
      openReports: 0,
      features: [],
    });
  }, []);

  const start = useCallback(async () => {
    const [data, dms, friends] = await Promise.all([
      api<{
        user: PublicUser;
        guilds: Guild[];
        isPlatformAdmin?: boolean;
        features?: string[];
        account?: { emailVerified: boolean; emailEnabled: boolean };
        changelog?: { seen: string | null; accountCreatedAt: string | null };
        supportUnread?: number;
        joinedOfficial?: { guildId: string; name: string } | null;
        unread?: Record<string, number>;
      }>('/bootstrap'),
      api<{ dms: DmChannel[] }>('/dms'),
      api<{ friends: Friend[] }>('/friends'),
    ]);
    setGuilds(data.guilds);
    setDms(dms.dms);
    setFriends(friends.friends);
    void refreshBlocks();
    useApp.setState({
      me: data.user,
      mobilePanel: 'nav',
      isPlatformAdmin: !!data.isPlatformAdmin,
      features: Array.isArray(data.features) ? data.features : [],
      supportUnread: data.supportUnread ?? 0,
      unread: data.unread ?? {},
      pendingChangelog: data.changelog ? pendingChangelog(data.changelog.seen, data.changelog.accountCreatedAt) : [],
    });
    if (data.isPlatformAdmin) {
      // as visitas da própria equipe não entram no painel de números
      try {
        if (localStorage.getItem('resenha.noStats') === null) localStorage.setItem('resenha.noStats', '1');
      } catch {
        /* sem armazenamento local */
      }
    }
    if (data.isPlatformAdmin) void api<{ open: number }>('/admin/reports/count').then((r) => useApp.setState({ openReports: r.open }), () => {});
    if (data.isPlatformAdmin) void api<{ open: number }>('/admin/support/count').then((r) => useApp.setState({ openSupport: r.open }), () => {});
    if (data.guilds[0]) selectGuild(data.guilds[0].id);
    else goHome();
    if (pendingChannel.id) {
      openChannelFromNotification(pendingChannel.id);
      pendingChannel.id = null;
    }
    connectSocket();
    // acabou de entrar no servidor oficial: avisa (uma vez)
    if (data.joinedOfficial) openModal({ kind: 'officialWelcome', guildId: data.joinedOfficial.guildId, name: data.joinedOfficial.name });
    initPush(openChannelFromNotification, openNotificationById, (id) => /^[\w-]{1,64}$/.test(id) && openModal({ kind: 'support', ticketId: id }));
    // app Android com FCM (N4.2): registra o token para ESTA conta e sessão; o toque com o app aberto abre o destino sem recarregar
    initAndroidPush(() => useApp.getState().me?.id ?? null, {
      openNotification: (id) => useApp.getState().isPlatformAdmin && openNotificationById(id),
      openSupport: (id) => openModal({ kind: 'support', ticketId: id }),
    });
    initHealthOnce();
    if (pendingInvite.code) {
      openModal({ kind: 'joinGuild', code: pendingInvite.code });
      pendingInvite.code = null;
    } else if (pendingSupport.open) {
      // veio do "Abrir um chamado" da página /suporte
      pendingSupport.open = false;
      openModal({ kind: 'support', ticketId: pendingSupport.id });
    } else if (useApp.getState().pendingChangelog.length) {
      // novidades primeiro (o convite de e-mail fica para a próxima vez)
    }
    // conta antiga sem e-mail: convida para adicionar (no máximo uma vez por dia)
    else if (data.account?.emailEnabled && !data.account.emailVerified) {
      let asked = 0;
      try {
        asked = Number(localStorage.getItem('resenha.addEmailAsked') ?? 0);
      } catch {
        /* sem armazenamento local */
      }
      if (Date.now() - asked > 24 * 3600_000) openModal({ kind: 'addEmail' });
    }
    // toque numa notificação da equipe: abre o detalhe (tem prioridade sobre os avisos acima)
    if (pendingNotification.id) {
      if (data.isPlatformAdmin) openNotificationById(pendingNotification.id);
      clearPendingNotification();
    }
  }, []);

  useEffect(() => {
    // sessão expirou no meio do uso: volta para o login (durante a abertura, quem decide é o attempt abaixo)
    setUnauthorizedHandler(() => useApp.getState().me && logout());
    const onUnauthorized = () => logout();
    window.addEventListener('resenha:unauthorized', onUnauthorized);
    const had = hasSession();
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    // Falha passageira (internet oscilando, servidor acordando) não pode virar "tela de login":
    // a sessão continua válida, então tenta de novo com espera crescente.
    const attempt = (n: number) => {
      migrateLegacySession()
        .then(() => start())
        .then(() => !cancelled && setBooting(false))
        .catch((err) => {
          if (cancelled) return;
          if (err.status === 401) {
            logout();
            setBooting(false);
            return;
          }
          setBootError(err.status ? `Erro ${err.status} do servidor` : 'Sem conexão com o servidor');
          retry = setTimeout(() => attempt(n + 1), Math.min(1000 * 2 ** n, 10_000));
        });
    };
    if (had) attempt(0);
    // sem o aviso local (ex.: dados do site limpos), mas o cookie de sessão pode continuar valendo
    else
      start().then(
        () => !cancelled && markSession(true),
        () => {},
      );
    return () => {
      cancelled = true;
      clearTimeout(retry);
      window.removeEventListener('resenha:unauthorized', onUnauthorized);
    };
  }, [logout, start]);

  if (booting) {
    return (
      <div className="splash">
        <img src="/icon.svg" alt="" width={64} height={64} />
        <p>Conectando…</p>
        {bootError && <p className="muted small">{bootError}. Tentando de novo…</p>}
      </div>
    );
  }

  if (!me) {
    return (
      <AuthScreen
        hasInvite={!!pendingInvite.code}
        onAuthenticated={async () => {
          markSession(true);
          await start();
        }}
      />
    );
  }

  if (camToken) {
    return (
      <PhoneCamera
        token={camToken}
        onExit={() => {
          pendingCamera.token = null;
          setCamToken(null);
        }}
      />
    );
  }
  return <Layout onLogout={logout} />;
}
