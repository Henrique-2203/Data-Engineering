import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Bot, Captions, CaptionsOff, HeadphoneOff, Headphones, ListPlus, Maximize2, Minimize2, Pause, Play, Settings, SkipForward, Square, Trash2, Tv, Volume2, VolumeX, X } from 'lucide-react';
import type { TogetherState } from '../../../shared/types';
import { parseEmbedUrl } from '../../../shared/embedUrl';
import { findMember, toast, useApp } from '../store/app';
import { useVoice } from '../store/voice';
import { together } from '../voice/together';
import { loadEmbed } from './chat/LinkEmbed';

const YT_ORIGIN = 'https://www.youtube-nocookie.com';

/**
 * Controla o player oficial do YouTube por mensagens (o mesmo protocolo que a biblioteca do YouTube
 * usa por dentro). Assim nenhum script do Google roda dentro do Resenha: o player fica isolado no
 * iframe dele.
 */
class YtController {
  time = 0;
  duration = 0;
  private observedDuration: { seconds: number; at: number } | null = null;
  private liveData: { videoId: string; live: boolean } | null = null;
  private growingDuration = false;

  isLive(videoId: string) {
    return this.liveData?.videoId === videoId ? this.liveData.live : this.growingDuration;
  }

  resetVideo() {
    this.duration = 0;
    this.observedDuration = null;
    this.liveData = null;
    this.growingDuration = false;
  }
  /** -1 não começou, 0 acabou, 1 tocando, 2 pausado, 3 carregando, 5 pronto */
  state = -1;
  ready = false;
  private onMsg = (e: MessageEvent) => {
    if (e.origin !== YT_ORIGIN || e.source !== this.frame.contentWindow) return;
    let d: { event?: string; info?: unknown };
    try {
      d = typeof e.data === 'string' ? JSON.parse(e.data) : e.data;
    } catch {
      return;
    }
    if (!d || typeof d !== 'object') return;
    if (d.event === 'onReady' || d.event === 'initialDelivery') this.ready = true;
    if (d.event === 'onStateChange' && typeof d.info === 'number') this.state = d.info;
    if ((d.event === 'infoDelivery' || d.event === 'initialDelivery') && d.info && typeof d.info === 'object') {
      const i = d.info as {
        currentTime?: number;
        playerState?: number;
        duration?: number;
        videoData?: { video_id?: string; isLive?: boolean };
      };
      if (typeof i.currentTime === 'number') this.time = i.currentTime;
      if (typeof i.playerState === 'number') this.state = i.playerState;
      const video = i.videoData;
      if (video?.video_id && typeof video.isLive === 'boolean') this.liveData = { videoId: video.video_id, live: video.isLive };
      if (typeof i.duration === 'number' && Number.isFinite(i.duration) && i.duration > 0) {
        this.duration = i.duration;
        const now = Date.now();
        const first = this.observedDuration;
        if (!first) this.observedDuration = { seconds: i.duration, at: now };
        else if (now - first.at >= 8000) {
          const elapsed = (now - first.at) / 1000;
          // Em lives, a duração do player do YouTube avança com a transmissão.
          this.growingDuration = Math.abs(i.duration - first.seconds - elapsed) < 2.5;
          this.observedDuration = { seconds: i.duration, at: now };
        }
      }
      this.ready = true;
    }
    this.onChange?.();
  };
  onChange?: () => void;
  constructor(private frame: HTMLIFrameElement) {
    window.addEventListener('message', this.onMsg);
  }
  /** pede para o player mandar eventos (repete até ele responder) */
  listen() {
    this.frame.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 'resenha', channel: 'widget' }), YT_ORIGIN);
  }
  cmd(func: string, args: unknown[] = []) {
    this.frame.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args, id: 'resenha', channel: 'widget' }), YT_ORIGIN);
  }
  destroy() {
    window.removeEventListener('message', this.onMsg);
  }
}

const fmt = (s: number) => {
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
};

const pref = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const savePref = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* sem armazenamento */
  }
};

/**
 * Quadro do "Assistir juntos" na call (fica em destaque quando um vídeo começa).
 * Se a música veio do Resenha Bot (DJ), é só áudio e CADA UM escolhe se quer ouvir: quem pediu a música ouve
 * sozinho; os outros veem o cartão do bot com o botão "Ouvir" (nada toca no aparelho deles até clicarem).
 */
export function TogetherTile({ big }: { big?: boolean }) {
  const state = useVoice((s) => s.together);
  const listen = useVoice((s) => s.djListen);
  const meId = useApp((s) => s.me?.id);
  const decided = useRef(false);
  useEffect(() => {
    if (!state?.dj || decided.current) return;
    decided.current = true;
    if (state.by === meId || pref('resenha.djAuto') === '1') useVoice.setState({ djListen: true });
  }, [state?.dj, state?.by, meId]);
  if (!state) return null;
  if (state.dj && !listen) return <DjIdle state={state} />;
  return <TogetherPlayer big={big} />;
}

/** o bot está tocando, mas eu ainda não escolhi ouvir: nenhum player carrega e nenhum som sai */
function DjIdle({ state }: { state: TogetherState }) {
  const by = useApp(() => findMember(useVoice.getState().guildId, state.by)?.displayName ?? 'alguém');
  const [auto, setAuto] = useState(() => pref('resenha.djAuto') === '1');
  return (
    <div className="tile together dj idle" aria-label="Resenha Bot tocando música">
      <div className="dj-top">
        <span className="dj-badge">
          <Bot size={13} /> Resenha Bot · DJ
        </span>
        <button className="icon-btn overlay" aria-label="Fechar só para mim" title="Fechar só para mim (volta pelo botão da TV)" onClick={() => together.hide()}>
          <X size={15} />
        </button>
      </div>
      <div className="dj-center">
        <span className="dj-avatar">
          <Bot size={34} />
        </span>
      </div>
      <div className="dj-bar">
        <div className="dj-title">
          <strong className="ellipsis">🎵 {state.title ?? 'Música do YouTube'}</strong>
          <span className="muted small ellipsis">pedido por {by}</span>
        </div>
        <div className="dj-actions">
          <button className="btn primary small" onClick={() => useVoice.setState({ djListen: true })}>
            <Headphones size={15} /> Ouvir
          </button>
        </div>
        <label className="dj-auto small muted">
          <input
            type="checkbox"
            checked={auto}
            onChange={(e) => {
              setAuto(e.target.checked);
              savePref('resenha.djAuto', e.target.checked ? '1' : '0');
            }}
          />
          Ouvir sempre que o DJ tocar
        </label>
      </div>
    </div>
  );
}

function TogetherPlayer({ big }: { big?: boolean }) {
  const state = useVoice((s) => s.together)!;
  const focus = useVoice((s) => s.focus);
  const frame = useRef<HTMLIFrameElement>(null);
  const ctl = useRef<YtController | null>(null);
  const detectedLiveId = useRef<string | null>(null);
  const liveReload = useRef<{ src: string; videoId: string; position: number | null } | null>(null);
  const pendingLiveSeek = useRef<{ videoId: string; position: number | null; until: number } | null>(null);
  const [captions, setCaptions] = useState<boolean | null>(() => {
    const v = pref('resenha.togetherCaptions');
    return v === '1' ? true : v === '0' ? false : null;
  });
  // Só troca o iframe ao trocar de controlador. A fila continua usando a API do player.
  const [nativeSrc, setNativeSrc] = useState<string | null>(null);
  const native = nativeSrc !== null && !state.dj;
  const makeSrc = (useNative: boolean, position: number | null = state.live ? null : together.expected(state)) => {
    const cc = captions === null ? '' : `&cc_load_policy=${captions ? 1 : 0}`;
    const start = position === null ? '' : `&start=${Math.max(0, Math.floor(position))}`;
    return `${YT_ORIGIN}/embed/${state.videoId}?enablejsapi=1&controls=${useNative ? 1 : 0}&rel=0&playsinline=1&autoplay=${state.playing ? 1 : 0}&disablekb=${useNative ? 0 : 1}&fs=0&iv_load_policy=3&hl=pt-BR&cc_lang_pref=pt${cc}${start}&origin=${encodeURIComponent(location.origin)}`;
  };
  const [resenhaSrc, setResenhaSrc] = useState(() => makeSrc(false));
  const src = native ? nativeSrc : resenhaSrc;
  const loaded = useRef(state.videoId);
  const [, redraw] = useState(0);
  const [volume, setVolume] = useState(() => Number(pref('resenha.togetherVolume') ?? 80));
  // DJ do bot: lembra se a pessoa silenciou a música (vale para as próximas) e silencia sozinho quando ela ensurdece na call
  const dj = !!state.dj;
  const deafened = useVoice((s) => s.deafened);
  const [mutedPref, setMutedPref] = useState(() => dj && pref('resenha.djMuted') === '1');
  const muted = mutedPref || (dj && deafened);
  const setMuted = (fn: (m: boolean) => boolean) => {
    setMutedPref((m) => {
      const next = fn(m);
      if (dj) savePref('resenha.djMuted', next ? '1' : '0');
      return next;
    });
  };
  const [menu, setMenu] = useState<'queue' | 'options' | null>(null);
  const stateRef = useRef<TogetherState>(state);
  stateRef.current = state;
  const by = useApp(() => {
    const g = useVoice.getState().guildId;
    return findMember(g, state.by)?.displayName ?? 'alguém';
  });

  const loadAt = useRef(Date.now());
  const nativeSample = useRef<{ playing: number; time: number; at: number } | null>(null);
  const nativePlayback = useRef(-1);
  const correction = useRef<{ position: number; until: number } | null>(null);
  const transportUpdate = useRef(state.at);
  const intent = useRef<{ playing: boolean; position: number; at: number } | null>(null);
  /** o que o meu player deve fazer agora: a minha ação ainda não confirmada, ou o estado de todos */
  const target = (s: TogetherState) => {
    const i = intent.current;
    if (i && Date.now() - i.at < 4000) return { playing: i.playing, want: i.playing ? i.position + (Date.now() - i.at) / 1000 : i.position };
    intent.current = null;
    return { playing: s.playing, want: together.expected(s) };
  };
  /** pausar, tocar ou pular para todos pelos controles do Resenha */
  const act = (kind: 'pause' | 'resume' | 'seek', position: number, fromNative = false) => {
    const cur = target(stateRef.current);
    intent.current = { playing: kind === 'pause' ? false : kind === 'resume' ? true : cur.playing, position, at: Date.now() };
    if (kind === 'pause') {
      if (!fromNative) ctl.current?.cmd('pauseVideo');
      together.pause(position);
    } else if (kind === 'resume') {
      if (!fromNative) ctl.current?.cmd('playVideo');
      together.resume(position);
    } else {
      if (!fromNative) ctl.current?.cmd('seekTo', [position, true]);
      together.seek(position);
    }
    redraw((n) => n + 1);
  };
  useEffect(() => {
    transportUpdate.current = state.at;
    // o servidor confirmou a minha ação: volta a seguir o estado de todos
    const i = intent.current;
    if (i && i.playing === state.playing) {
      const mineNow = i.playing ? i.position + (Date.now() - i.at) / 1000 : i.position;
      if (Math.abs(together.expected(state) - mineNow) < 3) intent.current = null;
    }
  }, [state.at, state.playing, state.videoId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!frame.current) return;
    const c = new YtController(frame.current);
    ctl.current = c;
    loadAt.current = Date.now();
    nativeSample.current = null;
    correction.current = null;
    nativePlayback.current = -1;
    c.onChange = () => {
      const shared = stateRef.current;
      if (loaded.current === shared.videoId && c.isLive(shared.videoId)) detectedLiveId.current = shared.videoId;
      const pendingSeek = pendingLiveSeek.current;
      if (pendingSeek?.videoId === shared.videoId && (Date.now() >= pendingSeek.until ||
          (c.duration > 0 && Math.abs(c.time - Math.min(pendingSeek.position ?? c.duration, c.duration)) < 3))) {
        pendingLiveSeek.current = null;
      }
      const reload = liveReload.current;
      if (reload?.src === src && reload.videoId === shared.videoId && c.duration > 0 && (c.state === 1 || c.state === 2)) {
        liveReload.current = null;
        const position = Math.min(reload.position ?? c.duration, c.duration);
        if (Math.abs(c.time - position) > 3) {
          pendingLiveSeek.current = { videoId: shared.videoId, position: reload.position, until: Date.now() + 3000 };
          c.cmd('seekTo', [position, true]);
        }
      }
      redraw((n) => n + 1);
      if (!native || !c.ready) return;

      const now = Date.now();
      const before = nativeSample.current;
      const lastPlayback = nativePlayback.current;
      if (c.state === 1 || c.state === 2) nativePlayback.current = c.state;
      nativeSample.current = { playing: c.state, time: c.time, at: now };
      if (!before || loaded.current !== shared.videoId || now - loadAt.current < 2500 ||
          document.visibilityState !== 'visible' || !Number.isFinite(c.time)) return;

      const view = target(shared);
      // O estado do servidor já inclui comandos remotos. Só repassa uma transição que divergiu desse estado.
      if (c.state === 2 && lastPlayback === 1 && view.playing) return act('pause', c.time, true);
      if (c.state === 1 && lastPlayback === 2 && !view.playing) return act('resume', c.time, true);
      if (shared.live || detectedLiveId.current === shared.videoId || (c.state !== 1 && c.state !== 2)) return;
      const predicted = before.time + (before.playing === 1 ? (now - before.at) / 1000 : 0);
      if (Math.abs(c.time - predicted) <= 2 || Math.abs(c.time - view.want) <= 2) return;
      const pending = correction.current;
      if (pending && now <= pending.until && Math.abs(c.time - pending.position) <= 2) return;
      if (transportUpdate.current === shared.at) act('seek', c.time, true);
    };
    const hello = setInterval(() => !c.ready && c.listen(), 500);
    return () => {
      clearInterval(hello);
      c.destroy();
      ctl.current = null;
    };
  }, [src]); // eslint-disable-line react-hooks/exhaustive-deps

  // a cada segundo: confere vídeo, play/pause e posição (seguindo os outros ou a minha última ação)
  useEffect(() => {
    const t = setInterval(() => {
      const c = ctl.current;
      const s = stateRef.current;
      if (!c?.ready || !s) return;
      const now = Date.now();
      if (loaded.current !== s.videoId) {
        loaded.current = s.videoId;
        liveReload.current = null;
        pendingLiveSeek.current = null;
        detectedLiveId.current = null;
        c.resetVideo();
        nativeSample.current = null;
        nativePlayback.current = -1;
        intent.current = null;
        loadAt.current = now;
        const start = s.live ? {} : { startSeconds: Math.floor(together.expected(s)) };
        c.cmd(s.playing ? 'loadVideoById' : 'cueVideoById', [{ videoId: s.videoId, ...start }]);
        return;
      }
      if (now - loadAt.current < 1500) return;
      const tg = target(s);
      if (c.state === 0 && tg.playing && s.playing) {
        together.ended(s.videoId, c.time, c.duration);
        return;
      }
      if (tg.playing && c.state !== 1 && c.state !== 3) {
        c.cmd('playVideo');
      }
      if (!tg.playing && c.state === 1) {
        c.cmd('pauseVideo');
      }
      // fora de sincronia por mais de 2 s: corrige
      if (!s.live && detectedLiveId.current !== s.videoId && c.state !== 3 && Math.abs(c.time - tg.want) > 2) {
        correction.current = { position: tg.want, until: now + 2000 };
        c.cmd('seekTo', [tg.want, true]);
      }
    }, 1000);
    return () => clearInterval(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // barra de tempo do Resenha: mostra onde a pessoa está arrastando e só manda o pulo quando ela solta
  const [drag, setDrag] = useState<number | null>(null);
  const dragTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    setDrag(null);
    return () => { if (dragTimer.current) clearTimeout(dragTimer.current); };
  }, [state.videoId]);
  const dragTo = (v: number) => {
    setDrag(v);
    if (dragTimer.current) clearTimeout(dragTimer.current);
    dragTimer.current = setTimeout(() => {
      act('seek', v);
      setDrag(null);
    }, 350);
  };

  // volume e legendas só aqui (não mudam para os outros)
  const ready = !!ctl.current?.ready;
  useEffect(() => {
    const c = ctl.current;
    if (!c?.ready) return;
    c.cmd('setVolume', [volume]);
    c.cmd(muted ? 'mute' : 'unMute');
    savePref('resenha.togetherVolume', String(volume));
  }, [volume, muted, ready, src]);
  useEffect(() => {
    const c = ctl.current;
    if (!c?.ready || captions === null) return;
    if (captions) {
      c.cmd('loadModule', ['captions']);
      c.cmd('setOption', ['captions', 'reload', true]);
    } else c.cmd('unloadModule', ['captions']);
  }, [captions, ready, state.videoId, src]);

  const c = ctl.current;
  // o que mostrar: a minha ação ainda não confirmada, ou o estado de todos
  const view = target(state);
  const now = view.want;
  const duration = c?.duration ?? 0;
  const live = c?.state !== 0 && (!!state.live || detectedLiveId.current === state.videoId);
  const toggleCaptions = () => {
    const next = !(captions ?? false);
    savePref('resenha.togetherCaptions', next ? '1' : '0');
    setCaptions(next);
  };
  const changeController = () => {
    // A posição compartilhada é relativa à call. Na live, só o player conhece a posição real.
    // Perto da borda ao vivo, deixar o YouTube escolher a posição evita reabrir no início.
    const localTime = loaded.current === state.videoId ? c?.time : undefined;
    const seek = pendingLiveSeek.current;
    const reload = liveReload.current;
    let livePosition = localTime && duration - localTime > 10 ? localTime : null;
    if (seek?.videoId === state.videoId && Date.now() < seek.until) livePosition = seek.position;
    else if (reload?.videoId === state.videoId) livePosition = reload.position;
    const nextSrc = makeSrc(!native, live ? livePosition : now);
    pendingLiveSeek.current = null;
    liveReload.current = live ? { src: nextSrc, videoId: state.videoId, position: livePosition } : null;
    loaded.current = state.videoId;
    setMenu(null);
    if (native) {
      setResenhaSrc(nextSrc);
      setNativeSrc(null);
    } else {
      setNativeSrc(nextSrc);
    }
  };
  const goLive = () => {
    if (!c?.ready || loaded.current !== state.videoId) return;
    liveReload.current = null;
    pendingLiveSeek.current = { videoId: state.videoId, position: null, until: Date.now() + 3000 };
    if (duration > 0) {
      c.cmd('seekTo', [duration, true]);
    } else {
      c.cmd(view.playing ? 'loadVideoById' : 'cueVideoById', [{ videoId: state.videoId }]);
    }
  };
  const stopBtn = (
    <button className="icon-btn overlay" aria-label="Parar para todos" title="Parar o vídeo para todo mundo da call" onClick={() => together.stop()}>
      <Square size={14} />
    </button>
  );
  const queueBtn = (
    <button className="icon-btn overlay" aria-label="Fila" title="Fila e adicionar vídeos" aria-expanded={menu === 'queue'} onClick={() => setMenu((value) => value === 'queue' ? null : 'queue')}>
      <ListPlus size={16} />
      {state.queue.length > 0 && <span className="together-count">{state.queue.length}</span>}
    </button>
  );
  const nextBtn = (
    <button
      className="icon-btn overlay"
      aria-label="Pular (votação)"
      title={state.skip ? `Votos para pular: ${state.skip.votes}/${state.skip.needed}. Clique para votar também.` : 'Pular: a maioria da call vota (quem colocou o vídeo pula na hora)'}
      onClick={() => together.voteSkip()}
    >
      <SkipForward size={16} />
      {state.skip && (
        <span className="together-count">
          {state.skip.votes}/{state.skip.needed}
        </span>
      )}
    </button>
  );

  // ---------- DJ do bot: só a música, como um participante da call ----------
  if (dj) {
    return (
      <div className="tile together dj" aria-label="Resenha Bot tocando música">
        {/* só o som: o player do YouTube fica escondido (opacity 0) dentro do cartão; nenhuma imagem do vídeo aparece */}
        <iframe
          key="dj"
          ref={frame}
          className="dj-player"
          aria-hidden="true"
          tabIndex={-1}
          title={state.title ?? 'Música'}
          src={src}
          allow="autoplay; encrypted-media"
          referrerPolicy="strict-origin-when-cross-origin"
        />
        <div className="dj-top">
          <span className="dj-badge">
            <Bot size={13} /> Resenha Bot · DJ
          </span>
          <button
            className="icon-btn overlay"
            aria-label="Parar de ouvir"
            title="Parar de ouvir (a música continua para quem está ouvindo; você volta pelo botão Ouvir)"
            onClick={() => useVoice.setState({ djListen: false })}
          >
            <HeadphoneOff size={15} />
          </button>
        </div>
        <div className="dj-center">
          <span className="dj-avatar">
            <Bot size={34} />
          </span>
          <span className={`dj-eq${state.playing && !muted ? ' on' : ''}`} aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </span>
        </div>
        <div className="dj-bar">
          <div className="dj-title">
            <strong className="ellipsis">🎵 {state.title ?? 'Música do YouTube'}</strong>
            <span className="muted small ellipsis">pedido por {by}</span>
          </div>
          <div className="dj-actions">
            <button
              className={`icon-btn overlay${muted ? ' active' : ''}`}
              aria-label={muted ? 'Ativar a música (só para você)' : 'Silenciar a música (só para você)'}
              aria-pressed={muted}
              title={deafened && !mutedPref ? 'Você está com o áudio da call desativado' : muted ? 'Ativar a música (só para você)' : 'Silenciar a música (só para você)'}
              onClick={() => setMuted((m) => !m)}
            >
              {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
            </button>
            <input type="range" className="together-volume" min={0} max={100} value={volume} aria-label="Volume da música (só para você)" onChange={(e) => setVolume(Number(e.target.value))} />
            {nextBtn}
            {queueBtn}
          </div>
        </div>
        {menu === 'queue' && <TogetherQueue state={state} />}
      </div>
    );
  }

  return (
    <div className={`tile together together-unified${native ? ' together-native' : ''}${big ? ' big' : ''}`}>
      <iframe
        key={native ? 'youtube' : 'resenha'}
        ref={frame}
        title={state.title ?? 'YouTube'}
        src={src}
        tabIndex={native ? 0 : -1}
        allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
      />
      <div className="together-top">
        <span className="together-badge">
          <Tv size={13} /> Assistindo juntos
        </span>
        {live && <span className="together-live" role="status">AO VIVO</span>}
        <span className="ellipsis together-title">{state.title ?? 'Vídeo do YouTube'}</span>
        <span className="muted small ellipsis together-credit">por {by}</span>
        <span className="together-top-actions">
          <button
            className="icon-btn overlay"
            aria-label={focus === 'together' ? 'Tirar do destaque' : 'Destacar'}
            title={focus === 'together' ? 'Tirar do destaque' : 'Destacar'}
            onClick={() => useVoice.setState({ focus: focus === 'together' ? null : 'together' })}
          >
            {focus === 'together' ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
          <button
            className="icon-btn overlay"
            aria-label="Fechar só para mim"
            title="Fechar só para mim (o vídeo continua para os outros; dá para voltar pelo botão da TV)"
            onClick={() => together.hide()}
          >
            <X size={15} />
          </button>
        </span>
      </div>
      <div className="together-controls" role="group" aria-label={native ? 'Ações da sessão' : 'Controles do vídeo'}>
          {!native && (
            <button
              className="icon-btn overlay"
              aria-label={view.playing ? 'Pausar para todos' : 'Tocar para todos'}
              title={view.playing ? 'Pausar para todos' : 'Tocar para todos'}
              onClick={() => (view.playing ? act('pause', now) : act('resume', now))}
            >
              {view.playing ? <Pause size={16} /> : <Play size={16} />}
            </button>
          )}
          {queueBtn}
          <div className="together-options-anchor">
            <button className="icon-btn overlay" aria-label="Opções do vídeo" title="Opções do vídeo" aria-expanded={menu === 'options'} onClick={() => setMenu((value) => value === 'options' ? null : 'options')}>
              <Settings size={17} />
            </button>
            {menu === 'options' && (
              <div className="together-options-content" role="group" aria-label="Opções do vídeo">
                {!native && (
                  <>
                    <button className="call-tool-action" aria-pressed={!!captions} onClick={toggleCaptions}>
                      {captions ? <Captions size={16} /> : <CaptionsOff size={16} />} {captions ? 'Desligar legendas' : 'Ligar legendas'}
                    </button>
                    <button className="call-tool-action" onClick={() => setMuted((m) => !m)}>
                      {muted ? <VolumeX size={16} /> : <Volume2 size={16} />} {muted ? 'Ativar som' : 'Silenciar vídeo'}
                    </button>
                    <label className="together-volume-option">
                      Volume do vídeo
                      <input type="range" min={0} max={100} value={volume} onChange={(e) => setVolume(Number(e.target.value))} />
                    </label>
                    <button type="button" className="call-tool-action" onClick={changeController}>
                      <Settings size={16} /> Qualidade do vídeo
                    </button>
                  </>
                )}
                <div className="together-secondary">
                  {nextBtn}
                  <span>Pular vídeo</span>
                </div>
                <div className="together-secondary">
                  {stopBtn}
                  <span>Parar para todos</span>
                </div>
              </div>
            )}
          </div>
          {live && <button type="button" className="btn small" onClick={goLive} disabled={!ready}>Ir para o ao vivo</button>}
          {native ? (
            <button type="button" className="btn small" onClick={changeController}>Voltar aos controles do Resenha</button>
          ) : !live && (
            <>
              <span className="small together-time">
                {fmt(now)}
                {duration ? ` / ${fmt(duration)}` : ''}
              </span>
              <input
                type="range"
                className="together-seek"
                min={0}
                max={Math.max(1, Math.floor(duration || now + 1))}
                value={Math.floor(drag ?? now)}
                aria-label="Posição do vídeo (para todos)"
                onChange={(e) => dragTo(Number(e.target.value))}
              />
            </>
          )}
      </div>
      {menu === 'queue' && <TogetherQueue state={state} />}
    </div>
  );
}


/** Fechou o vídeo só para si: um aviso na call para voltar a assistir. */
export function TogetherHiddenChip() {
  const t = useVoice((s) => (s.togetherHidden ? s.together : null));
  if (!t) return null;
  return (
    <div className="together-hidden-chip" role="status">
      <Tv size={14} />
      <span className="ellipsis">
        Assistindo juntos: <strong>{t.title ?? 'vídeo do YouTube'}</strong>
      </span>
      <button className="btn small" onClick={() => together.show()}>
        Voltar a assistir
      </button>
    </div>
  );
}

function TogetherQueue({ state }: { state: TogetherState }) {
  const guildId = useVoice((s) => s.guildId);
  return (
    <div className="together-queue">
      <AddVideo compact />
      {state.queue.length === 0 ? (
        <p className="muted small">A fila está vazia. Cole um link acima para tocar depois deste.</p>
      ) : (
        <ol>
          {state.queue.map((q, i) => (
            <li key={`${q.videoId}-${i}`}>
              <span className="ellipsis">{q.title ?? q.videoId}</span>
              <span className="muted small">{findMember(guildId, q.by)?.displayName ?? ''}</span>
              <button className="icon-btn small" aria-label={`Tirar da fila: ${q.title ?? q.videoId}`} onClick={() => together.remove(i)}>
                <Trash2 size={13} />
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** Campo "cole um link do YouTube": toca agora (ou entra na fila se já tiver vídeo). */
export function AddVideo({ compact, onDone }: { compact?: boolean; onDone?(): void }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const current = useVoice((s) => s.together);
  async function submit(e: FormEvent, now = false) {
    e.preventDefault();
    const p = parseEmbedUrl(url.trim());
    if (!p || p.provider !== 'youtube') return toast('Cole um link de vídeo do YouTube.');
    setBusy(true);
    const embed = await loadEmbed(url.trim());
    setBusy(false);
    if (now || !current) together.play(p.id, embed?.title ?? null, p.start ?? 0);
    else together.enqueue(p.id, embed?.title ?? null);
    setUrl('');
    onDone?.();
  }
  return (
    <form className={`together-add${compact ? ' compact' : ''}`} onSubmit={(e) => void submit(e)}>
      <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Cole um link do YouTube" aria-label="Link do YouTube" autoFocus={!compact} />
      {current ? (
        <>
          <button className="btn small" disabled={busy || !url.trim()}>
            Adicionar à fila
          </button>
          <button type="button" className="btn small ghost" disabled={busy || !url.trim()} onClick={(e) => void submit(e, true)}>
            Tocar agora
          </button>
        </>
      ) : (
        <button className="btn small primary" disabled={busy || !url.trim()}>
          Assistir juntos
        </button>
      )}
    </form>
  );
}

/** Opções do Assistir juntos no painel dos recursos da call. */
export function TogetherMenu({ onClose }: { onClose(): void }) {
  const hidden = useVoice((s) => !!s.together && s.togetherHidden);
  return (
    <>
      <p className="muted small">Cole um link do YouTube para reproduzir o vídeo em sincronia na call.</p>
      {hidden && (
        <button className="btn small primary" onClick={() => { together.show(); onClose(); }}>
          Voltar a assistir
        </button>
      )}
      <AddVideo onDone={onClose} />
    </>
  );
}
