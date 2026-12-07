import { useRef, type ReactNode } from 'react';
import { AudioLines, Gamepad2, Maximize2, MonitorUp, Palette, Smartphone, Users, X } from 'lucide-react';
import { useAndroidRelease } from '../AndroidDownload';
import { PREVIEW_CAPTURES, SLOTS } from './assets';
import { PhoneDemo } from './LandingHero';
import { MediaSlot } from './Media';
import { useInViewOnce } from './motion';

const FEATURES = [
  { id: 'voz', icon: AudioLines, title: 'Voz e vídeo', text: 'Converse com a galera, ajuste o volume de cada pessoa e reduza o ruído de fundo.', slot: SLOTS.voiceVideo, sticker: 'fone' },
  { id: 'tela', icon: MonitorUp, title: 'Transmissão em Full HD', text: 'Compartilhe jogos e outras janelas com áudio em até 1080p. A transmissão se ajusta à sua conexão.', sticker: 'oculos' },
  { id: 'comunidades', icon: Users, title: 'Comunidades', text: 'Organize canais de texto e voz, categorias, cargos e convites do jeito da sua galera.', sticker: 'bandeira' },
  { id: 'sons', icon: Gamepad2, title: 'Soundboard', text: 'Toque sons na call e reaja com emojis animados. Cada pessoa ajusta seu volume.', slot: SLOTS.soundboard, sticker: 'fone' },
  { id: 'perfil', icon: Palette, title: 'Perfil personalizado', text: 'Use foto em GIF, banner, apelidos, emojis e figurinhas para deixar o Resenha com a sua cara.', slot: SLOTS.personalization, sticker: 'coracao' },
] as const;

type StickerName = 'fone' | 'oculos' | 'coracao' | 'joinha' | 'bandeira' | 'curioso';
type FeatureProps = { id: string; title: string; text: string; icon: typeof AudioLines; media?: ReactNode; sticker?: StickerName };

function MascotSticker({ name }: { name: StickerName }) {
  return <img className="lp2-mascot-sticker" src={`/landing/mascote/${name}.webp`} alt="" width={256} height={256} loading="lazy" decoding="async" />;
}

function FeatureCard({ id, title, text, icon: Icon, media, sticker }: FeatureProps) {
  const { ref, className } = useInViewOnce<HTMLElement>();
  return (
    <article ref={ref} className={`lp2-tile ${className}`} aria-labelledby={`lp2-t-${id}`}>
      <div className="lp2-tile-visual">
        <span className="lp2-feature-icon"><Icon size={23} aria-hidden="true" /></span>
        {sticker && <MascotSticker name={sticker} />}
      </div>
      <div>
        <h3 id={`lp2-t-${id}`}>{title}</h3>
        <p>{text}</p>
      </div>
      {media}
    </article>
  );
}

export function LandingBento() {
  const android = useAndroidRelease();
  const watchTogetherDialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <section id="recursos" className="lp2-section lp2-bento-section" aria-labelledby="lp2-bento-title">
        <div className="lp2-container">
          <header className="lp2-section-head">
            <h2 id="lp2-bento-title" className="lp2-h2">Tudo para a sua galera continuar junta.</h2>
            <p className="lp2-sub">Do papo no canal de texto à call com a tela compartilhada, sem trocar de app.</p>
          </header>
          <div className="lp2-bento">
            {FEATURES.map(feature => (
              <FeatureCard key={feature.id} {...feature} media={'slot' in feature && feature.slot.ready ? <MediaSlot slot={feature.slot} /> : undefined} />
            ))}
            <FeatureCard id="android" icon={Smartphone} sticker="curioso"
              title={android === null ? 'No celular também' : 'Aplicativo Android'}
              text={android === null ? 'Use o Resenha pelo navegador ou adicione o app web à tela inicial.' : 'Continue na call com a tela bloqueada e controle o microfone pela notificação.'} />
          </div>
        </div>
      </section>

      <section id="telas" className="lp2-section lp2-screens" aria-labelledby="lp2-screens-title">
        <div className="lp2-container">
          <header className="lp2-section-head">
            <h2 id="lp2-screens-title" className="lp2-h2">{PREVIEW_CAPTURES ? 'Chamadas com áudio de alta fidelidade.' : 'No PC ou no bolso.'}</h2>
            <p className="lp2-sub">{PREVIEW_CAPTURES ? 'Áudio Opus de até 510 kbps por canal, com supressão de ruído no microfone e controle de volume por participante. No desktop e no celular.' : 'A mesma call no computador e no celular: todo mundo na tela e os controles sempre à mão.'}</p>
          </header>
          {PREVIEW_CAPTURES ? (
            <div className="lp2-call-comparison">
              <figure>
                <div className="lp2-window">
                  <img className="lp2-capture" {...PREVIEW_CAPTURES.callDesktop} loading="lazy" decoding="async" />
                </div>
                <figcaption className="lp2-screen-caption"><strong>Desktop</strong> · Participantes lado a lado</figcaption>
              </figure>
              <figure className="lp2-call-phone">
                <PhoneDemo call />
                <figcaption className="lp2-screen-caption"><strong>Celular</strong> · Controles no rodapé</figcaption>
              </figure>
            </div>
          ) : (
            <div className="lp2-call-comparison">
              <figure>
                <div className="lp2-window">
                  <img className="lp2-capture" src="/landing/call-desktop.webp" width={1919} height={1033} alt="Chamada do Resenha no computador, com três participantes lado a lado e os controles de microfone, fone, câmera e tela na parte de baixo" loading="lazy" decoding="async" />
                </div>
                <figcaption className="lp2-screen-caption"><strong>Computador</strong> · Todo mundo lado a lado</figcaption>
              </figure>
              <figure className="lp2-call-phone">
                <img className="lp2-capture" src="/landing/call-mobile.webp" width={738} height={1600} alt="A mesma chamada no celular, com os participantes empilhados e os controles na parte de baixo da tela" loading="lazy" decoding="async" />
                <figcaption className="lp2-screen-caption"><strong>Celular</strong> · Controles na ponta do dedo</figcaption>
              </figure>
            </div>
          )}
        </div>
      </section>

      {PREVIEW_CAPTURES && (
        <section id="assistir-juntos" className="lp2-section lp2-watch-together" aria-labelledby="lp2-watch-title">
          <div className="lp2-container">
            <div className="lp2-watch-layout">
              <header>
                <MascotSticker name="joinha" />
                <h2 id="lp2-watch-title" className="lp2-h2">Assistir juntos</h2>
                <p className="lp2-sub">Sabe aquele clipe que todo mundo precisa ver? Cole o link do YouTube na chamada e a galera assiste em sincronia.</p>
                <p className="lp2-sub">Dá para pausar no momento certo, voltar naquela jogada e deixar o próximo vídeo na fila.</p>
              </header>
              <div className="lp2-watch-visual">
                <div className="lp2-watch-frame">
                  <img className="lp2-capture" {...PREVIEW_CAPTURES.watchTogether} loading="lazy" decoding="async" />
                </div>
                <button className="lp2-watch-expand" type="button" aria-haspopup="dialog" onClick={() => watchTogetherDialog.current?.showModal()}>
                  <Maximize2 size={16} aria-hidden="true" /> Ampliar captura
                </button>
              </div>
              <dialog ref={watchTogetherDialog} className="lp2-watch-dialog" aria-label="Captura completa do Assistir juntos">
                <form method="dialog">
                  <button className="lp2-icon-btn" type="submit" aria-label="Fechar captura"><X size={20} aria-hidden="true" /></button>
                </form>
                <img {...PREVIEW_CAPTURES.watchTogether} loading="lazy" decoding="async" />
              </dialog>
            </div>
          </div>
        </section>
      )}

      <section id="videos" className="lp2-section lp2-video-section" aria-labelledby="lp2-videos-title">
        <div className="lp2-container">
          <header className="lp2-section-head lp2-video-intro">
            <div>
              <h2 id="lp2-videos-title" className="lp2-h2">Transmissão de tela</h2>
              <p className="lp2-sub">Mostre seu jogo ou qualquer janela para a galera, com o áudio junto, em até 1080p. O canto da transmissão mostra FPS, resolução e taxa de envio em tempo real.</p>
            </div>
            <MascotSticker name="joinha" />
          </header>
          <div className="lp2-stream-grid">
            <figure className="lp2-stream-shot">
              <img src="/landing/tela-turbo.webp" width={1919} height={1023} loading="lazy" decoding="async" alt="Chamada do Resenha no desktop com uma gameplay transmitida em modo Turbo, 1920x1080 a 40 FPS, e os participantes numa faixa embaixo" />
              <figcaption><strong>Turbo em 1080p.</strong> A transmissão é codificada uma vez só para todo mundo, o que deixa tudo mais leve e estável. Quem assiste ajusta a qualidade.</figcaption>
            </figure>
            <figure className="lp2-stream-shot">
              <img src="/landing/tela-gameplay.webp" width={1919} height={1030} loading="lazy" decoding="async" alt="Outra chamada do Resenha com um jogo transmitido a 65 FPS e os participantes na coluna ao lado" />
              <figcaption><strong>Jogo na tela, com áudio.</strong> Os participantes ficam ao lado e os números de captura e envio aparecem no canto.</figcaption>
            </figure>
          </div>
        </div>
      </section>
    </>
  );
}
