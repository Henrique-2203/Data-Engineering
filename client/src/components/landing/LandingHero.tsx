import { Check } from 'lucide-react';
import { useAndroidRelease } from '../AndroidDownload';
import { PREVIEW_CAPTURES, SLOTS } from './assets';
import { MediaSlot } from './Media';
import { HeroDemo } from './HeroDemo';
import { useScrollTilt } from './motion';
import { PlatformCta } from './PlatformCta';

export function PhoneDemo({ call = false, className = '' }: { call?: boolean; className?: string }) {
  if (PREVIEW_CAPTURES) {
    const capture = call ? PREVIEW_CAPTURES.callMobile : PREVIEW_CAPTURES.mobile;
    return <img className={`lp2-capture ${className}`} {...capture} loading="lazy" decoding="async" />;
  }
  if (!call && SLOTS.heroPhone.ready) return <MediaSlot slot={SLOTS.heroPhone} className={className} />;

  return (
    <div className={`lp2-phone-demo ${className}`} aria-hidden="true">
      <div className="lp2-phone-channel"><img src="/icon.svg" alt="" width={18} height={18} /> {call ? 'Chamada de voz' : '# geral'}</div>
      {call ? (
        <div className="lp2-phone-people">
          <span><b>C</b>Capivara</span>
          <span><b>T</b>Tatu</span>
          <span><b>J</b>Jabuti</span>
        </div>
      ) : (
        <>
          <div className="lp2-phone-message"><b>Capivara</b><span>bora uma partida hoje?</span></div>
          <div className="lp2-phone-message"><b>Tatu</b><span>bora! já tô na call 🎮</span></div>
        </>
      )}
      <span className="lp2-phone-call"><i /> Na call</span>
    </div>
  );
}

/**
 * Topo da página. Os botões vêm do PlatformCta (mesma lógica do fechamento e da área de downloads).
 */
export function LandingHero({ open }: { open: boolean }) {
  const android = useAndroidRelease();
  const showcase = useScrollTilt();
  const platforms = ['Navegador', 'Windows', ...(android === null ? [] : ['Android']), 'iPhone (app web)'];
  return (
    <section className="lp2-hero" aria-labelledby="lp2-hero-title">
      <div className="lp2-container lp2-hero-grid">
        <div className="lp2-hero-copy">
          <p className="lp2-eyebrow">Chat, voz, vídeo e tela compartilhada</p>
          <h1 id="lp2-hero-title" className="lp2-h1">
            <span className="lp2-headline-line">Sua galera</span>{' '}
            <span className="lp2-headline-line">mer<span className="lp2-headline-accent">ece mais</span></span>{' '}
            <span className="lp2-headline-line"><span className="lp2-headline-accent lp2-headline-final">resenha.</span></span>
          </h1>
          <p className="lp2-lead">Converse, jogue, compartilhe sua tela e fique perto de quem importa. No computador, no celular ou direto no navegador.</p>
          <PlatformCta open={open} where="hero" />
          <ul className="lp2-facts" aria-label="Destaques">
            <li>
              <Check size={16} aria-hidden /> Grátis e sem anúncios
            </li>
            <li>
              <Check size={16} aria-hidden /> {platforms.slice(0, -1).join(', ')} e {platforms[platforms.length - 1]}
            </li>
          </ul>
        </div>
        <div ref={showcase} className="lp2-hero-visual">
          <div className="lp2-hero-devices">
            <div className="lp2-window">
              {PREVIEW_CAPTURES ? (
                <img className="lp2-capture" {...PREVIEW_CAPTURES.home} decoding="async" />
              ) : (
                <>
                  <div className="lp2-window-bar" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </div>
                  <HeroDemo />
                </>
              )}
            </div>
            <PhoneDemo className="lp2-hero-phone" />
          </div>
        </div>
      </div>
    </section>
  );
}
