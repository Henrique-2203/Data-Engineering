import { create } from 'zustand';
import { mentionsUser } from '../lib/mentions';
import type { Activity, Channel, DmChannel, Friend, Guild, Member, Message, PublicUser, VoiceState } from '../../../shared/types';
import type { PresenceStatus } from '../../../shared/presence';

export type ChangelogEntry = { id: string; title: string; items: [icon: string, text: string, label?: string][] };

interface ChannelMessages {
  items: Message[];
  hasMore: boolean;
  loaded: boolean;
  loading: boolean;
}

export type MobilePanel = 'nav' | 'main' | 'members';

export interface AppState {
  me: PublicUser | null;
  guilds: Record<string, Guild>;
  guildOrder: string[];
  /** conversas diretas, por id do canal */
  dms: Record<string, DmChannel>;
  /** ids das DMs, da conversa mais recente para a mais antiga */
  dmOrder: string[];
  friends: Friend[];
  /** pessoas que EU bloqueei */
  blocks: PublicUser[];
  messages: Record<string, ChannelMessages>;
  online: Record<string, true>;
  /** de quem está online: só quem aparece Ocupado ou Ausente (quem não está aqui está Online). Quem é invisível/desconectado não aparece em `online`. */
  presence: Record<string, 'busy' | 'away'>;
  /** MEU status manual (guardado por conta; igual em todos os meus aparelhos) */
  myPresence: PresenceStatus;
  /** estou "Ausente" só porque ninguém olha o app há um tempo (o manual é Online) */
  myPresenceAuto: boolean;
  /** "Jogando agora" de cada pessoa online */
  activities: Record<string, Activity>;
  voiceStates: Record<string, VoiceState>; // por socketId
  /** canais de voz em que o Resenha Bot (DJ) está tocando: aparece na lista do canal, como um participante */
  djChannels: Record<string, true>;
  typing: Record<string, Record<string, number>>; // channelId -> userId -> expira em
  /** mensagens não lidas por canal (o servidor guarda até onde li; até 100) */
  unread: Record<string, number>;
  visibleVoiceChats: string[];
  /** menções a você ainda não vistas, por canal */
  mentions: Record<string, number>;
  /** ligação de DM chegando para você */
  incomingCall: { channelId: string; from: PublicUser } | null;
  /** você ligou numa DM e está esperando a pessoa atender (canal) */
  outgoingRing: string | null;
  connected: boolean;
  /** o servidor avisou que está se atualizando (reconecta sozinho) */
  updating: boolean;
  socketId: string | null;
  maxVoicePeers: number;

  selectedGuildId: string | null;
  selectedChannelId: string | null;
  supportPage: { ticketId?: string } | null;
  lastChannelByGuild: Record<string, string>;
  mobilePanel: MobilePanel;
  showMembers: boolean;
  /** painel da direita no lugar dos membros: busca ou mensagens fixadas */
  sidePanel: SidePanel | null;
  /** pular até esta mensagem (busca, fixadas, respostas) */
  jumpTo: { channelId: string; messageId: string } | null;
  modal: ModalState | null;
  toast: string | null;
  /** faz parte da equipe do Resenha (trata denúncias) */
  isPlatformAdmin: boolean;
  /** respostas do suporte que ainda não li */
  supportUnread: number;
  /** equipe: chamados de suporte esperando resposta */
  openSupport: number;
  /** apoios esperando a equipe conferir o Pix (só a equipe) */
  pendingApoio: number;
  /** novidades do Resenha que esta conta ainda não confirmou ("Entendi") */
  pendingChangelog: ChangelogEntry[];
  /** denúncias abertas (só para a equipe) */
  openReports: number;
  /** recursos em teste liberados para esta conta (ex.: 'layout2') */
  features: string[];
}

export type SidePanel =
  | { kind: 'search'; text: string; scope: { guildId: string } | { channelId: string } }
  | { kind: 'pins'; channelId: string };

export type ModalState =
  | { kind: 'apoio' }
  | { kind: 'explore' }
  | { kind: 'rules'; guildId: string }
  | { kind: 'officialWelcome'; guildId: string; name: string }
  | { kind: 'guildWelcome'; guildId: string }
  | { kind: 'callReport' }
  | { kind: 'changelog' }
  | { kind: 'createPoll'; channelId: string }
  | { kind: 'events'; guildId: string; create?: boolean }
  | { kind: 'createGuild' }
  | { kind: 'joinGuild'; code?: string }
  | { kind: 'invite'; guildId: string }
  | { kind: 'createChannel'; guildId: string; type: 'text' | 'voice'; categoryId?: string | null }
  | { kind: 'guildSettings'; guildId: string; tab?: 'overview' | 'community' | 'welcome' | 'rules' | 'roles' | 'members' | 'bans' | 'expressions' | 'automod' | 'audit' | 'bots' }
  | { kind: 'channelSettings'; channelId: string }
  | { kind: 'createCategory'; guildId: string }
  | { kind: 'categorySettings'; guildId: string; categoryId: string }
  | {
      kind: 'userSettings';
      section?: 'account' | 'profile' | 'appearance' | 'security' | 'privacy' | 'voice' | 'notifications' | 'shortcuts';
      /** abre já um painel (ex.: adicionar e-mail) */
      panel?: 'email';
    }
  | { kind: 'addEmail' }
  | { kind: 'screenShare' }
  | { kind: 'camera' }
  | { kind: 'wallpaper'; channelId: string }
  | { kind: 'image'; src: string; name: string }
  | { kind: 'profile'; userId: string; guildId?: string | null }
  | { kind: 'status' }
  | { kind: 'guildProfile'; guildId: string }
  | { kind: 'report'; target: { type: 'message' | 'user' | 'guild'; id: string; label: string } }
  | { kind: 'adminReports' };

export const useApp = create<AppState>(() => ({
  me: null,
  guilds: {},
  guildOrder: [],
  dms: {},
  dmOrder: [],
  friends: [],
  blocks: [],
  messages: {},
  online: {},
  presence: {},
  myPresence: 'online',
  myPresenceAuto: false,
  activities: {},
  voiceStates: {},
  djChannels: {},
  typing: {},
  unread: {},
  visibleVoiceChats: [],
  mentions: {},
  incomingCall: null,
  outgoingRing: null,
  connected: false,
  updating: false,
  socketId: null,
  maxVoicePeers: 10,
  selectedGuildId: null,
  selectedChannelId: null,
  supportPage: null,
  lastChannelByGuild: {},
  mobilePanel: 'nav',
  showMembers: true,
  sidePanel: null,
  jumpTo: null,
  modal: null,
  toast: null,
  isPlatformAdmin: false,
  openReports: 0,
  features: [],
  supportUnread: 0,
  openSupport: 0,
  pendingApoio: 0,
  pendingChangelog: [],
}));

const set = useApp.setState;
const get = useApp.getState;

let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function toast(message: string, ms = 3500) {
  clearTimeout(toastTimer);
  set({ toast: message });
  toastTimer = setTimeout(() => set({ toast: null }), ms);
}

export const openModal = (modal: ModalState) => set({ modal });
export const closeModal = () => set({ modal: null });
export const openSupportPage = (ticketId?: string) => set({ supportPage: { ticketId }, mobilePanel: "main", modal: null });

export function findChannel(channelId: string | null): Channel | undefined {
  if (!channelId) return undefined;
  const dm = get().dms[channelId];
  if (dm) return dm;
  for (const g of Object.values(get().guilds)) {
    const c = g.channels.find((c) => c.id === channelId);
    if (c) return c;
  }
}

export function findMember(guildId: string | null | undefined, userId: string): Member | PublicUser | undefined {
  const s = get();
  // dentro de um servidor vale o apelido/foto de lá (inclusive o seu)
  if (guildId) {
    const m = s.guilds[guildId]?.members.find((m) => m.id === userId);
    if (m) return m;
  }
  if (s.me?.id === userId) return s.me;
  for (const g of Object.values(s.guilds)) {
    const m = g.members.find((m) => m.id === userId);
    if (m) return m;
  }
  for (const dm of Object.values(s.dms)) if (dm.recipient.id === userId) return dm.recipient;
  return s.friends.find((f) => f.user.id === userId)?.user;
}

// ---------- início (amigos e mensagens diretas) ----------

/** Vai para o Início: abre a última conversa direta, ou a lista de amigos. */
export function goHome(channelId: string | null = null) {
  set({ selectedGuildId: null, selectedChannelId: channelId, supportPage: null, mobilePanel: 'main' });
  if (channelId) markRead(channelId);
}

export function setDms(dms: DmChannel[]) {
  set({ dms: Object.fromEntries(dms.map((d) => [d.id, d])), dmOrder: dms.map((d) => d.id) });
}

export function upsertDm(dm: DmChannel) {
  set((s) => ({
    dms: { ...s.dms, [dm.id]: dm },
    dmOrder: s.dmOrder.includes(dm.id) ? s.dmOrder : [dm.id, ...s.dmOrder],
  }));
}

export const setFriends = (friends: Friend[]) => set({ friends });
export const setBlocks = (blocks: PublicUser[]) => set({ blocks });

// ---------- seleção ----------

export function selectGuild(guildId: string) {
  const s = get();
  const g = s.guilds[guildId];
  if (!g) return;
  const remembered = s.lastChannelByGuild[guildId];
  const channel =
    g.channels.find((c) => c.id === remembered && c.type === 'text') ?? g.channels.find((c) => c.type === 'text');
  set({ selectedGuildId: guildId, selectedChannelId: channel?.id ?? null, supportPage: null });
  if (channel) markRead(channel.id);
}

export function selectChannel(channelId: string) {
  const c = findChannel(channelId);
  if (!c) return;
  set((s) => ({
    selectedGuildId: c.type === 'dm' ? null : c.guildId,
    selectedChannelId: c.id,
    supportPage: null,
    lastChannelByGuild: c.type === 'text' ? { ...s.lastChannelByGuild, [c.guildId]: c.id } : s.lastChannelByGuild,
    mobilePanel: 'main',
    // painel da direita acompanha o canal: fixadas do canal novo; a busca continua se for o mesmo servidor
    sidePanel:
      s.sidePanel?.kind === 'pins'
        ? c.type === 'voice'
          ? null
          : { kind: 'pins', channelId: c.id }
        : s.sidePanel?.kind === 'search' && 'guildId' in s.sidePanel.scope && c.type !== 'dm' && s.sidePanel.scope.guildId === c.guildId
          ? s.sidePanel
          : null,
  }));
  if (c.type !== 'voice') markRead(c.id);
}

/** Abre o canal e rola até a mensagem (carregando as mais antigas se precisar). */
export function jumpToMessage(channelId: string, messageId: string) {
  const c = findChannel(channelId);
  if (!c) return toast('Você não tem mais acesso a esse canal.');
  // canal de voz: a mensagem fica no chat da call
  if (c.type === 'voice') {
    try {
      localStorage.setItem('resenha.callChat', '1');
      localStorage.setItem('resenha.callChatTab', 'channel');
    } catch {
      /* sem armazenamento */
    }
    window.dispatchEvent(new Event('resenha:open-call-chat'));
  }
  if (get().selectedChannelId !== channelId) selectChannel(channelId);
  set({ jumpTo: { channelId, messageId }, mobilePanel: 'main' });
}

/** avisa o servidor "li até aqui" (no máximo a cada 3 s por canal) */
const readSent = new Map<string, number>();
const readTimers = new Map<string, ReturnType<typeof setTimeout>>();
function sendRead(channelId: string) {
  const now = Date.now();
  const last = readSent.get(channelId) ?? 0;
  const go = () => {
    readSent.set(channelId, Date.now());
    readTimers.delete(channelId);
    void import('../lib/api').then(({ api }) => api(`/channels/${channelId}/read`, { body: {} }).catch(() => {}));
  };
  if (now - last > 3000) go();
  else if (!readTimers.has(channelId)) readTimers.set(channelId, setTimeout(go, 3000 - (now - last)));
}

export function markRead(channelId: string) {
  sendRead(channelId);
  if (!get().unread[channelId] && !get().mentions[channelId]) return;
  set((s) => {
    const unread = { ...s.unread };
    delete unread[channelId];
    const mentions = { ...s.mentions };
    delete mentions[channelId];
    return { unread, mentions };
  });
}

// ---------- servidores ----------

export function setGuilds(guilds: Guild[]) {
  const map: Record<string, Guild> = {};
  for (const g of guilds) map[g.id] = g;
  set({ guilds: map, guildOrder: guilds.map((g) => g.id) });
}

export function upsertGuild(guild: Guild) {
  set((s) => ({
    guilds: { ...s.guilds, [guild.id]: guild },
    guildOrder: s.guildOrder.includes(guild.id) ? s.guildOrder : [...s.guildOrder, guild.id],
  }));
}

export function patchGuild(id: string, patch: Partial<Guild>) {
  set((s) => (s.guilds[id] ? { guilds: { ...s.guilds, [id]: { ...s.guilds[id], ...patch } } } : {}));
}

export function removeGuild(id: string) {
  set((s) => {
    if (!s.guilds[id]) return {};
    const guilds = { ...s.guilds };
    delete guilds[id];
    const guildOrder = s.guildOrder.filter((g) => g !== id);
    const voiceStates = Object.fromEntries(Object.entries(s.voiceStates).filter(([, v]) => v.guildId !== id));
    const wasSelected = s.selectedGuildId === id;
    return {
      guilds,
      guildOrder,
      voiceStates,
      ...(wasSelected ? { selectedGuildId: null, selectedChannelId: null } : {}),
    };
  });
}

export function updateGuildChannels(guildId: string, fn: (channels: Channel[]) => Channel[]) {
  const g = get().guilds[guildId];
  if (!g) return;
  patchGuild(guildId, { channels: fn(g.channels).sort((a, b) => a.position - b.position) });
}

export function updateUserEverywhere(user: PublicUser) {
  set((s) => {
    const guilds: Record<string, Guild> = {};
    for (const [id, g] of Object.entries(s.guilds)) {
      // apelido e foto do servidor continuam valendo por cima do perfil
      guilds[id] = {
        ...g,
        members: g.members.map((m) =>
          m.id === user.id ? { ...m, ...user, displayName: m.nick ?? user.displayName, avatarId: m.guildAvatarId ?? user.avatarId } : m,
        ),
      };
    }
    // foto/nome/status também nas conversas diretas e na lista de amigos
    const dms = Object.fromEntries(
      Object.entries(s.dms).map(([id, d]) => [id, d.recipient.id === user.id ? { ...d, name: user.displayName, recipient: { ...d.recipient, ...user } } : d]),
    );
    const friends = s.friends.map((f) => (f.user.id === user.id ? { ...f, user: { ...f.user, ...user } } : f));
    return { guilds, dms, friends, me: s.me?.id === user.id ? { ...s.me, ...user } : s.me };
  });
}

// ---------- mensagens ----------

export function channelMessages(channelId: string): ChannelMessages {
  return get().messages[channelId] ?? { items: [], hasMore: true, loaded: false, loading: false };
}

export function patchMessages(channelId: string, patch: Partial<ChannelMessages>) {
  set((s) => ({ messages: { ...s.messages, [channelId]: { ...channelMessages(channelId), ...patch } } }));
}

export function addMessage(message: Message) {
  const cm = get().messages[message.channelId];
  if (cm) {
    if (cm.items.some((m) => m.id === message.id)) return;
    patchMessages(message.channelId, { items: [...cm.items, message] });
  }
  set((s) => {
    const typing = s.typing[message.channelId];
    if (!typing?.[message.author.id]) return {};
    const t = { ...typing };
    delete t[message.author.id];
    return { typing: { ...s.typing, [message.channelId]: t } };
  });
  // conversa direta com mensagem nova sobe para o topo da lista
  const dm = get().dms[message.channelId];
  if (dm) {
    set((s) => ({
      dms: { ...s.dms, [dm.id]: { ...dm, lastMessageAt: message.createdAt } },
      dmOrder: [dm.id, ...s.dmOrder.filter((id) => id !== dm.id)],
    }));
  }
  const s = get();
  const channel = findChannel(message.channelId);
  const visible = document.visibilityState === 'visible' && (channel?.type === 'voice'
    ? s.visibleVoiceChats.includes(message.channelId)
    : s.selectedChannelId === message.channelId);
  if (visible) markRead(message.channelId);
  if (!visible && message.author.id !== s.me?.id) {
    const mentioned = !!s.me && channel?.type !== 'dm' && mentionsUser(message.content, s.me.username, message.mentionEveryone);
    set({
      unread: { ...s.unread, [message.channelId]: Math.min(100, (s.unread[message.channelId] ?? 0) + 1) },
      ...(mentioned ? { mentions: { ...s.mentions, [message.channelId]: (s.mentions[message.channelId] ?? 0) + 1 } } : {}),
    });
  }
}

export function updateReactions(channelId: string, messageId: string, reactions: Message['reactions']) {
  const cm = get().messages[channelId];
  if (cm) patchMessages(channelId, { items: cm.items.map((m) => (m.id === messageId ? { ...m, reactions } : m)) });
}

export function updateMessage(message: Message) {
  const cm = get().messages[message.channelId];
  if (!cm) return;
  patchMessages(message.channelId, {
    items: cm.items.map((m) => {
      if (m.id === message.id) return message;
      // respostas a esta mensagem mostram o texto editado
      if (m.replyTo?.id === message.id && !m.replyTo.deleted) {
        return { ...m, replyTo: { ...m.replyTo, content: message.content.slice(0, 200) } };
      }
      return m;
    }),
  });
}

export function deleteMessage(channelId: string, id: string) {
  const cm = get().messages[channelId];
  if (!cm) return;
  patchMessages(channelId, {
    items: cm.items
      .filter((m) => m.id !== id)
      .map((m) => (m.replyTo?.id === id ? { ...m, replyTo: { id, deleted: true as const } } : m)),
  });
}
