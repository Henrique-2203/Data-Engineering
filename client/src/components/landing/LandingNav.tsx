import { useEffect, useId, useRef, useState, type MouseEvent } from 'react';
import { Menu, Monitor, Moon, Sun, X } from 'lucide-react';
import { hasSession } from '../../lib/api';
import type { LpThemeMode } from './theme';

/** Âncoras das seções da landing. */
const LINKS = [
  { href: '#recursos', label: 'Recursos' },
  { href: '#telas', label: 'Telas' },
  { href: '#videos', label: 'Transmissão' },
  { href: '#comparar', label: 'Comparar' },
  { href: '#baixar', label: 'Plataformas' },
] as const;

/** Rola até a seção e leva o foco para ela (quem usa teclado ou leitor de tela continua dali). */
export function goToSection(id: string, smooth = true) {
  const el = document.getElementById(id);
  if (!el) return false;
  if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
  const reduce = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView({ behavior: smooth && !reduce ? 'smooth' : 'auto', block: 'start' });
  el.focus({ preventScroll: true });
  return true;
}

const THEMES: { id: LpThemeMode; label: string; Icon: typeof Sun }[] = [
  { id: 'system', label: 'Sistema', Icon: Monitor },
  { id: 'light', label: 'Claro', Icon: Sun },
  { id: 'dark', label: 'Escuro', Icon: Moon },
];

export function ThemeControl({ mode, onChange, compact }: { mode: LpThemeMode; onChange(m: LpThemeMode): void; compact?: boolean }) {
  const name = useId();
  return (
    <fieldset className={`lp2-theme${compact ? ' compact' : ''}`}>
      <legend className={compact ? 'lp2-sr' : 'lp2-theme-legend'}>Tema</legend>
      {THEMES.map(({ id, label, Icon }) => (
        <label key={id} className="lp2-theme-opt" title={compact ? `Tema: ${label}` : undefined}>
          <input type="radio" name={name} value={id} checked={mode === id} onChange={() => onChange(id)} />
          <span className="lp2-theme-face">
            <Icon size={16} aria-hidden />
            <span className={compact ? 'lp2-sr' : undefined}>{label}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

export function LandingNav({ mode, onTheme }: { mode: LpThemeMode; onTheme(m: LpThemeMode): void }) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const logged = hasSession();

  // menu do celular: Esc fecha e devolve o foco ao botão; clique fora fecha
  useEffect(() => {
    if (!open) return;
    panelRef.current?.querySelector<HTMLElement>('a, input')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        btnRef.current?.focus();
      }
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!panelRef.current?.contains(t) && !btnRef.current?.contains(t)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open]);

  // se a tela crescer com o menu aberto (girar o tablet), fecha
  useEffect(() => {
    if (typeof matchMedia === 'undefined') return;
    const mq = matchMedia('(min-width: 960px)');
    const on = () => mq.matches && setOpen(false);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);

  function onLink(e: MouseEvent<HTMLAnchorElement>, href: string) {
    if (!href.startsWith('#')) return;
    const id = href.slice(1);
    setOpen(false);
    if (!document.getElementById(id)) return; // sem a seção: deixa o navegador seguir a âncora
    e.preventDefault();
    // fecha o menu primeiro (ele empurra a página) e só depois rola, para parar no lugar certo
    requestAnimationFrame(() => requestAnimationFrame(() => goToSection(id)));
  }

  const links = (where: 'bar' | 'menu') => (
    <ul className={`lp2-links lp2-links--${where}`}>
      {LINKS.map((l) => (
        <li key={l.href}>
          <a href={l.href} onClick={(e) => onLink(e, l.href)}>
            {l.label}
          </a>
        </li>
      ))}
    </ul>
  );

  return (
    <header className="lp2-nav">
      <div className="lp2-container lp2-nav-row">
        <a href="/" className="lp2-logo" aria-label="Resenha, página inicial">
          <img src="/icon.svg" alt="" width={32} height={32} />
          <span>Resenha</span>
        </a>
        <nav className="lp2-nav-main" aria-label="Principal">
          {links('bar')}
        </nav>
        <div className="lp2-nav-actions">
          <div className="lp2-only-wide">
            <ThemeControl mode={mode} onChange={onTheme} compact />
          </div>
          <a className={`lp2-btn ${logged ? 'primary' : 'secondary'} small`} href="/app">
            {logged ? 'Abrir o Resenha' : 'Entrar'}
          </a>
          <button
            ref={btnRef}
            type="button"
            className="lp2-icon-btn lp2-menu-btn"
            aria-expanded={open}
            aria-controls="lp2-menu"
            aria-label={open ? 'Fechar menu' : 'Abrir menu'}
            onClick={() => setOpen((o) => !o)}
          >
            {open ? <X size={20} aria-hidden /> : <Menu size={20} aria-hidden />}
          </button>
        </div>
      </div>
      <div id="lp2-menu" ref={panelRef} className="lp2-menu" hidden={!open}>
        <nav aria-label="Menu">{links('menu')}</nav>
        <ThemeControl mode={mode} onChange={onTheme} />
      </div>
    </header>
  );
}
