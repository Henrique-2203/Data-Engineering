import type { CSSProperties } from 'react';
import { EyeOff, Gamepad2, Minus, Monitor, Moon, Video, Volume2 } from 'lucide-react';
import type { FounderRing, PublicUser } from '../../../shared/types';
import { AVATAR_BADGES, avatarLayers, indicatorFor, type ActivityFlags, type AvatarBadgeId, type IndicatorSpec, type ViewedPresence } from '../../../shared/presence';

interface Props {
  user: (Pick<PublicUser, 'displayName' | 'avatarColor'> & { avatarId?: string | null; ring?: FounderRing | null }) | undefined;
  size?: number;
  /** modo antigo: bolinha simples online/offline. Preferir `presence`. */
  online?: boolean;
  speaking?: boolean;
  /** prévia: mostra este anel no lugar do da pessoa (null = sem anel) */
  ring?: FounderRing | null;
  /** Presença 2.0: indicador híbrido (canto inferior direito). Cor = presença; símbolo = atividade de maior prioridade. */
  presence?: ViewedPresence;
  flags?: ActivityFlags;
  /** insígnia decorativa (canto inferior esquerdo). Por padrão, quem tem anel de Fundador mostra a do Fundador. */
  badge?: AvatarBadgeId | null;
}

/** folhinha do Resenha (insígnia do Fundador) */
const Leaf = () => (
  <svg viewBox="0 0 24 24" aria-hidden>
    <path d="M5 19c8 0 14-6 14-14-8 0-14 6-14 14Z" fill="#06281a" />
    <path d="M5 19 13 11" stroke="#f5b301" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

/**
 * Anel decorativo em volta da foto (só vem do servidor para quem teve o apoio confirmado). Camada LOCAL, abaixo dos indicadores
 * (z-index menor). Base para novos anéis estáticos/animados: uma classe `fr-<nome>` no CSS; animações respeitam "reduzir movimento".
 */
export function FounderRingMark({ ring }: { ring: FounderRing; size?: number }) {
  return <span className={`founder-ring fr-${ring}`} aria-hidden />;
}

const ACTIVITY_ICON = { screen: Monitor, camera: Video, voice: Volume2, game: Gamepad2 } as const;
const GLYPH_ICON = { minus: Minus, moon: Moon, 'eye-off': EyeOff } as const;

function Symbol({ spec, px }: { spec: IndicatorSpec; px: number }) {
  if (spec.symbol === 'dot' || (px < 13 && spec.symbol !== 'voice')) return null;
  const Icon = spec.symbol in ACTIVITY_ICON ? ACTIVITY_ICON[spec.symbol as keyof typeof ACTIVITY_ICON] : GLYPH_ICON[spec.symbol as keyof typeof GLYPH_ICON];
  return <Icon size={Math.round(px * 0.64)} strokeWidth={3} aria-hidden />;
}

/** cores claras pedem símbolo escuro (contraste) */
const DARK_SYMBOL = new Set(['#3DDC97', '#F2BE42']);

/** Indicador híbrido de presença + atividade. */
export function PresenceIndicator({ presence, flags, px }: { presence: ViewedPresence; flags?: ActivityFlags; px: number }) {
  const spec = indicatorFor(presence, flags);
  return (
    <span
      className={`av-indicator ${DARK_SYMBOL.has(spec.color) ? 'sym-dark' : 'sym-light'}`}
      data-presence={presence}
      data-symbol={spec.symbol}
      style={{ background: spec.color, width: px, height: px }}
    >
      <Symbol spec={spec} px={px} />
    </span>
  );
}

/** Foto de perfil (inclusive GIF) ou, sem foto, a inicial na cor escolhida. */
export function Avatar({ user, size = 32, online, speaking, ring: preview, presence, flags, badge }: Props) {
  const initial = (user?.displayName ?? '?').trim().charAt(0).toUpperCase() || '?';
  const ring = preview !== undefined ? preview : user?.ring;
  const layers = avatarLayers(size);
  const badgeId: AvatarBadgeId | null = badge !== undefined ? badge : ring ? 'fundador' : null;
  const label = presence !== undefined && layers.indicator ? indicatorFor(presence, flags).label : undefined;
  return (
    <span
      className={`avatar${speaking ? ' speaking' : ''}${ring ? ' has-ring' : ''}`}
      style={{ width: size, height: size, fontSize: size * 0.45, background: user?.avatarColor ?? '#555', '--av': `${size}px` } as CSSProperties}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      {user?.avatarId ? <img src={`/api/images/${user.avatarId}`} alt="" className="avatar-img" loading="lazy" draggable={false} /> : initial}
      {ring && layers.ring && <FounderRingMark ring={ring} size={size} />}
      {layers.badge && badgeId && (
        <span className={`av-badge badge-${badgeId}`} title={`${AVATAR_BADGES[badgeId].label}. ${AVATAR_BADGES[badgeId].note}`} style={{ width: layers.badgeSize, height: layers.badgeSize }}>
          <Leaf />
        </span>
      )}
      {presence !== undefined && layers.indicator && <PresenceIndicator presence={presence} flags={flags} px={layers.indicatorSize} />}
      {presence === undefined && online !== undefined && <span className={`presence ${online ? 'on' : 'off'}`} />}
    </span>
  );
}
