import { useEffect, useRef, useState } from 'react';
import { Pause, Play, Volume2, VolumeX } from 'lucide-react';
import { HERO_LOOP, type ImageSlot } from './assets';
import { saveDataOn, useReducedMotion } from './theme';

/**
 * Quadro de mídia com proporção reservada (não pula a tela enquanto carrega). Usa o arquivo atual
 * (fallback) até o slot ser marcado como pronto. Se a imagem falhar, o quadro fica vazio e do mesmo
 * tamanho, sem o ícone de imagem quebrada.
 */
export function MediaSlot({ slot, priority = false, className = '' }: { slot: ImageSlot; priority?: boolean; className?: string }) {
  const [failed, setFailed] = useState(false);
  const src = slot.ready ? slot.v2.webp : slot.fallback.src;
  const w = slot.ready ? slot.width : slot.fallback.width;
  const h = slot.ready ? slot.height : slot.fallback.height;
  return (
    <figure
      className={`lp2-media lp2-media--${slot.frame} ${className}`}
      data-slot={slot.id}
      data-asset={slot.ready ? 'v2' : 'fallback'}
      style={{ aspectRatio: `${slot.width} / ${slot.height}` }}
    >
      {!failed && <img src={src} alt={slot.alt} width={w} height={h} loading={priority ? 'eager' : 'lazy'} decoding="async" onError={() => setFailed(true)} />}
    </figure>
  );
}

/**
 * Vídeo do topo. Regras: mudo, em loop, playsInline, com botão de pausa; só baixa quando aparece na
 * tela; não toca sozinho com "reduzir movimento" nem com "economia de dados" (fica o poster e um botão
 * para reproduzir). O arquivo atual tem áudio, então o botão de som continua; o loop novo será mudo.
 */
export function HeroVideo() {
  const ref = useRef<HTMLVideoElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const reduce = useReducedMotion();
  const [saveData] = useState(saveDataOn);
  const auto = !reduce && !saveData;
  const [load, setLoad] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const [failed, setFailed] = useState(false);
  const slot = HERO_LOOP;
  const poster = slot.ready ? slot.v2.poster : slot.fallback.poster;
  const hasAudio = !slot.ready && slot.fallback.hasAudio;

  // baixa só quando estiver perto da tela (e só se puder tocar sozinho)
  useEffect(() => {
    if (!auto || load) return;
    const el = boxRef.current;
    if (!el) return;
    if (!('IntersectionObserver' in window)) return setLoad(true);
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && setLoad(true), { rootMargin: '200px' });
    io.observe(el);
    return () => io.disconnect();
  }, [auto, load]);

  // sem tocar sozinho: o play vem do clique, depois que o arquivo entra na página
  const wantPlay = useRef(false);
  useEffect(() => {
    if (load && wantPlay.current) {
      wantPlay.current = false;
      void ref.current?.play().catch(() => {});
    }
  }, [load]);

  // "reduzir movimento" ligado no meio da visita: pausa
  useEffect(() => {
    if (reduce) ref.current?.pause();
  }, [reduce]);

  function toggle() {
    const v = ref.current;
    if (!v) return;
    if (!load) {
      wantPlay.current = true; // o arquivo entra no próximo render e o efeito acima dá o play
      setLoad(true);
      return;
    }
    if (v.paused) void v.play().catch(() => {});
    else v.pause();
  }

  function toggleSound() {
    const v = ref.current;
    if (!v) return;
    v.muted = !v.muted;
    if (!v.muted) {
      v.currentTime = 0;
      void v.play().catch(() => {});
    }
    setMuted(v.muted);
  }

  return (
    <div
      ref={boxRef}
      className="lp2-video"
      data-slot={slot.id}
      data-asset={slot.ready ? 'v2' : 'fallback'}
      style={{ aspectRatio: `${slot.width} / ${slot.height}` }}
    >
      {failed ? (
        <img src={poster} alt="" width={1280} height={720} />
      ) : (
        <video
          ref={ref}
          poster={poster}
          muted
          loop
          playsInline
          autoPlay={auto}
          preload="none"
          aria-label={slot.label}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
        >
          {load && slot.ready && <source src={slot.v2.webm} type="video/webm" />}
          {load && <source src={slot.ready ? slot.v2.mp4 : slot.fallback.mp4} type="video/mp4" onError={() => setFailed(true)} />}
        </video>
      )}
      {!failed && (
        <div className="lp2-video-controls">
          <button type="button" className="lp2-icon-btn" onClick={toggle} aria-label={playing ? 'Pausar vídeo' : 'Reproduzir vídeo'}>
            {playing ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />}
          </button>
          {hasAudio && (
            <button type="button" className="lp2-icon-btn wide" onClick={toggleSound} aria-pressed={!muted}>
              {muted ? <VolumeX size={16} aria-hidden /> : <Volume2 size={16} aria-hidden />} {muted ? 'Ativar som' : 'Som ligado'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
