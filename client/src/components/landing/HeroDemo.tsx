import { useEffect, useRef, useState } from 'react';

/** A demo animada roda uma vez, quando a reação entra na tela. A vitrine usa o quadro final. */
type Mode = 'waiting' | 'played' | 'static';
function initialMode(animate: boolean): Mode {
  if (!animate || typeof window === 'undefined' || typeof matchMedia === 'undefined') return 'static';
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return 'static';
  return 'IntersectionObserver' in window ? 'waiting' : 'static';
}

function useStartWhenSeen(animate: boolean) {
  const ref = useRef<HTMLSpanElement>(null);
  const [mode, setMode] = useState<Mode>(() => initialMode(animate));
  useEffect(() => {
    if (mode !== 'waiting' || !ref.current) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setMode('played');
          io.disconnect();
        }
      },
      { threshold: 1, rootMargin: '0px 0px -10% 0px' },
    );
    io.observe(ref.current);
    return () => io.disconnect();
  }, [mode]);
  return { ref, mode };
}

/**
 * Demonstração do topo, feita em HTML/CSS (sem vídeo, GIF, imagem externa ou biblioteca de animação).
 * Dados 100% fictícios: apelidos de bicho, canal e horários inventados.
 * As mensagens aparecem prontas na primeira pintura; só o indicador de quem fala e a reação 🔥
 * (entra e o contador vai de 2 para 3) animam, uma vez, ao entrar na tela. Com "reduzir movimento" fica tudo parado no estado final.
 * Para leitor de tela é uma imagem com descrição (sem botões falsos e sem anúncios ao vivo).
 */
const PEOPLE = {
  capivara: { name: 'Capivara', initial: 'C', tone: 'a' },
  tatu: { name: 'Tatu', initial: 'T', tone: 'b' },
  jabuti: { name: 'Jabuti', initial: 'J', tone: 'c' },
} as const;

type Person = (typeof PEOPLE)[keyof typeof PEOPLE];

const Avatar = ({ p, size = 'md' }: { p: Person; size?: 'sm' | 'md' }) => (
  <span className={`lp2-demo-av tone-${p.tone} ${size}`}>{p.initial}</span>
);

export function HeroDemo({ animate = true }: { animate?: boolean }) {
  const { ref, mode } = useStartWhenSeen(animate);
  return (
    <div
      className={`lp2-demo is-${mode}`}
      data-motion={mode}
      role="img"
      aria-label="Demonstração ilustrativa do Resenha: no canal geral, Capivara chama a turma para jogar, a mensagem recebe reações de fogo e Tatu responde que já está na call, onde aparece falando."
    >
      <div className="lp2-demo-grid" aria-hidden="true">
        <aside className="lp2-demo-call">
          <p className="lp2-demo-label">
            <span className="lp2-demo-live" /> Na call · jogatina
          </p>
          <ul>
            <li className="is-speaking">
              <span className="lp2-demo-ring">
                <Avatar p={PEOPLE.tatu} size="sm" />
              </span>
              <span className="lp2-demo-who">{PEOPLE.tatu.name}</span>
              <span className="lp2-demo-eq">
                <i />
                <i />
                <i />
              </span>
            </li>
            <li>
              <Avatar p={PEOPLE.capivara} size="sm" />
              <span className="lp2-demo-who">{PEOPLE.capivara.name}</span>
            </li>
            <li>
              <Avatar p={PEOPLE.jabuti} size="sm" />
              <span className="lp2-demo-who">{PEOPLE.jabuti.name}</span>
            </li>
          </ul>
        </aside>
        <section className="lp2-demo-chat">
          <p className="lp2-demo-label">
            <span className="lp2-demo-hash">#</span> geral
          </p>
          <ol className="lp2-demo-msgs">
            <li>
              <Avatar p={PEOPLE.capivara} />
              <div>
                <p className="lp2-demo-meta">
                  <b>{PEOPLE.capivara.name}</b> <span>21:02</span>
                </p>
                <p className="lp2-demo-text">bora uma partida hoje?</p>
                <span ref={ref} className="lp2-demo-react">
                  🔥{' '}
                  <b className="lp2-demo-count">
                    <span className="was">2</span>
                    <span className="now">3</span>
                  </b>
                </span>
              </div>
            </li>
            <li>
              <Avatar p={PEOPLE.tatu} />
              <div>
                <p className="lp2-demo-meta">
                  <b>{PEOPLE.tatu.name}</b> <span>21:03</span>
                </p>
                <p className="lp2-demo-text">bora! já tô na call 🎮</p>
              </div>
            </li>
          </ol>
        </section>
      </div>
    </div>
  );
}
