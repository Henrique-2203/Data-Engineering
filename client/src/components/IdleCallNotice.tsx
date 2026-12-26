import { useEffect, useState } from 'react';
import { useDialogFocus } from '../lib/dialogFocus';
import { findChannel } from '../store/app';
import { voice } from '../voice/engine';
import { keepCall, useIdleCall } from '../voice/idleCall';

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const spoken = (s: number) => (s >= 60 ? `${Math.ceil(s / 60)} minuto${s > 60 ? 's' : ''}` : `${s} segundos`);

/** "Ainda está por aí?": aviso para quem ficou sozinho e parado numa call, e a explicação depois de sair dela. */
export function IdleCallNotice() {
  const warning = useIdleCall((s) => s.warning);
  const left = useIdleCall((s) => s.left);
  if (warning) return <Warning key={warning.id} {...warning} />;
  if (left) return <Left channelId={left} />;
  return null;
}

function Warning({ endsAt, sending, failed }: { endsAt: number; sending?: boolean; failed?: boolean }) {
  const secs = () => Math.max(0, Math.ceil((endsAt - performance.now()) / 1000));
  const [now, setNow] = useState(secs);
  const box = useDialogFocus<HTMLDivElement>(keepCall);
  useEffect(() => {
    setNow(secs());
    const t = setInterval(() => setNow(secs()), 500);
    return () => clearInterval(t);
  }, [endsAt]);
  // o leitor de tela não precisa ouvir cada segundo: fala a cada minuto, aos 30 s e aos 10 s
  const mark = now > 60 ? Math.ceil(now / 60) * 60 : now > 30 ? 60 : now > 10 ? 30 : 10;
  return (
    <div className="modal-backdrop ask-backdrop">
      <div ref={box} className="modal ask-modal idle-call" role="alertdialog" aria-modal="true" aria-labelledby="idle-title" aria-describedby="idle-text">
        <h2 id="idle-title">Ainda está por aí?</h2>
        <p id="idle-text" className="muted ask-message">
          Só tem você na call há um tempo. Se não responder, você sai só da call: sua conta e o chat continuam abertos.
        </p>
        <div className="idle-count" aria-hidden="true">
          {clock(now)}
        </div>
        <span className="sr-only" role="status">
          Faltam {spoken(mark)}.
        </span>
        {failed && (
          <p className="idle-failed" role="alert">
            O servidor não confirmou. Tente de novo.
          </p>
        )}
        <div className="modal-actions">
          {/* (aria-disabled em vez de disabled: o foco não some do botão) */}
          <button type="button" className="btn primary" aria-disabled={!!sending} onClick={keepCall}>
            {sending ? 'Confirmando…' : failed ? 'Tentar de novo' : 'Continuar na chamada'}
          </button>
          <button type="button" className="btn ghost" onClick={() => voice.leave()}>
            Sair da chamada
          </button>
        </div>
      </div>
    </div>
  );
}

function Left({ channelId }: { channelId: string }) {
  const close = () => useIdleCall.setState({ left: null });
  const box = useDialogFocus<HTMLDivElement>(close);
  const channel = findChannel(channelId);
  return (
    <div className="modal-backdrop ask-backdrop">
      <div ref={box} className="modal ask-modal idle-call" role="alertdialog" aria-modal="true" aria-labelledby="idle-title" aria-describedby="idle-text">
        <h2 id="idle-title">Você saiu da call</h2>
        <p id="idle-text" className="muted ask-message">
          Só tinha você nela, sem atividade há um tempo. Sua conta e o chat continuam normais, e você pode voltar quando quiser.
        </p>
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={close}>
            Fechar
          </button>
          {channel && (
            <button
              type="button"
              className="btn primary"
              onClick={() => {
                close();
                void voice.join(channelId);
              }}
            >
              Voltar para a call
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
