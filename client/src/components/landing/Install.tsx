import { useEffect, useState, type ReactNode } from 'react';
import { Smartphone, X } from 'lucide-react';
import { canPrompt, isIos, isMobile, isStandalone, onInstallChange, promptInstall } from '../../lib/install';
import { useDialogFocus } from '../../lib/dialogFocus';

/**
 * Instalar como app web (PWA), sem loja e sem arquivo: pedido do navegador quando existe
 * (Chrome/Edge no Android e no PC) ou passo a passo (iPhone/iPad e quando não há pedido).
 * Mesmo mecanismo de antes (lib/install), só saiu de dentro da Landing para ser compartilhado.
 */
export function useInstall() {
  const [, force] = useState(0);
  const [help, setHelp] = useState(false);
  useEffect(() => onInstallChange(() => force((n) => n + 1)), []);
  async function start() {
    if (canPrompt()) {
      if (await promptInstall()) window.location.href = '/app';
      return;
    }
    setHelp(true);
  }
  const dialog = help ? <InstallHelp onClose={() => setHelp(false)} /> : null;
  return { installed: isStandalone(), start, dialog };
}

export function InstallButton({ primary, className, children }: { primary?: boolean; className?: string; children?: ReactNode }) {
  const { installed, start, dialog } = useInstall();
  if (installed) return null;
  return (
    <>
      <button type="button" className={className ?? `lp-btn${primary ? ' primary' : ''}`} onClick={() => void start()}>
        {children ?? (
          <>
            <Smartphone size={18} /> Instalar no celular
          </>
        )}
      </button>
      {dialog}
    </>
  );
}

export function InstallHelp({ onClose }: { onClose(): void }) {
  const ios = isIos();
  const mobile = isMobile();
  const ref = useDialogFocus<HTMLDivElement>(onClose);
  return (
    <div className="lp-modal" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className="lp-modal-box" role="dialog" aria-modal="true" aria-labelledby="lp-install-title" tabIndex={-1}>
        <button type="button" className="lp-modal-x" aria-label="Fechar" onClick={onClose}>
          <X size={20} />
        </button>
        <img src="/icon.svg" alt="" width={64} height={64} />
        <h3 id="lp-install-title">{ios ? 'Adicionar o Resenha à Tela de Início' : 'Instalar o Resenha no celular'}</h3>
        {!mobile ? (
          <>
            <p>
              Abra este endereço no navegador do celular e toque em <strong>Instalar no celular</strong>:
            </p>
            <p className="lp-modal-url">resenhabr.com.br</p>
          </>
        ) : ios ? (
          <>
            <ol>
              <li>
                Abra <strong>resenhabr.com.br</strong> no <strong>Safari</strong>.
              </li>
              <li>
                Toque em <strong>Compartilhar</strong> (o quadrado com a seta para cima).
              </li>
              <li>
                Escolha <strong>Adicionar à Tela de Início</strong> e toque em <strong>Adicionar</strong>.
              </li>
            </ol>
            <p className="lp-small">
              Em outros navegadores do iPhone e do iPad, procure &quot;Adicionar à Tela de Início&quot; no menu Compartilhar; se não aparecer, use o
              Safari.
            </p>
          </>
        ) : (
          <ol>
            <li>
              Abra o site no <strong>Chrome</strong>.
            </li>
            <li>
              Toque nos <strong>três pontinhos ⋮</strong> no canto de cima.
            </li>
            <li>
              Escolha <strong>Instalar app</strong> (ou <strong>Adicionar à tela inicial</strong>).
            </li>
          </ol>
        )}
        <p className="lp-small">Sem loja e sem baixar arquivo: o app abre o próprio Resenha, então está sempre atualizado.</p>
      </div>
    </div>
  );
}
