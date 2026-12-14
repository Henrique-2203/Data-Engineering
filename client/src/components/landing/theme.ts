import { useCallback, useEffect, useState } from 'react';

/**
 * Tema da página inicial, separado do tema do app (resenha.appearance): trocar aqui não muda o app.
 * Padrão: seguir o sistema. A primeira pintura é feita por /lp-theme.js (sem piscar); este hook
 * mantém o atributo em dia, acompanha o sistema e grava a escolha manual.
 */
export type LpThemeMode = 'system' | 'light' | 'dark';
export type LpTheme = 'light' | 'dark';

export const LP_THEME_KEY = 'resenha.lpTheme';
/** fundo de cada tema (barra do navegador no celular) */
const THEME_COLOR: Record<LpTheme, string> = { dark: '#0B0E13', light: '#F7F9F8' };

function readMode(): LpThemeMode {
  try {
    const v = localStorage.getItem(LP_THEME_KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

const systemDark = () => typeof matchMedia === 'undefined' || matchMedia('(prefers-color-scheme: dark)').matches;
export const resolveLpTheme = (mode: LpThemeMode): LpTheme => (mode === 'system' ? (systemDark() ? 'dark' : 'light') : mode);

function apply(theme: LpTheme) {
  document.documentElement.dataset.lpTheme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[theme]);
}

export function useLpTheme() {
  const [mode, setModeState] = useState<LpThemeMode>(readMode);
  const [theme, setTheme] = useState<LpTheme>(() => resolveLpTheme(readMode()));

  useEffect(() => {
    const update = () => {
      const t = resolveLpTheme(mode);
      setTheme(t);
      apply(t);
    };
    update();
    if (mode !== 'system' || typeof matchMedia === 'undefined') return;
    const mq = matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, [mode]);

  const setMode = useCallback((m: LpThemeMode) => {
    setModeState(m);
    try {
      if (m === 'system') localStorage.removeItem(LP_THEME_KEY);
      else localStorage.setItem(LP_THEME_KEY, m);
    } catch {
      /* navegador sem localStorage: vale só nesta visita */
    }
  }, []);

  return { mode, theme, setMode };
}

/** prefers-reduced-motion, acompanhando mudanças */
export function useReducedMotion() {
  const query = '(prefers-reduced-motion: reduce)';
  const [reduce, setReduce] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(query).matches);
  useEffect(() => {
    if (typeof matchMedia === 'undefined') return;
    const mq = matchMedia(query);
    const on = () => setReduce(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return reduce;
}

/** "Economia de dados" ligada no navegador (Chrome/Android). Onde não existe, considera desligada. */
export const saveDataOn = () => {
  try {
    return (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;
  } catch {
    return false;
  }
};
