import { useEffect, useRef } from 'react';

/** sem ninguém mexer por este tempo, a tela para de se atualizar sozinha */
const REST_MS = 10 * 60_000;

/**
 * Atualiza uma tela de tempos em tempos SÓ enquanto alguém está olhando: com a aba escondida, ou depois de 10 min sem ninguém mexer,
 * para (e atualiza na hora em que a pessoa volta). Um painel da equipe esquecido aberto consultava o banco a cada 15 a 30 s, dia e
 * noite, e ele nunca dormia.
 */
export function usePolling(load: () => void, everyMs: number) {
  const fn = useRef(load);
  fn.current = load;
  useEffect(() => {
    let last = Date.now();
    let missed = false;
    const run = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last > REST_MS) missed = true;
      else fn.current();
    };
    const wake = () => {
      last = Date.now();
      if (!missed || document.visibilityState !== 'visible') return;
      missed = false;
      fn.current();
    };
    const t = setInterval(run, everyMs);
    const events = ['pointerdown', 'pointermove', 'keydown', 'wheel'] as const;
    for (const e of events) window.addEventListener(e, wake, { passive: true });
    document.addEventListener('visibilitychange', wake);
    return () => {
      clearInterval(t);
      for (const e of events) window.removeEventListener(e, wake);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [everyMs]);
}
