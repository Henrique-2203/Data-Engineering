import { useEffect, useRef, useState } from 'react';

/** Usa o contêiner rolável da landing e mantém o progresso fora do ciclo de render do React. */
export function useScrollTilt() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const scene = ref.current;
    const scroller = scene?.closest('.lp');
    if (!scene || !scroller) return;

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let frame: number | null = null;

    const update = () => {
      frame = null;
      if (reduced.matches) {
        scene.style.removeProperty('--lp2-tilt-progress');
        return;
      }

      const height = scroller.clientHeight;
      const top = scene.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      const start = height * 0.94;
      const end = height * 0.26;
      const progress = height ? Math.min(1, Math.max(0, (start - top) / (start - end))) : 1;
      scene.style.setProperty('--lp2-tilt-progress', progress.toFixed(4));
    };

    function schedule() {
      if (frame === null) frame = requestAnimationFrame(update);
    }

    scroller.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    reduced.addEventListener('change', schedule);
    schedule();
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      scroller.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      reduced.removeEventListener('change', schedule);
    };
  }, []);

  return ref;
}

/**
 * Microinteração que roda UMA vez, quando o card aparece na tela.
 * - `armed`: JS ativo, com IntersectionObserver e sem "reduzir movimento" → o CSS esconde só as
 *   partes que vão entrar animadas. Sem isso, tudo fica visível no estado final (nada some).
 * - `played`: o card apareceu → a animação roda e não repete.
 */
export function useInViewOnce<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [armed, setArmed] = useState(false);
  const [played, setPlayed] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof window === 'undefined' || !('IntersectionObserver' in window)) return;
    if (typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    setArmed(true);
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setPlayed(true);
          io.disconnect();
        }
      },
      { threshold: 0.6 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return { ref, className: `${armed ? 'lp2-armed' : ''}${played ? ' lp2-played' : ''}` };
}
