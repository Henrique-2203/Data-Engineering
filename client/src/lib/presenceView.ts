import { useApp, toast } from '../store/app';
import { useVoice } from '../store/voice';
import { api, ApiError } from './api';
import type { Guild, VoiceState } from '../../../shared/types';
import {
  PRESENCE_INFO, indicatorFor, screenCountsForIndicator, type ActivityFlags, type IndicatorSpec, type PresenceStatus, type ViewedPresence,
} from '../../../shared/presence';

/**
 * Presença 2.0 no cliente. Tudo o que aparece nos avatares sai DAQUI, a partir do que o servidor mandou:
 *  - presença: `online` (quem aparece conectado) + `presence` (Ocupado/Ausente); invisível e desconectado chegam iguais (ausentes);
 *  - atividades: estado de voz do servidor (tela, câmera, voz) e o jogo informado pelo app de desktop.
 * O cliente nunca inventa atividade a partir de dados próprios.
 */

/** Meu estado já combinando a ausência automática (só vale quando o manual é Online). */
export function myViewedPresence(st: { myPresence: PresenceStatus; myPresenceAuto: boolean }): ViewedPresence {
  if (st.myPresence === 'online' && st.myPresenceAuto) return 'away';
  return st.myPresence;
}

/** Atividade pública de voz só vem de um canal visível de um servidor do qual faço parte. */
export function isSharedGuildCall(state: VoiceState, guilds: Record<string, Guild>): boolean {
  return !!state.guildId && !!guilds[state.guildId]?.channels.some((channel) => channel.id === state.channelId && channel.type === 'voice');
}

/**
 * Chave curta e comparável por valor (evita re-renderizar todo avatar a cada mudança do mapa de voz).
 * Para ver a transmissão de outra pessoa no indicador, preciso estar na mesma call e ter acesso
 * confirmado pelo servidor em `screen:access`. Fora da audiência, vale a próxima atividade visível.
 */
function flagsKey(st: ReturnType<typeof useApp.getState>, userId: string): string {
  const isSelf = st.me?.id === userId;
  if (!isSelf && !st.online[userId]) return '0000';
  const vc = useVoice.getState();
  let screen = 0, camera = 0, voice = 0;
  for (const v of Object.values(st.voiceStates)) {
    if (v.userId !== userId || (!isSelf && !isSharedGuildCall(v, st.guilds))) continue;
    voice = 1;
    if (v.camera) camera = 1;
    const canSeeScreen = screenCountsForIndicator({ isSelf, inSameCall: vc.status !== 'idle' && vc.channelId === v.channelId, confirmedByServer: !!vc.screenAllowed[v.socketId] && !vc.screenBlocked[v.socketId] });
    if (v.screen && canSeeScreen) screen = 1;
  }
  const act = st.activities[userId];
  const game = act && act.kind !== 'music' ? 1 : 0;
  return `${screen}${camera}${voice}${game}`;
}

export function flagsFromKey(key: string): ActivityFlags {
  return { screen: key[0] === '1', camera: key[1] === '1', voice: key[2] === '1', game: key[3] === '1' };
}

/** O que mostrar no avatar de alguém: presença vista por mim + atividades (para a prioridade do indicador). */
export function useViewedPresence(userId: string | undefined): { presence: ViewedPresence; flags: ActivityFlags } {
  const presence = useApp((st): ViewedPresence => {
    if (!userId) return 'offline';
    if (st.me?.id === userId) return myViewedPresence(st);
    return st.online[userId] ? st.presence[userId] ?? 'online' : 'offline';
  });
  // reavalia também quando a minha call/audiência muda (a chave de tela depende disso)
  useVoice((v) => `${v.status}|${v.channelId}|${Object.keys(v.screenBlocked).join(',')}|${Object.keys(v.screenAllowed).join(',')}`);
  const key = useApp((st) => (userId ? flagsKey(st, userId) : '0000'));
  return { presence, flags: flagsFromKey(key) };
}

export function useIndicator(userId: string | undefined): IndicatorSpec {
  const { presence, flags } = useViewedPresence(userId);
  return indicatorFor(presence, flags);
}

/** Está em Ocupado agora? (avisos não essenciais ficam quietos; mensagens diretas, menções e segurança continuam) */
export const isBusyNow = () => {
  const st = useApp.getState();
  return st.myPresence === 'busy';
};

/** Troca meu status manual: aparece na hora e o servidor confirma/sincroniza as outras sessões. Se falhar, volta ao anterior. */
export async function setMyPresence(status: PresenceStatus) {
  const before = useApp.getState().myPresence;
  if (before === status) return;
  useApp.setState({ myPresence: status, myPresenceAuto: false });
  try {
    await api('/me/presence', { method: 'PUT', body: { status } });
    toast(status === 'unavailable' ? 'Você está Indisponível: ninguém vê que você está online.' : `Status: ${PRESENCE_INFO[status].label}.`);
  } catch (err) {
    useApp.setState({ myPresence: before });
    toast(err instanceof ApiError ? err.message : 'Não consegui mudar o status agora. Tente de novo.');
  }
}
