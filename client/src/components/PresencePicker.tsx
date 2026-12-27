import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { PRESENCE_INFO, PRESENCE_STATUSES, indicatorFor, type PresenceStatus } from '../../../shared/presence';
import { useApp } from '../store/app';
import { myViewedPresence, setMyPresence, useViewedPresence } from '../lib/presenceView';
import { Avatar, PresenceIndicator } from './Avatar';

/**
 * Seletor de status no próprio avatar. Computador: popover acima do avatar. Celular (≤900px): folha que sobe da base, com fundo
 * escurecido e respeitando a área segura. Acessível: menu com itens de rádio, setas, Home/End, Esc fecha e devolve o foco.
 */
export function PresencePicker({ size = 34, speaking, children }: { size?: number; speaking?: boolean; children?: ReactNode }) {
  const me = useApp((s) => s.me)!;
  const myPresence = useApp((s) => s.myPresence);
  const auto = useApp((s) => s.myPresenceAuto);
  const { presence, flags } = useViewedPresence(me.id);
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    if (!open) return;
    const idx = Math.max(0, PRESENCE_STATUSES.indexOf(myPresence));
    items.current[idx]?.focus();
    const onDoc = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open, myPresence]);

  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  const onKey = (e: React.KeyboardEvent) => {
    const cur = items.current.findIndex((el) => el === document.activeElement);
    const n = PRESENCE_STATUSES.length;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); items.current[(cur + 1) % n]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); items.current[(cur - 1 + n) % n]?.focus(); }
    else if (e.key === 'Home') { e.preventDefault(); items.current[0]?.focus(); }
    else if (e.key === 'End') { e.preventDefault(); items.current[n - 1]?.focus(); }
    else if (e.key === 'Tab') setOpen(false);
  };
  const current = indicatorFor(myViewedPresence({ myPresence, myPresenceAuto: auto }), flags);

  return (
    <div className="pp-wrap" ref={wrap}>
      <button
        ref={trigger}
        type="button"
        className="pp-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Seu status: ${current.label}. Abrir opções de status`}
        title={`Status: ${current.label}`}
        data-testid="presence-trigger"
        onClick={() => setOpen((o) => !o)}
      >
        <Avatar user={me} size={size} speaking={speaking} presence={presence} flags={flags} />
      </button>
      {children}
      {open && (
        <>
          <div className="pp-backdrop" onClick={() => setOpen(false)} />
          <div className="pp-menu" role="menu" aria-label="Seu status" onKeyDown={onKey} data-testid="presence-menu">
            <div className="pp-title">Seu status</div>
            {PRESENCE_STATUSES.map((s: PresenceStatus, i) => {
              const info = PRESENCE_INFO[s];
              return (
                <button
                  key={s}
                  ref={(el) => { items.current[i] = el; }}
                  type="button"
                  role="menuitemradio"
                  aria-checked={myPresence === s}
                  className="pp-item"
                  data-status={s}
                  onClick={() => { void setMyPresence(s); close(); }}
                >
                  <span className="pp-dot" aria-hidden><PresenceIndicator presence={s} px={18} /></span>
                  <span>
                    <b>{info.label}</b>
                    <small>{info.description}</small>
                  </span>
                  {myPresence === s ? <Check size={16} aria-hidden /> : <span />}
                </button>
              );
            })}
            {myPresence === 'online' && auto && <div className="pp-hint">Você ficou Ausente sozinho por inatividade. Ao voltar a usar, volta para Online.</div>}
            <div className="pp-legend">
              Cor = status. Símbolo = o que você está fazendo (prioridade: transmitir a tela, câmera, voz, jogo). Em Indisponível, nada disso aparece para os outros.
            </div>
          </div>
        </>
      )}
    </div>
  );
}
