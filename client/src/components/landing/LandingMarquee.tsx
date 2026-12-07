import { useState } from 'react';
import { Pause, Play } from 'lucide-react';

const HIGHLIGHTS = [
  '500 MB de espaço',
  'Emojis livres',
  '100% grátis',
  'Voz HD',
  'Tela em 1080p',
];

export function LandingMarquee() {
  const [paused, setPaused] = useState(false);

  return (
    <div className="lp2-marquee">
      <div className="lp2-marquee-viewport">
        <div className="lp2-marquee-track" data-paused={paused}>
          {[false, true].map(duplicate => (
            <ul key={String(duplicate)} className="lp2-marquee-list" aria-label="Destaques do Resenha" aria-hidden={duplicate || undefined}>
              {HIGHLIGHTS.map(highlight => (
                <li key={highlight}>
                  {highlight}
                  <span className="lp2-marquee-star" aria-hidden="true">★</span>
                </li>
              ))}
            </ul>
          ))}
        </div>
      </div>
      <button type="button" className="lp2-icon-btn lp2-marquee-toggle" aria-label={paused ? 'Retomar faixa' : 'Pausar faixa'} onClick={() => setPaused(!paused)}>
        {paused ? <Play size={16} aria-hidden="true" /> : <Pause size={16} aria-hidden="true" />}
      </button>
    </div>
  );
}
