/**
 * Avatar & Presence System 2.0: contrato compartilhado entre servidor e cliente.
 *
 * Status MANUAL (a pessoa escolhe, o servidor valida e guarda por conta):
 *  - online:      aparece online;
 *  - busy:        ocupado (silencia avisos não essenciais; mensagens e alertas de segurança continuam);
 *  - away:        ausente;
 *  - unavailable: indisponível = invisível para terceiros (para eles a pessoa fica como desconectada).
 *
 * "Desconectado" e "invisível" são coisas DIFERENTES dentro do servidor, mas NINGUÉM de fora enxerga a diferença:
 * o que sai por API/evento é só `online | busy | away` (presente) ou a ausência da pessoa (desconectada ou invisível).
 */

export type PresenceStatus = 'online' | 'busy' | 'away' | 'unavailable';
export const PRESENCE_STATUSES: readonly PresenceStatus[] = ['online', 'busy', 'away', 'unavailable'];
export const isPresenceStatus = (v: unknown): v is PresenceStatus => typeof v === 'string' && (PRESENCE_STATUSES as readonly string[]).includes(v);

/** O que terceiros podem ver de alguém que aparece conectado (nunca 'unavailable'). */
export type PresenceShown = 'online' | 'busy' | 'away';

export interface PresenceInfo {
  label: string;
  description: string;
  color: string;
  /** símbolo usado SOZINHO quando não há atividade (acessível para quem não distingue cores) */
  glyph: 'dot' | 'minus' | 'moon' | 'eye-off';
}

export const PRESENCE_INFO: Record<PresenceStatus, PresenceInfo> = {
  online: { label: 'Online', description: 'Disponível para conversar.', color: '#3DDC97', glyph: 'dot' },
  busy: { label: 'Ocupado', description: 'Silencia avisos não essenciais. Mensagens e alertas de segurança continuam.', color: '#F05A63', glyph: 'minus' },
  away: { label: 'Ausente', description: 'Mostra que você saiu por um tempo.', color: '#F2BE42', glyph: 'moon' },
  unavailable: { label: 'Indisponível', description: 'Ninguém vê que você está online. Você continua usando tudo normalmente.', color: '#85909F', glyph: 'eye-off' },
};

/** Cor do ponto de quem está desconectado (e de quem está invisível, visto por terceiros). */
export const OFFLINE_COLOR = '#85909F';

/** Atividades que podem aparecer no indicador, da MAIS para a MENOS importante. */
export type ActivityKind = 'screen' | 'camera' | 'voice' | 'game';
export const ACTIVITY_PRIORITY: readonly ActivityKind[] = ['screen', 'camera', 'voice', 'game'];

export interface ActivityFlags {
  screen?: boolean;
  camera?: boolean;
  voice?: boolean;
  game?: boolean;
}

export const ACTIVITY_LABEL: Record<ActivityKind, string> = {
  screen: 'Transmitindo a tela',
  camera: 'Com a câmera ligada',
  voice: 'Em chamada de voz',
  game: 'Jogando',
};

/** Todas as atividades ativas, ordenadas por prioridade (o perfil mostra todas as autorizadas). */
export function activeActivities(flags: ActivityFlags): ActivityKind[] {
  return ACTIVITY_PRIORITY.filter((k) => flags[k]);
}

/** A atividade que vence no indicador: transmissão de tela > câmera/vídeo > voz > jogo. Sem nenhuma: null (vale a presença). */
export function topActivity(flags: ActivityFlags): ActivityKind | null {
  return activeActivities(flags)[0] ?? null;
}

/** O que o indicador híbrido desenha: a cor vem da presença; o símbolo, da atividade (ou do próprio status, sem atividade). */
export interface IndicatorSpec {
  color: string;
  symbol: ActivityKind | PresenceInfo['glyph'];
  /** texto para leitor de tela e dica (ex.: "Ocupado, transmitindo a tela") */
  label: string;
}

export type ViewedPresence = PresenceShown | 'unavailable' | 'offline';

export function indicatorFor(presence: ViewedPresence, flags: ActivityFlags = {}): IndicatorSpec {
  const top = topActivity(flags);
  const base =
    presence === 'offline'
      ? { color: OFFLINE_COLOR, glyph: 'dot' as const, label: 'Desconectado' }
      : { color: PRESENCE_INFO[presence].color, glyph: PRESENCE_INFO[presence].glyph, label: PRESENCE_INFO[presence].label };
  if (!top) return { color: base.color, symbol: base.glyph, label: base.label };
  return { color: base.color, symbol: top, label: `${base.label}, ${ACTIVITY_LABEL[top].toLowerCase()}` };
}

/** Insígnia decorativa do avatar (canto inferior esquerdo). NÃO é cargo, verificação nem permissão. */
export type AvatarBadgeId = 'fundador';
export interface AvatarBadgeInfo {
  id: AvatarBadgeId;
  label: string;
  /** frase fixa para deixar claro que é só decoração */
  note: string;
}
export const AVATAR_BADGES: Record<AvatarBadgeId, AvatarBadgeInfo> = {
  fundador: { id: 'fundador', label: 'Apoiador Fundador', note: 'Insígnia decorativa. Não é cargo, verificação nem permissão.' },
};

/** Tamanhos do avatar (px) e o que cabe em cada um. Máximo de dois indicadores, e só o funcional nos pequenos. */
export function avatarLayers(size: number): { indicator: boolean; badge: boolean; ring: boolean; indicatorSize: number; badgeSize: number } {
  if (size < 20) return { indicator: false, badge: false, ring: false, indicatorSize: 0, badgeSize: 0 };
  if (size < 40) return { indicator: true, badge: false, ring: size >= 28, indicatorSize: Math.max(8, Math.round(size * 0.34)), badgeSize: 0 };
  return {
    indicator: true,
    badge: true,
    ring: true,
    indicatorSize: Math.max(12, Math.round(size * 0.3)),
    badgeSize: Math.max(14, Math.round(size * 0.32)),
  };
}

/**
 * A transmissão de tela só entra no indicador de quem pode mesmo assisti-la: a própria pessoa, ou alguém que está na MESMA call
 * e para quem o servidor CONFIRMOU a audiência (`screen:access` com allowed=true). Desconhecido = não. Para os demais, o indicador cai para câmera/voz.
 */
export function screenCountsForIndicator(o: { isSelf: boolean; inSameCall: boolean; confirmedByServer: boolean }): boolean {
  // falha fechado: sem confirmação positiva do servidor (estado desconhecido) a tela NÃO entra no indicador
  return o.isSelf || (o.inSameCall && o.confirmedByServer);
}
