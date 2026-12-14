import { LifeBuoy, Link2, Plus, Volume2 } from 'lucide-react';
import { ApoioButton } from './Apoio';
import { Compass } from 'lucide-react';
import { goHome, openModal, openSupportPage, selectGuild, useApp } from '../store/app';
import { useVoice } from '../store/voice';
import { useNovoLayout } from '../lib/layoutMode';
import { guildTabId, tabDrag } from './NovoLayout';

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

export function ServerRail() {
  const guildOrder = useApp((s) => s.guildOrder);
  const guilds = useApp((s) => s.guilds);
  const selected = useApp((s) => s.selectedGuildId);
  const supportActive = useApp((s) => s.supportPage !== null);
  const novo = useNovoLayout();
  const unread = useApp((s) => s.unread);
  const mentions = useApp((s) => s.mentions);
  // em call: ícone de som no servidor da call (ou no Início, se for call de mensagem direta)
  const inCall = useVoice((s) => s.status !== 'idle');
  const voiceGuild = useVoice((s) => (s.status !== 'idle' ? s.guildId : null));
  const homeAlerts = useApp(
    (s) => s.friends.filter((f) => f.status === 'incoming').length + s.dmOrder.filter((id) => s.unread[id]).length,
  );

  return (
    <div className="rail">
      <button
        className={`rail-item home${selected === null && !supportActive ? ' active' : ''}`}
        title="Início: amigos e mensagens diretas"
        aria-label="Início"
        onClick={() => {
          const s = useApp.getState();
          goHome(s.selectedChannelId && s.dms[s.selectedChannelId] ? s.selectedChannelId : null);
          useApp.setState({ mobilePanel: 'nav' });
        }}
      >
        <span className="rail-icon">
          <img src="/icon.svg" alt="" width={30} height={30} />
        </span>
        {inCall && !voiceGuild && (
          <span className="rail-voice" title="Você está numa call de mensagem direta" aria-label="Em call">
            <Volume2 size={12} strokeWidth={2.6} />
          </span>
        )}
        {homeAlerts > 0 && <span className="rail-count">{homeAlerts}</span>}
      </button>
      <div className="rail-sep" />
      {guildOrder.map((id) => {
        const g = guilds[id];
        if (!g) return null;
        const hasUnread = g.channels.some((c) => unread[c.id]);
        const unreadTotal = g.channels.reduce((n, c) => n + (unread[c.id] ?? 0), 0);
        const mentionCount = g.channels.reduce((n, c) => n + (mentions[c.id] ?? 0), 0);
        return (
          <button
            key={id}
            className={`rail-item${selected === id ? ' active' : ''}`}
            {...tabDrag(guildTabId(id), novo)}
            title={g.name}
            aria-label={g.name}
            onClick={() => selectGuild(id)}
          >
            {hasUnread && selected !== id && <span className="rail-pill" />}
            <span className="rail-icon">
              {g.iconId ? <img src={`/api/images/${g.iconId}`} alt="" className="rail-img" draggable={false} /> : initials(g.name)}
            </span>
            {voiceGuild === id && (
              <span className="rail-voice" title="Você está numa call neste servidor" aria-label="Em call neste servidor">
                <Volume2 size={12} strokeWidth={2.6} />
              </span>
            )}
            {mentionCount > 0 ? (
              <span className="rail-count">{mentionCount}</span>
            ) : (
              unreadTotal > 0 &&
              selected !== id && (
                <span className="rail-count soft" aria-label={`${unreadTotal} mensagens não lidas`}>
                  {unreadTotal > 99 ? '99+' : unreadTotal}
                </span>
              )
            )}
          </button>
        );
      })}
      <div className="rail-sep" />
      <button className="rail-item action" title="Criar servidor" aria-label="Criar servidor" onClick={() => openModal({ kind: 'createGuild' })}>
        <span className="rail-icon">
          <Plus size={22} />
        </span>
      </button>
      <button className="rail-item action" title="Entrar com convite" aria-label="Entrar com convite" onClick={() => openModal({ kind: 'joinGuild' })}>
        <span className="rail-icon">
          <Link2 size={20} />
        </span>
      </button>
      <button className="rail-item action" title="Explorar servidores" aria-label="Explorar servidores" onClick={() => openModal({ kind: 'explore' })}>
        <span className="rail-icon">
          <Compass size={20} />
        </span>
      </button>
      <ApoioButton />
      <SupportButton />
    </div>
  );
}

/** Suporte: fala com a equipe (com aviso quando a equipe responde). Fica no pé da coluna de servidores. */
function SupportButton() {
  const unread = useApp((s) => s.supportUnread);
  const active = useApp((s) => s.supportPage !== null);
  return (
    <button
      className={`rail-item action rail-support${active ? ' active' : ''}`}
      aria-current={active ? 'page' : undefined}
      title="Suporte"
      aria-label={`Suporte${unread ? ` (${unread} resposta${unread > 1 ? 's' : ''} nova${unread > 1 ? 's' : ''})` : ''}`}
      onClick={() => openSupportPage()}
    >
      <span className="rail-icon">
        <LifeBuoy size={20} />
      </span>
      {unread > 0 && <span className="rail-count">{unread}</span>}
    </button>
  );
}
