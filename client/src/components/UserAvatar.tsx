import { Avatar } from './Avatar';
import { useViewedPresence } from '../lib/presenceView';

type AvatarProps = Parameters<typeof Avatar>[0];

/** Avatar de uma pessoa com o indicador híbrido de presença/atividade (lê a presença do que o servidor liberou para mim). */
export function UserAvatar({ userId, ...rest }: Omit<AvatarProps, 'presence' | 'flags' | 'online'> & { userId: string | undefined }) {
  const { presence, flags } = useViewedPresence(userId);
  return <Avatar {...rest} presence={presence} flags={flags} />;
}
