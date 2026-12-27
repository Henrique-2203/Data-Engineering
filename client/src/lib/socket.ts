import { onSoundboardEvent, type SoundboardEvent } from './soundboard';
import { io, type Socket } from 'socket.io-client';
import type { Activity, Channel, Guild, GuildEvent, Member, Message, PublicUser, VoiceState } from '../../../shared/types';
import { api } from './api';
import type { DmChannel, Friend } from '../../../shared/types';
import type { PresenceShown, PresenceStatus } from '../../../shared/presence';
import {
  addMessage,
  findChannel,
  setDms,
  setFriends,
  setBlocks,
  updateReactions,
  upsertGuild,
  openModal,
  deleteMessage,
  patchGuild,
  removeGuild,
  updateGuildChannels,
  updateMessage,
  updateUserEverywhere,
  useApp,
  toast,
} from '../store/app';
import { useVoice } from '../store/voice';
import { onIncomingMessage } from './notify';
import { playSound } from './sounds';
import { isBusyNow } from './presenceView';

let socket: Socket | null = null;
let onVisibility: (() => void) | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retries = 0;

/**
 * Quando é o SERVIDOR que recusa ou encerra a conexão, o socket.io não tenta de novo sozinho: uma falha passageira do banco
 * deixava o app parado em "Reconectando…" até a pessoa recarregar a página. Tentamos nós, com espera crescente (2 s até 1 min) e
 * um pouco de sorteio, para todo mundo não voltar no mesmo segundo e derrubar de novo o que acabou de voltar.
 */
function retryLater(s: Socket) {
  if (retryTimer) return;
  const base = Math.min(60_000, 2000 * 2 ** Math.min(5, retries++));
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (socket === s && !s.active) s.connect();
  }, base * (0.7 + Math.random() * 0.6));
}
const listeners = new Set<(s: Socket) => void>();

export const getSocket = () => socket;

/** Registra um callback chamado sempre que (re)conecta. */
export function onSocketReady(fn: (s: Socket) => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const set = useApp.setState;

/** guarda só quem está Ocupado ou Ausente (o resto é Online) */
function dropScreenAllowed(socketId: string) {
  const cur = useVoice.getState().screenAllowed;
  if (!cur[socketId]) return;
  const next = { ...cur };
  delete next[socketId];
  useVoice.setState({ screenAllowed: next });
}

function onlyBusyAway(p: Record<string, PresenceShown> | undefined): Record<string, 'busy' | 'away'> {
  return Object.fromEntries(Object.entries(p ?? {}).filter(([, v]) => v === 'busy' || v === 'away')) as Record<string, 'busy' | 'away'>;
}

/** Conecta o tempo real (a sessão vai no cookie protegido, junto com a conexão). */
export function connectSocket() {
  disconnectSocket();
  // diz ao servidor se o Resenha está visível (quem não está com ele aberto recebe notificação no celular)
  const visible = () => document.visibilityState === 'visible';
  const s = io({ transports: ['websocket', 'polling'], auth: (cb) => cb({ visible: visible() }) });
  socket = s;
  onVisibility = () => s.emit('client:active', visible());
  document.addEventListener('visibilitychange', onVisibility);

  s.on('connect', () => set({ connected: true, updating: false }));
  s.on('server:restarting', () => set({ updating: true }));
  s.on('disconnect', (reason) => {
    set({ connected: false, socketId: null });
    // (sessão encerrada também chega assim, mas antes dela vem 'session:ended', que desmonta esta conexão)
    if (reason === 'io server disconnect') retryLater(s);
  });

  s.on(
    'ready',
    (p: {
      socketId: string;
      online: string[];
      presence?: Record<string, PresenceShown>;
      selfPresence?: { status: PresenceStatus; auto: boolean };
      voiceStates: VoiceState[];
      djChannels?: string[];
      maxVoicePeers: number;
      activities?: Record<string, Activity>;
    }) => {
      set({
        djChannels: Object.fromEntries((p.djChannels ?? []).map((id) => [id, true as const])),
        socketId: p.socketId,
        activities: p.activities ?? {},
        online: Object.fromEntries(p.online.map((id) => [id, true as const])),
        presence: onlyBusyAway(p.presence),
        // reconectou: o servidor diz qual é o meu status guardado (vale em todos os aparelhos)
        ...(p.selfPresence ? { myPresence: p.selfPresence.status, myPresenceAuto: p.selfPresence.auto } : {}),
        voiceStates: Object.fromEntries(p.voiceStates.map((v) => [v.socketId, v])),
        maxVoicePeers: p.maxVoicePeers,
      });
      retries = 0; // só aqui a entrada terminou de verdade ('connect' vem antes de o servidor consultar o banco)
      for (const fn of listeners) fn(s);
    },
  );

  // o Resenha Bot (DJ) entrou/saiu da call
  s.on('voice:dj', ({ channelId, active }: { channelId: string; active: boolean }) => {
    set((st) => {
      const next = { ...st.djChannels };
      if (active) next[channelId] = true;
      else delete next[channelId];
      return { djChannels: next };
    });
  });

  // presença (o servidor só manda quem aparece conectado; invisível chega igual a desconectado)
  s.on('presence:update', ({ userId, online, status }: { userId: string; online: boolean; status?: PresenceShown }) => {
    // o meu próprio status vem em 'presence:self' (invisível, para mim, é só um status)
    if (userId === useApp.getState().me?.id) return;
    set((st) => {
      const next = { ...st.online };
      const detail = { ...st.presence };
      if (online) next[userId] = true;
      else delete next[userId];
      if (online && (status === 'busy' || status === 'away')) detail[userId] = status;
      else delete detail[userId];
      return { online: next, presence: detail };
    });
  });
  s.on('presence:bulk', ({ online, presence }: { online: string[]; presence?: Record<string, PresenceShown> }) => {
    set((st) => ({
      online: { ...st.online, ...Object.fromEntries(online.map((id) => [id, true as const])) },
      presence: { ...Object.fromEntries(Object.entries(st.presence).filter(([id]) => !online.includes(id))), ...onlyBusyAway(presence) },
    }));
  });
  // meu status manual mudou (em outro aparelho, ou a ausência automática ligou/desligou)
  s.on('presence:self', ({ status, auto }: { status: PresenceStatus; auto?: boolean }) => set({ myPresence: status, myPresenceAuto: !!auto }));

  // mensagens
  s.on('message:new', async ({ message }: { message: Message }) => {
    // primeira mensagem de uma conversa direta nova: carrega a lista de DMs antes
    if (!findChannel(message.channelId)) await refreshDms();
    addMessage(message);
    onIncomingMessage(message);
  });
  s.on('dms:changed', () => void refreshDms());
  s.on(
    'message:reactions',
    ({ channelId, messageId, reactions }: { channelId: string; messageId: string; reactions: Message['reactions'] }) =>
      updateReactions(channelId, messageId, reactions),
  );
  s.on('friends:changed', () => void refreshFriends());
  s.on('blocks:changed', () => void refreshBlocks());
  s.on('message:update', ({ message }: { message: Message }) => updateMessage(message));
  s.on('message:delete', ({ channelId, id }: { channelId: string; id: string }) => deleteMessage(channelId, id));

  s.on('typing', ({ channelId, userId }: { channelId: string; userId: string }) => {
    set((st) => ({
      typing: { ...st.typing, [channelId]: { ...st.typing[channelId], [userId]: Date.now() + 6000 } },
    }));
  });

  // servidores, canais e membros
  s.on('guild:update', (patch: Partial<Guild> & { id: string }) => patchGuild(patch.id, patch));
  // mudanças estruturais (cargos, canais, permissões...): recarrega o servidor do jeito que EU vejo
  s.on('guild:refresh', ({ guildId }: { guildId: string }) => scheduleGuildRefresh(guildId));
  s.on('guild:delete', ({ id }: { id: string }) => removeGuild(id));
  s.on('channel:create', (c: Channel) =>
    updateGuildChannels(c.guildId, (list) => (list.some((x) => x.id === c.id) ? list : [...list, c])),
  );
  s.on('channel:update', (c: Channel) =>
    updateGuildChannels(c.guildId, (list) => list.map((x) => (x.id === c.id ? { ...x, name: c.name } : x))),
  );
  s.on('channel:delete', ({ id, guildId }: { id: string; guildId: string }) => {
    updateGuildChannels(guildId, (list) => list.filter((x) => x.id !== id));
    const st = useApp.getState();
    if (st.selectedChannelId === id) {
      const first = st.guilds[guildId]?.channels.find((c) => c.type === 'text');
      set({ selectedChannelId: first?.id ?? null });
    }
  });
  // servidor oficial criado enquanto o app estava aberto: entra agora, com o aviso
  s.on('official:joined', ({ guild, name }: { guild: Guild; name: string }) => {
    upsertGuild(guild);
    if (!useApp.getState().modal) openModal({ kind: 'officialWelcome', guildId: guild.id, name });
  });
  s.on('member:join', ({ guildId, member }: { guildId: string; member: Member }) => {
    const g = useApp.getState().guilds[guildId];
    if (g && !g.members.some((m) => m.id === member.id)) patchGuild(guildId, { members: [...g.members, member] });
  });
  s.on('member:leave', ({ guildId, userId }: { guildId: string; userId: string }) => {
    const g = useApp.getState().guilds[guildId];
    if (g) patchGuild(guildId, { members: g.members.filter((m) => m.id !== userId) });
  });
  s.on('user:update', (user: PublicUser) => updateUserEverywhere(user));
  s.on('soundboard:play', (e: SoundboardEvent) => onSoundboardEvent(e));
  s.on('activity:update', ({ userId, activity }: { userId: string; activity: Activity | null }) =>
    set((st) => {
      const activities = { ...st.activities };
      if (activity) activities[userId] = activity;
      else delete activities[userId];
      return { activities };
    }),
  );

  // estado de voz (quem está em qual canal)
  s.on('voice:state', (v: VoiceState) => {
    const prev = useApp.getState().voiceStates[v.socketId];
    // aviso sonoro quando alguém da sua chamada começa a transmitir a tela
    if (prev && !prev.screen && v.screen && v.socketId !== s.id && v.channelId === useVoice.getState().channelId) {
      if (!isBusyNow()) playSound('stream');
    }
    // a transmissão começou, parou ou recomeçou: a confirmação de audiência anterior não vale mais (o servidor manda outra)
    if (!prev || prev.screen !== v.screen) dropScreenAllowed(v.socketId);
    set((st) => ({ voiceStates: { ...st.voiceStates, [v.socketId]: v } }));
  });
  s.on('voice:state-remove', ({ socketId }: { socketId: string }) => {
    dropScreenAllowed(socketId);
    set((st) => {
      const next = { ...st.voiceStates };
      delete next[socketId];
      return { voiceStates: next };
    });
  });
  s.on('voice:states', ({ guildId, states }: { guildId: string; states: VoiceState[] }) =>
    set((st) => ({
      voiceStates: {
        ...Object.fromEntries(Object.entries(st.voiceStates).filter(([, v]) => v.guildId !== guildId)),
        ...Object.fromEntries(states.map((v) => [v.socketId, v])),
      },
    })),
  );

  // eventos agendados
  s.on('event:update', ({ guildId, event }: { guildId: string; event: GuildEvent }) => {
    const g = useApp.getState().guilds[guildId];
    if (!g) return;
    const others = (g.events ?? []).filter((e) => e.id !== event.id);
    patchGuild(guildId, { events: [...others, event].sort((a, b) => a.startsAt.localeCompare(b.startsAt)) });
  });
  s.on('event:delete', ({ guildId, id }: { guildId: string; id: string }) => {
    const g = useApp.getState().guilds[guildId];
    if (g) patchGuild(guildId, { events: (g.events ?? []).filter((e) => e.id !== id) });
  });
  s.on('event:start', ({ guildId, id, title }: { guildId: string; id: string; title: string }) => {
    const st = useApp.getState();
    const g = st.guilds[guildId];
    const ev = g?.events?.find((e) => e.id === id);
    // avisa quem marcou interesse
    // Ocupado: o aviso de evento é não essencial e fica quieto
    if (g && ev && st.me && ev.interestedIds.includes(st.me.id) && !isBusyNow()) {
      playSound('mention');
      toast(`📅 Começou: ${title} (${g.name})`);
    }
    if (g) patchGuild(guildId, { events: [...(g.events ?? [])] });
  });

  s.on('reports:count', ({ open }: { open: number }) => set({ openReports: open }));
  s.on('support:count', ({ open }: { open: number }) => set({ openSupport: open }));
  s.on('apoio:count', ({ pending }: { pending: number }) => set({ pendingApoio: pending }));
  s.on('apoio:changed', () => window.dispatchEvent(new Event('resenha:apoio-update')));
  s.on('apoio:update', ({ status }: { status: string }) => {
    window.dispatchEvent(new Event('resenha:apoio-update'));
    if (status === 'confirmed') {
      toast('💚 Seu selo e seus anéis de Fundador chegaram! Escolha o seu anel no botão de coração. Obrigado por apoiar o Resenha.');
      if (!isBusyNow()) playSound('mention');
    }
  });
  s.on('support:changed', () => window.dispatchEvent(new Event('resenha:support-admin-update')));
  s.on('support:sync', () => window.dispatchEvent(new Event('resenha:support-sync')));
  s.on('support:update', () => {
    set((st) => ({ supportUnread: st.supportUnread + 1 }));
    window.dispatchEvent(new Event('resenha:support-update'));
    if (!useApp.getState().supportPage) toast('O suporte do Resenha respondeu seu chamado. Abra Suporte para ler.');
    if (!isBusyNow()) playSound('mention');
  });

  // a sessão foi encerrada em outro aparelho (ou a senha foi trocada)
  s.on('session:ended', () => {
    toast('Você foi desconectado deste aparelho.');
    window.dispatchEvent(new Event('resenha:unauthorized'));
  });

  s.on('connect_error', (err) => {
    if (err.message === 'unauthorized') window.dispatchEvent(new Event('resenha:unauthorized'));
    // conta com conexões demais: insistir não resolve (e cada tentativa custa uma consulta)
    else if (err.message !== 'too_many_connections' && !s.active) retryLater(s);
  });

  return s;
}

const pendingRefresh = new Map<string, ReturnType<typeof setTimeout>>();

/** Junta vários avisos seguidos (ex.: arrastar canais) em um só recarregamento. */
export function scheduleGuildRefresh(guildId: string) {
  clearTimeout(pendingRefresh.get(guildId));
  pendingRefresh.set(
    guildId,
    setTimeout(() => {
      pendingRefresh.delete(guildId);
      void refreshGuild(guildId);
    }, 150),
  );
}

export async function refreshGuild(guildId: string) {
  try {
    const { guild, voiceStates } = await api<{ guild: Guild; voiceStates: VoiceState[] }>(`/guilds/${guildId}`);
    upsertGuild(guild);
    useApp.setState((st) => ({
      voiceStates: {
        ...Object.fromEntries(Object.entries(st.voiceStates).filter(([, v]) => v.guildId !== guildId)),
        ...Object.fromEntries(voiceStates.map((v) => [v.socketId, v])),
      },
    }));
    // o canal aberto sumiu (excluído ou virou privado para mim): vai para o primeiro canal de texto
    const st = useApp.getState();
    if (st.selectedGuildId === guildId && st.selectedChannelId && !guild.channels.some((c) => c.id === st.selectedChannelId)) {
      useApp.setState({ selectedChannelId: guild.channels.find((c) => c.type === 'text')?.id ?? null });
    }
  } catch (err) {
    if ((err as { status?: number }).status === 404) removeGuild(guildId);
  }
}

export async function refreshDms() {
  try {
    setDms((await api<{ dms: DmChannel[] }>('/dms')).dms);
  } catch {
    /* tenta de novo no próximo evento */
  }
}

export async function refreshBlocks() {
  try {
    setBlocks((await api<{ blocks: PublicUser[] }>('/blocks')).blocks);
  } catch {
    /* idem */
  }
}

export async function refreshFriends() {
  try {
    setFriends((await api<{ friends: Friend[] }>('/friends')).friends);
  } catch {
    /* idem */
  }
}

export function disconnectSocket() {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  retries = 0;
  if (onVisibility) document.removeEventListener('visibilitychange', onVisibility);
  onVisibility = null;
  socket?.removeAllListeners();
  socket?.disconnect();
  socket = null;
}
