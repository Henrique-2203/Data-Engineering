import { RefreshCw, ShieldOff, ToggleLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { initNotifications, useNotifications } from '../../store/notifications';
import { Skeleton, StateBox } from './meta';

/**
 * Só mostra o conteúdo quando o motor está ligado e a conta é da equipe. Cada situação tem a sua mensagem:
 * motor desativado (padrão), permissão revogada, falha de consulta, carregando.
 */
export function EngineGate({ children }: { children: ReactNode }) {
  const engine = useNotifications((s) => s.engine);
  const error = useNotifications((s) => s.error);
  if (engine === 'ready') return <>{children}</>;
  if (engine === 'off')
    return (
      <StateBox tone="info" icon={<ToggleLeft size={22} />} title="Notificações desativadas neste servidor">
        O motor de notificações está desligado (é o padrão até a liberação). Os indicadores da página inicial continuam funcionando; alertas, atividades e preferências aparecem quando o motor for ligado.
      </StateBox>
    );
  if (engine === 'denied')
    return (
      <StateBox tone="warn" icon={<ShieldOff size={22} />} title="Sem permissão">
        Esta conta não faz mais parte da equipe. Nenhuma notificação administrativa é exibida.
      </StateBox>
    );
  if (engine === 'error')
    return (
      <StateBox tone="bad" title="Não foi possível consultar as notificações" action={<button className="fc-btn" onClick={() => void initNotifications()}><RefreshCw size={16} /> Tentar de novo</button>}>
        {error ?? 'Falha na consulta.'}
      </StateBox>
    );
  return <Skeleton lines={5} />;
}
