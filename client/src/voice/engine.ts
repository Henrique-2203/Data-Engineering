import type { Socket } from 'socket.io-client';
import type { PublicUser, RtcSignal } from '../../../shared/types';
import { api } from '../lib/api';
import { countCallJoined } from '../lib/apoioCard';
import { SfuPublisher, SfuViewer, sfuAvailable, type SfuInfo } from './sfu';
import { playSound } from '../lib/sounds';
import { getSocket, onSocketReady } from '../lib/socket';
import { findChannel, findMember, selectChannel, toast, useApp } from '../store/app';
import { updateSettings, useVoice, type MediaKind, type RemoteMedia } from '../store/voice';
import { Peer, type SenderSlot } from './peer';
import { PhoneLink } from './phonecam';
import { preferCodec } from './sdp';
import { labOn } from '../lib/lab';
import { CODECS, type NoiseMode, effectiveBitrate, screenCodecFor, screenPresetFor } from './settings';
import { type AiNoiseMode, type Denoiser, aiNoiseSupported, createDenoiser, resumeDenoise } from './denoise';
import { desktop } from '../lib/desktop';
import { desktopSystemAudio, type SystemAudioTrack } from './systemAudio';
import { together } from './together';
import { callChat } from './callChat';
import { healthPeerClosed, healthPeerCreated, healthPeerState, healthResume, startHealthSampler, stopHealthSampler } from '../lib/health';
import { type ByeReason, TURBO_LABEL, TurboReceiver, TurboSender, type TurboEventDetail, type TurboSendStats, decodableCodecs, turboCanReceive, turboCanSend } from './turbo';
import type { TransportEvent, TransportInfo, TransportMode, TransportState } from './transport';
import { type Limit, classifyLimit, decidePerf, isNum, minMeasured } from './limits';
import { CaptureProbe } from './captureProbe';
import { type CaptureRequest, describeTrack, surfaceKind } from './captureInfo';
import { effectiveLab, useCaptureLab } from './captureLab';
import type { ScreenAudience, StreamQuality } from '../../../shared/types';
import { askConfirm } from '../lib/ask';

const CAMERA_BITRATE = 1_200_000;

/**
 * Limites usados quando a conexão passa pelo TURN (cota grátis pequena):
 * tela em ~720p/30 FPS/1 Mbps (≈450 MB/h) e câmera em 15 FPS/250 kbps (≈110 MB/h).
 */
export const TURN_LIMITS = {
  screen: { maxBitrate: 1_000_000, maxFramerate: 30, maxHeight: 720 },
  camera: { maxBitrate: 250_000, maxFramerate: 15 },
};
const SPEAKING_THRESHOLD = 0.015;

type Meter = { stream: MediaStream; source: MediaStreamAudioSourceNode; analyser: AnalyserNode; data: Float32Array<ArrayBuffer>; lastLoud: number };

export interface SendStats {
  /** null = não medido (zero é zero medido) */
  captureFps: number | null;
  fps: number | null;
  width: number | null;
  height: number | null;
  codec: string;
  /** true = placa de vídeo, false = processador, null = navegador não informa */
  hardware: boolean | null;
  limitedBy: 'none' | 'cpu' | 'bandwidth' | 'other';
  bytes: number;
  ts: number;
  /** transmissão turbo (codificada uma vez): Mbps já calculado e o pior FPS mostrado por quem assiste */
  turbo?: boolean;
  mbps?: number;
  /** o que o pior espectador mostra; null = ninguém informou ainda */
  viewerFps?: number | null;
  /** latência entre entrada e saída do codificador (não é só tempo de processamento); null = sem medida */
  encodeMs?: number | null;
  /** onde o FPS escolhido ficou para trás, com a evidência (só afirma o que tem medida) */
  limit: Limit;
  /** amostra completa do turbo (quando a transmissão é turbo) */
  raw?: TurboSendStats;
  /** WebRTC: implementação do encoder informada pelo navegador (texto curto) e powerEfficientEncoder; null = não informado */
  encoderImpl?: string | null;
  powerEfficient?: boolean | null;
}

const setV = useVoice.setState;
const getV = useVoice.getState;

/**
 * Motor de voz/vídeo em malha (P2P): cada participante conecta diretamente com os outros.
 * Grátis (sem servidor de mídia) e com a menor latência possível para grupos pequenos.
 */
export interface CallSecurity {
  state: RTCPeerConnectionState;
  relayed: boolean;
  /** "123 456 789 012": igual nos dois lados se ninguém estiver interceptando */
  code: string | null;
  cipher: string | null;
  dtls: string | null;
}

/** Código de segurança: SHA-256 das duas impressões digitais (em ordem fixa) → 12 dígitos. */
async function safetyCode(a: string, b: string) {
  const [x, y] = [a.toUpperCase(), b.toUpperCase()].sort();
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`resenha-dtls|${x}|${y}`)));
  const groups: string[] = [];
  for (let i = 0; i < 4; i++) groups.push(String(((hash[i * 2] << 8) | hash[i * 2 + 1]) % 1000).padStart(3, '0'));
  return groups.join(' ');
}

/** iPhone/iPad (o iPadOS se apresenta como Mac, mas tem tela de toque) */
const isAndroid = () => /Android/i.test(navigator.userAgent);
const weakAndroid = () => isAndroid() && ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) <= 4;
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

class VoiceEngine {
  private peers = new Map<string, Peer>();
  private iceServers: RTCIceServer[] | null = null;
  private micTrack: MediaStreamTrack | null = null;
  /** cópia do microfone só para medir o volume (o original é ligado/desligado pelo portão) */
  private micMonitor: MediaStreamTrack | null = null;
  private pttDown = false;
  private vadOpen = false;
  private meLastLoud = 0;
  private camTrack: MediaStreamTrack | null = null;
  private screenStream: MediaStream | null = null;
  /** MediaStreams "rótulo": o id delas vai na SDP e diz ao outro lado o que é cada faixa. */
  private msid = { mic: new MediaStream(), camera: new MediaStream(), screen: new MediaStream() };
  private screenWatchers = new Set<string>();
  private audioCtx: AudioContext | null = null;
  private meters = new Map<string, Meter>();
  private meterTimer: ReturnType<typeof setInterval> | null = null;
  private boundSockets = new WeakSet<Socket>();
  private joining = false;
  /** qualidade de voz do canal atual (kbps) */
  private opusKbps = 128;
  /** som do PC sem o Resenha (app de Windows 0.3.9+) */
  private sysAudio: SystemAudioTrack | null = null;
  private warnedSysAudio = false;
  /** como o som da minha transmissão está sendo capturado (vai no estado da call) */
  private screenAudioMode: 'clean' | 'system' | 'tab' | 'none' = 'none';
  /** últimos eventos internos (diagnóstico: __resenhaVoice.debugLog no console) */
  readonly debugLog: string[] = [];
  private dbg(msg: string) {
    this.debugLog.push(`${new Date().toISOString().slice(11, 23)} ${msg}`);
    if (this.debugLog.length > 200) this.debugLog.shift();
  }

  constructor() {
    // experimento do Capture Lab mudou: a prévia local acompanha (sem recarregar nada)
    this.labUnsub = useCaptureLab.subscribe(() => this.syncPreview());
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => this.onVisibility());
    onSocketReady((socket) => {
      this.dbg(`ready socket=${socket.id} status=${getV().status} channel=${getV().channelId} joining=${this.joining}`);
      this.bind(socket);
      // reconexão (ex.: o servidor reiniciou numa atualização): o servidor esqueceu nosso estado de
      // voz, então entramos de novo. As conexões de voz antigas são diretas entre os aparelhos e
      // continuam tocando até as novas ficarem prontas: a call não corta no meio do jogo.
      const { channelId, status } = getV();
      if (channelId && status !== 'idle' && !this.joining) {
        this.keepOldPeers();
        void this.join(channelId, true);
      }
    });
  }

  private bind(socket: Socket) {
    if (this.boundSockets.has(socket)) return;
    this.boundSockets.add(socket);

    this.bindPhoneCam(socket);
    socket.on('voice:peer-joined', ({ socketId, userId }: { socketId: string; userId: string }) => {
      this.dbg(`peer-joined ${socketId} status=${getV().status}`);
      if (getV().status === 'idle') return;
      // eu já estava na chamada: eu inicio a negociação com quem chegou
      this.createPeer(socketId, userId, true);
      playSound('peerJoin');
      useApp.setState({ outgoingRing: null }); // atenderam
    });
    // quem transmite restringiu quem pode assistir (ou liberou de novo)
    socket.on('screen:access', ({ socketId, allowed }: { socketId: string; allowed: boolean }) => {
      if (getV().status === 'idle') return;
      setV((s) => {
        const screenBlocked = { ...s.screenBlocked };
        if (allowed) delete screenBlocked[socketId];
        else screenBlocked[socketId] = true;
        return { screenBlocked };
      });
      if (!allowed && getV().watching[socketId]) this.watch(socketId, false);
    });
    // alguém que EU bloqueei entrou na call em que estou (o @ vale mais que o nome: ela pode ter trocado de nome e foto)
    socket.on('voice:blocked-joined', ({ user }: { user: { username: string; displayName: string } }) => {
      if (getV().status === 'idle') return;
      toast(`⚠️ Uma pessoa que você bloqueou entrou na call: @${user.username} (aparece como "${user.displayName}").`, 9000);
    });
    socket.on('voice:peer-left', ({ socketId }: { socketId: string }) => {
      this.dbg(`peer-left ${socketId}`);
      if (this.peers.has(socketId)) playSound('peerLeave');
      this.closePeer(socketId);
    });
    // ---- ligações em conversas diretas ----
    socket.on('call:ring', ({ channelId, from }: { channelId: string; from: PublicUser }) => {
      if (getV().channelId === channelId && getV().status !== 'idle') return; // já estou nessa chamada
      useApp.setState({ incomingCall: { channelId, from } });
    });
    socket.on('call:end-ring', ({ channelId, missed, from }: { channelId: string; missed?: boolean; from?: PublicUser }) => {
      if (useApp.getState().incomingCall?.channelId !== channelId) return;
      useApp.setState({ incomingCall: null });
      if (missed && from) toast(`Chamada perdida de ${from.displayName}`);
    });
    const endOutgoing = (channelId: string, message: string) => {
      if (getV().channelId !== channelId) return;
      useApp.setState({ outgoingRing: null });
      // ninguém entrou: encerra a chamada vazia
      if (this.peers.size === 0) this.leave();
      toast(message);
    };
    socket.on('call:declined', ({ channelId, by }: { channelId: string; by: PublicUser }) =>
      endOutgoing(channelId, `${by.displayName} recusou a chamada.`),
    );
    socket.on('call:missed', ({ channelId, userId }: { channelId: string; userId: string }) =>
      endOutgoing(channelId, `${findMember(null, userId)?.displayName ?? 'A pessoa'} não atendeu.`),
    );
    socket.on('call:ringing-offline', ({ channelId, userId }: { channelId: string; userId: string }) => {
      if (getV().channelId !== channelId) return;
      toast(`${findMember(null, userId)?.displayName ?? 'A pessoa'} está offline: avisamos no celular dela. Chamando…`);
    });
    socket.on('call:unavailable', ({ channelId, userId }: { channelId: string; userId: string }) =>
      endOutgoing(channelId, `${findMember(null, userId)?.displayName ?? 'A pessoa'} está offline agora.`),
    );

    socket.on('voice:kicked', ({ reason }: { reason: string }) => {
      this.leave(false);
      toast(reason);
    });
    // um moderador moveu você para outro canal de voz
    socket.on('voice:move', ({ channelId, by }: { channelId: string; by: string }) => {
      if (getV().status === 'idle') return;
      const name = findChannel(channelId)?.name;
      toast(`${by} moveu você para 🔊 ${name ?? 'outro canal'}.`);
      selectChannel(channelId);
      void this.join(channelId);
    });
    // um moderador silenciou/ensurdeceu (ou tirou)
    socket.on('voice:server-mod', ({ action, by }: { muted: boolean; deafened: boolean; action: string; by: string }) => {
      this.updateGate();
      const text: Record<string, string> = {
        mute: `${by} silenciou você nesta call. Ninguém ouve seu microfone até um moderador tirar.`,
        unmute: `${by} tirou o seu silêncio. Já podem te ouvir de novo.`,
        deafen: `${by} ensurdeceu você nesta call: você não ouve nem fala até um moderador tirar.`,
        undeafen: `${by} tirou o seu ensurdecimento.`,
      };
      if (text[action]) toast(text[action]);
      playSound(action === 'mute' || action === 'deafen' ? 'mute' : 'unmute');
    });
    socket.on('rtc:signal', ({ from, data }: { from: string; data: RtcSignal }) => {
      if (getV().status === 'idle') {
        this.dbg(`signal ${data.type} de ${from} ignorado (idle)`);
        return;
      }
      let peer = this.peers.get(from);
      if (!peer) {
        const state = useApp.getState().voiceStates[from];
        if (!state || state.channelId !== getV().channelId) {
          this.dbg(`signal ${data.type} de ${from} ignorado (estado=${state?.channelId ?? 'nenhum'})`);
          return;
        }
        peer = this.createPeer(from, state.userId, false);
      }
      void peer.handle(data);
    });
  }

  // ---------------- entrar / sair ----------------

  async join(channelId: string, rejoin = false) {
    const socket = getSocket();
    const channel = findChannel(channelId);
    if (!socket || !channel) return;
    if (!rejoin && getV().channelId === channelId && getV().status !== 'idle') return;
    if (!rejoin && getV().status !== 'idle') this.leave(true);

    this.joining = true;
    this.dbg(`join ${channelId} rejoin=${rejoin}`);
    setV({ status: 'connecting', channelId, guildId: channel.guildId });
    this.opusKbps = channel.bitrate ?? 128;
    try {
      // AudioContext precisa nascer de um clique do usuário (regra de autoplay dos navegadores)
      if (!this.audioCtx) this.audioCtx = new AudioContext();
      void this.audioCtx.resume();

      if (!this.iceServers) {
        this.iceServers = await api<{ iceServers: RTCIceServer[]; hasTurn: boolean }>('/ice')
          .then((r) => {
            setV({ hasTurn: r.hasTurn });
            return r.iceServers;
          })
          .catch(() => [{ urls: 'stun:stun.l.google.com:19302' }]);
      }

      if (!this.micTrack && !getV().noMic) await this.acquireMic();

      const { muted, deafened } = getV();
      type JoinRes = { ok: boolean; error?: string; peers?: { socketId: string; userId: string }[]; needsConfirm?: boolean; blocked?: { id: string; username: string; displayName: string }[] };
      const tryJoin = (confirmBlocked: boolean) =>
        new Promise<JoinRes>((resolve) =>
          socket.timeout(10000).emit('voice:join', { channelId, muted, deafened, confirmBlocked }, (err: unknown, r: any) =>
            resolve(err ? { ok: false, error: 'O servidor não respondeu.' } : r),
          ),
        );
      // reconectando (ex.: o servidor reiniciou) não pergunta de novo: a pessoa já tinha confirmado
      let res = await tryJoin(rejoin);
      if (!res.ok && res.needsConfirm) {
        // alguém que EU bloqueei está nesta call: mostra o @ (nome e foto podem ter mudado) e pergunta
        const who = (res.blocked ?? []).map((b) => `@${b.username} (agora aparece como "${b.displayName}")`).join('\n');
        const go = await askConfirm({
          title: '⚠️ Pessoa bloqueada na call',
          message: `${res.blocked && res.blocked.length > 1 ? 'Pessoas que você bloqueou estão' : 'Uma pessoa que você bloqueou está'} nesta call:\n\n${who}\n\nElas podem ter mudado de nome e de foto. Deseja entrar mesmo assim?`,
          confirmLabel: 'Entrar mesmo assim',
          cancelLabel: 'Não entrar',
        });
        if (!go) {
          this.leave(false);
          return;
        }
        res = await tryJoin(true);
      }
      if (!res.ok) {
        toast(res.error ?? 'Não foi possível entrar no canal de voz.');
        this.leave(false);
        return;
      }
      this.dbg(`join ack ok=${res.ok} peers=${(res.peers ?? []).map((p) => p.socketId).join(',')}`);
      if (getV().channelId !== channelId) return; // saiu enquanto conectava

      setV({ status: 'connected' });
      countCallJoined();
      startHealthSampler();
      together.sync();
      callChat.sync();
      if (!rejoin) playSound('join');
      // ligando numa DM sem ninguém do outro lado: fica "chamando…" até atenderem
      if (channel.type === 'dm' && !res.peers?.length && !rejoin) useApp.setState({ outgoingRing: channelId });
      if (useApp.getState().incomingCall?.channelId === channelId) useApp.setState({ incomingCall: null });
      // voltando (ex.: servidor reiniciou): conta de novo quem pode assistir a minha tela
      if (getV().screen) this.sendAudience();
      if (getV().camera || getV().screen) {
        socket.emit('voice:update', { camera: !!this.camTrack, screen: !!this.screenStream });
      }
      // acabei de chegar: espero quem já estava oferecer primeiro
      for (const p of res.peers ?? []) this.createPeer(p.socketId, p.userId, false);
      this.startMeters();
    } finally {
      this.joining = false;
    }
  }

  leave(notifyServer = true) {
    this.dbg(`leave notify=${notifyServer}`);
    stopHealthSampler();
    together.clear();
    callChat.clear();
    if (getV().status !== 'idle') playSound('leave');
    useApp.setState({ outgoingRing: null });
    if (notifyServer) getSocket()?.emit('voice:leave');
    this.resetPeers();
    this.micTrack?.stop();
    this.micMonitor?.stop();
    this.micMonitor = null;
    this.denoiser?.stop();
    this.denoiser = null;
    this.pttDown = this.vadOpen = false;
    this.bgAndroid = null;
    setV({ noiseActive: null });
    this.camTrack?.stop();
    this.closePhoneLink(false);
    if (this.screenStream) desktop?.setStreaming?.(false);
    this.stopCaptureOnly();
    useCaptureLab.setState({ activeCapture: null });
    this.screenGen++;
    this.stopTurbo('stopped');
    for (const id of [...this.turboRecv.keys()]) this.closeTurboView(id);
    for (const t of this.recoverTimers.values()) clearTimeout(t);
    this.recoverTimers.clear();
    this.turboDrops.clear();
    this.recvTransport.clear();
    this.watchCaps.clear();
    this.transport.clear();
    this.tlog = [];
    this.stopSfu();
    for (const id of [...this.sfuViews.keys()]) this.closeSfuView(id);
    this.sfuFailed.clear();
    this.sfuCapable.clear();
    this.stopPerfGuard();
    this.lightLevel = 0;
    this.screenStream?.getTracks().forEach((t) => t.stop());
    this.micTrack = this.camTrack = this.screenStream = null;
    this.screenWatchers.clear();
    for (const m of this.meters.values()) m.source.disconnect();
    this.meters.clear();
    if (this.meterTimer) clearInterval(this.meterTimer);
    this.meterTimer = null;
    setV({
      status: 'idle',
      channelId: null,
      guildId: null,
      camera: false,
      screen: false,
      noMic: false,
      localCamera: null,
      camSource: 'pc',
      phoneCam: { status: 'idle' },
      localScreen: null,
      remotes: {},
      speaking: {},
      watching: {},
      streamQuality: {},
      streamInfo: {},
      streamHint: {},
      screenBlocked: {},
      focus: null,
      audioBlocked: false,
      pttActive: false,
      micLevelDb: -100,
    });
    this.peerWant.clear();
  }

  private resetPeers() {
    this.dbg(`resetPeers (${this.peers.size})`);
    for (const p of this.peers.values()) {
      healthPeerClosed(p.id);
      p.close();
    }
    this.peers.clear();
    this.oldPeers.clear();
    if (this.oldPeersTimer) clearTimeout(this.oldPeersTimer);
    setV({ remotes: {} });
  }

  // ---------------- reconexão sem cortar a voz ----------------

  /** conexões de antes da reconexão que ainda tocam (socketId antigo -> userId) */
  private oldPeers = new Map<string, string>();
  private oldPeersTimer: ReturnType<typeof setTimeout> | null = null;

  /** Guarda as conexões que estão funcionando; as quebradas fecham na hora. */
  private keepOldPeers() {
    for (const [sid, p] of this.peers) {
      if (p.pc.connectionState === 'connected' && !this.oldPeers.has(sid)) this.oldPeers.set(sid, p.userId);
      else if (!this.oldPeers.has(sid)) this.closePeer(sid);
    }
    this.dbg(`keepOldPeers (${this.oldPeers.size})`);
    if (this.oldPeers.size) healthResume();
    // quem não voltou em 25 s (saiu da call enquanto isso): fecha
    if (this.oldPeersTimer) clearTimeout(this.oldPeersTimer);
    this.oldPeersTimer = setTimeout(() => {
      for (const sid of this.oldPeers.keys()) this.closePeer(sid);
      this.oldPeers.clear();
    }, 25_000);
  }

  /** A conexão nova com esta pessoa ficou pronta: fecha a antiga (e continua assistindo a tela dela). */
  private replaceOldPeer(socketId: string, userId: string) {
    for (const [oldSid, uid] of this.oldPeers) {
      if (uid !== userId || oldSid === socketId) continue;
      this.oldPeers.delete(oldSid);
      const wasWatching = !!getV().watching[oldSid];
      const quality = getV().streamQuality[oldSid];
      const want = this.peerWant.get(oldSid);
      this.closePeer(oldSid);
      // continua com a mesma qualidade escolhida (dos dois lados)
      if (quality) setV((s) => ({ streamQuality: { ...s.streamQuality, [socketId]: quality } }));
      if (want) this.peerWant.set(socketId, want);
      if (wasWatching) this.watch(socketId, true);
      this.dbg(`old peer ${oldSid} -> ${socketId}`);
    }
  }

  // ---------------- iPhone: sair do Safari pausa o microfone ----------------

  /** o microfone "de verdade" (antes do filtro de ruído), para saber se o sistema o pausou ou encerrou */
  private rawMic: MediaStreamTrack | null = null;
  private backgroundSince: number | null = null;

  /**
   * No iPhone/iPad, uma página não pode usar o microfone em segundo plano: ao sair do Safari (ou
   * bloquear a tela) o iOS pausa o microfone, mas o som dos outros continua tocando. Antes os amigos
   * achavam que a pessoa tinha sumido e, ao voltar, às vezes o microfone continuava mudo. Agora:
   * enquanto está fora, os amigos veem o microfone dela desligado; ao voltar, o áudio é retomado
   * (e o microfone é reaberto se o iOS o encerrou) e ela recebe um aviso explicando.
   */
  /**
   * Android: ao sair do navegador, o Chrome desacelera os timers da página (~1 vez por segundo) e o
   * celular corta CPU. A ativação por voz (que mede o volume 20x por segundo) passava a abrir e fechar
   * o microfone aos pedaços (voz "bugada" ou muda), e o filtro de IA atrasava (voz robótica). Agora,
   * enquanto a página está escondida: o microfone fica aberto (se não estiver silenciado nem no
   * push-to-talk) e vai o microfone direto, com o filtro de ruído do próprio navegador, sem a IA.
   * Ao voltar, tudo é restaurado, o áudio é retomado e o microfone reaberto se o sistema o encerrou.
   */
  private bgAndroid: { processed: MediaStreamTrack | null } | null = null;

  private async onAndroidVisibility() {
    const hidden = document.visibilityState === 'hidden';
    if (hidden) {
      if (this.bgAndroid) return;
      this.backgroundSince = Date.now();
      const processed = this.denoiser && this.rawMic && this.micTrack === this.denoiser.track ? this.micTrack : null;
      this.bgAndroid = { processed };
      this.dbg(`Android: foi para segundo plano (${processed ? 'sem a IA, filtro do navegador' : 'microfone direto'}; ativação por voz aberta)`);
      if (processed && this.rawMic) {
        await this.rawMic.applyConstraints({ noiseSuppression: true } as MediaTrackConstraints).catch(() => {});
        this.micTrack = this.rawMic;
        processed.enabled = false;
        this.updateGate();
        for (const p of this.peers.values()) await p.setTrack('mic', this.micTrack, this.msid.mic);
      } else this.updateGate();
      return;
    }
    const bg = this.bgAndroid;
    if (!bg) return;
    this.bgAndroid = null;
    const secs = this.backgroundSince ? Math.round((Date.now() - this.backgroundSince) / 1000) : 0;
    this.backgroundSince = null;
    void this.audioCtx?.resume();
    resumeDenoise();
    // o som dos outros: se o sistema pausou os <audio>, toca de novo
    document.querySelectorAll<HTMLAudioElement>('audio[data-socket]').forEach((a) => {
      if (a.paused) void a.play().catch(() => {});
    });
    const raw = this.rawMic;
    const dead = !raw || raw.readyState === 'ended';
    this.dbg(`Android: voltou depois de ${secs}s (microfone ${raw ? (dead ? 'encerrado' : raw.muted ? 'pausado' : 'ok') : 'sem'})`);
    if (dead) {
      await this.restartMic();
      return;
    }
    // volta para o microfone com a IA (se ele ainda é o mesmo de quando saiu)
    if (bg.processed && this.denoiser?.track === bg.processed && this.micTrack === raw) {
      await raw.applyConstraints({ noiseSuppression: false } as MediaTrackConstraints).catch(() => {});
      this.micTrack = bg.processed;
      raw.enabled = true; // o filtro de IA lê deste microfone
      this.updateGate();
      for (const p of this.peers.values()) await p.setTrack('mic', this.micTrack, this.msid.mic);
    } else this.updateGate();
  }

  private onVisibility() {
    if (getV().status === 'idle') return;
    if (isAndroid()) {
      void this.onAndroidVisibility();
      return;
    }
    if (!isIOS()) return;
    if (document.visibilityState === 'hidden') {
      this.backgroundSince = Date.now();
      this.dbg('iOS: foi para segundo plano (o iPhone pausa o microfone)');
      if (!getV().muted) getSocket()?.emit('voice:update', { muted: true });
      return;
    }
    if (this.backgroundSince === null) return;
    const secs = Math.round((Date.now() - this.backgroundSince) / 1000);
    this.backgroundSince = null;
    void this.audioCtx?.resume();
    resumeDenoise();
    const raw = this.rawMic;
    const dead = !raw || raw.readyState === 'ended' || raw.muted;
    this.dbg(`iOS: voltou depois de ${secs}s (microfone ${raw ? (raw.readyState === 'ended' ? 'encerrado' : raw.muted ? 'pausado' : 'ok') : 'sem'})`);
    const done = () => {
      getSocket()?.emit('voice:update', { muted: getV().muted });
      if (secs >= 2) toast('No iPhone, o microfone pausa quando você sai do Safari. Enquanto isso, seus amigos viram seu microfone desligado. Já voltou!');
    };
    // o iOS às vezes devolve o microfone sozinho; se não devolveu em 1 s, reabrimos
    setTimeout(() => {
      if (getV().status === 'idle') return;
      if (dead && (this.rawMic === raw) && (!raw || raw.readyState === 'ended' || raw.muted)) void this.restartMic().then(done);
      else done();
    }, 1000);
  }

  /** filtro de ruído por IA ligado no microfone (null = sem filtro de IA) */
  private denoiser: Denoiser | null = null;
  private denoiseWarned = false;
  private weakWarned = false;
  /**
   * Este aparelho não deu conta do filtro (o áudio ficou atrasado = voz picotada/robótica para os
   * outros): até recarregar a página usamos um mais leve. 'rnnoise' = no lugar do Forte; 'browser' = sem IA.
   */
  private noiseCap: 'rnnoise' | 'browser' | null = null;
  /** do microfone em uso, para o diagnóstico (nunca o nome do aparelho, só se parece Bluetooth) */
  micInfo: { sampleRate: number | null; bluetooth: boolean } | null = null;
  /** % de atraso do processamento de áudio (filtro de IA); null sem filtro */
  denoiseSlowPct = () => this.denoiser?.slowPct() ?? null;

  /** o filtro de ruído escolhido, já descontando o que este aparelho mostrou que não aguenta */
  private effectiveNoise(): NoiseMode {
    const want = getV().settings.noiseMode;
    // celular Android fraco (até 4 GB): o Forte pesa demais e a voz sai picotada/robótica, mesmo quando a
    // medição de atraso não acusa (o processador "engasga" em picos). Usa o Leve, que soa quase igual.
    if (want === 'gtcrn' && this.noiseCap !== 'browser' && weakAndroid()) {
      if (!this.weakWarned) {
        this.weakWarned = true;
        this.dbg('Android fraco: supressão Forte -> Leve');
        toast('Neste celular usamos a supressão de ruído Leve: a Forte pesa demais e deixaria sua voz robótica.');
      }
      return 'rnnoise';
    }
    if (this.noiseCap === 'browser' && (want === 'gtcrn' || want === 'rnnoise')) return 'browser';
    if (this.noiseCap === 'rnnoise' && want === 'gtcrn') return 'rnnoise';
    return want;
  }

  private onDenoiseSlow(mode: AiNoiseMode) {
    // em segundo plano o Android corta CPU de propósito: não é o aparelho "não dar conta" (e a IA nem está sendo usada)
    if (this.bgAndroid) return;
    this.noiseCap = mode === 'gtcrn' ? 'rnnoise' : 'browser';
    this.dbg(`denoise ${mode} atrasado ${this.denoiser?.slowPct()}% -> ${this.noiseCap}`);
    toast(
      mode === 'gtcrn'
        ? 'Seu aparelho não está dando conta da supressão de ruído Forte (a sua voz picotaria). Mudamos para a Leve.'
        : 'Seu aparelho não está dando conta da supressão de ruído por IA. Mudamos para a do navegador.',
    );
    void this.restartMic();
  }

  private async acquireMic() {
    const settings = { ...getV().settings, noiseMode: this.effectiveNoise() };
    const ai = (settings.noiseMode === 'rnnoise' || settings.noiseMode === 'gtcrn') && aiNoiseSupported();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: settings.micDeviceId ? { ideal: settings.micDeviceId } : undefined,
          echoCancellation: true,
          // com a IA, o filtro do navegador fica desligado (os dois juntos "comem" a voz)
          noiseSuppression: settings.noiseMode === 'browser' || (settings.noiseMode !== 'off' && !ai),
          autoGainControl: true,
        },
      });
      const raw = stream.getAudioTracks()[0];
      this.micTrack = raw;
      this.rawMic = raw;
      // AirPods e outros fones Bluetooth: com o microfone do fone ligado, o Bluetooth cai para um modo
      // de baixa qualidade e a voz fica robótica (é do Bluetooth, não da call)
      this.micInfo = { sampleRate: raw.getSettings().sampleRate ?? null, bluetooth: /airpods|bluetooth|hands-?free|headset|buds|bt\b/i.test(raw.label) };
      let active: NoiseMode = settings.noiseMode === 'off' ? 'off' : 'browser';
      if (ai) {
        try {
          const mode = settings.noiseMode as AiNoiseMode;
          this.denoiser = await createDenoiser(raw, mode, () => this.onDenoiseSlow(mode));
          this.micTrack = this.denoiser.track;
          active = settings.noiseMode;
        } catch (err) {
          // aparelho sem suporte: segue com o filtro do navegador
          console.warn('supressão de ruído por IA indisponível', err);
          await raw.applyConstraints({ noiseSuppression: true } as MediaTrackConstraints).catch(() => {});
          if (!this.denoiseWarned) toast('A supressão de ruído por IA não funcionou neste aparelho. Usando a do navegador.');
          this.denoiseWarned = true;
        }
      }
      setV({ noiseActive: active });
      this.micMonitor = this.micTrack.clone();
      this.micMonitor.enabled = true;
      this.monitor('me', new MediaStream([this.micMonitor]));
      setV({ noMic: false });
      this.updateGate();
    } catch (err) {
      console.warn('microfone indisponível', err);
      setV({ noMic: true, muted: true });
      toast('Sem acesso ao microfone. Você entrou só para ouvir.');
    }
  }

  /** Troca o microfone (ou reaplica supressão de ruído) sem sair da chamada. */
  async restartMic() {
    if (getV().status === 'idle') return;
    this.micTrack?.stop();
    this.micMonitor?.stop();
    this.denoiser?.stop();
    this.denoiser = null;
    this.micTrack = this.micMonitor = null;
    setV({ noMic: false });
    await this.acquireMic();
    for (const p of this.peers.values()) await p.setTrack('mic', this.micTrack, this.msid.mic);
    // reabriu o microfone com o app escondido no Android: volta ao modo de segundo plano
    if (this.bgAndroid && isAndroid() && document.visibilityState === 'hidden') {
      this.bgAndroid = null;
      await this.onAndroidVisibility();
    }
  }

  // ---------------- pares ----------------

  /** `initiator`: eu ofereço minha mídia já; senão, espero a primeira oferta do outro lado. */
  private createPeer(socketId: string, userId: string, initiator: boolean): Peer {
    const existing = this.peers.get(socketId);
    if (existing) return existing;
    this.dbg(`createPeer ${socketId}`);
    const mySocketId = getSocket()?.id ?? '';
    const peer = new Peer(socketId, userId, mySocketId < socketId, this.iceServers ?? [], {
      signal: (data) => getSocket()?.emit('rtc:signal', { to: socketId, data }),
      onStream: (kind, stream) => this.onRemoteStream(socketId, kind, stream),
      onStreamChanged: () => this.patchRemote(socketId, (r) => ({ v: r.v + 1 })),
      onConnectionState: (connection) => {
        this.patchRemote(socketId, () => ({ connection }));
        healthPeerState(socketId, connection);
        if (connection === 'connected' && this.oldPeers.size) this.replaceOldPeer(socketId, userId);
      },
      onWatch: (on, decoders, quality, sfu, turboOff) => this.onWatchRequest(socketId, on, decoders, quality, sfu, turboOff),
      onSfu: (info) => void this.onSfuInfo(socketId, info),
      onQuality: (q) => this.onQualityRequest(socketId, q),
      onDataChannel: (dc) => this.onScreenChannel(socketId, dc),
      onStable: () => this.applyEncodings(peer),
      log: (msg) => this.dbg(`[${socketId.slice(0, 6)}] ${msg}`),
      onRelayChange: (relayed) => {
        this.patchRemote(socketId, () => ({ relayed }));
        this.applyEncodings(peer);
      },
    }, this.opusKbps);
    this.peers.set(socketId, peer);
    healthPeerCreated(socketId);
    setV((s) => ({ remotes: { ...s.remotes, [socketId]: { userId, connection: 'new', v: 0 } } }));

    // diz ao outro lado o que significa cada stream antes de mandar mídia
    getSocket()?.emit('rtc:signal', {
      to: socketId,
      data: {
        type: 'meta',
        streams: { [this.msid.mic.id]: 'mic', [this.msid.camera.id]: 'camera', [this.msid.screen.id]: 'screen' },
      } satisfies RtcSignal,
    });

    const addLocalMedia = () => {
      if (this.micTrack) void peer.setTrack('mic', this.micTrack, this.msid.mic);
      if (this.camTrack) void this.addCamera(peer);
    };
    if (initiator) addLocalMedia();
    else peer.afterFirstOffer(addLocalMedia, 1500);
    // após reconexão, refaz o pedido para continuar assistindo a tela dessa pessoa
    if (getV().watching[socketId]) this.sendWatch(socketId, true);
    return peer;
  }

  private closePeer(socketId: string) {
    this.dbg(`closePeer ${socketId}`);
    healthPeerClosed(socketId);
    this.peers.get(socketId)?.close();
    this.peers.delete(socketId);
    this.screenWatchers.delete(socketId);
    this.cancelPending(socketId, 'removed');
    this.turbo?.removeViewer(socketId, 'removed');
    this.watchCaps.delete(socketId);
    this.transport.delete(socketId);
    this.forgetWatch(socketId);
    this.sfuWatchers.delete(socketId);
    this.closeSfuView(socketId);
    this.peerWant.delete(socketId);
    const m = this.meters.get(socketId);
    if (m) {
      m.source.disconnect();
      this.meters.delete(socketId);
    }
    setV((s) => {
      const remotes = { ...s.remotes };
      delete remotes[socketId];
      const watching = { ...s.watching };
      delete watching[socketId];
      const streamQuality = { ...s.streamQuality };
      delete streamQuality[socketId];
      const streamInfo = { ...s.streamInfo };
      delete streamInfo[socketId];
      const streamHint = { ...s.streamHint };
      delete streamHint[socketId];
      const focus = s.focus?.startsWith(socketId) ? null : s.focus;
      return { remotes, watching, streamQuality, streamInfo, streamHint, focus };
    });
  }

  private patchRemote(socketId: string, fn: (r: RemoteMedia) => Partial<RemoteMedia>) {
    setV((s) => {
      const r = s.remotes[socketId];
      return r ? { remotes: { ...s.remotes, [socketId]: { ...r, ...fn(r) } } } : {};
    });
  }

  private onRemoteStream(socketId: string, kind: MediaKind, stream: MediaStream | null) {
    // assistindo pelo servidor de mídia: a tela vem de lá, não do direto
    if (kind === 'screen' && this.sfuViews.has(socketId)) return;
    this.patchRemote(socketId, (r) => ({ [kind]: stream ?? undefined, v: r.v + 1 }));
    if (kind === 'mic' && stream) this.monitor(socketId, stream);
  }

  // ---------------- microfone / fone ----------------

  setMuted(muted: boolean) {
    if (getV().noMic && !muted) {
      void this.restartMic().then(() => {
        if (!getV().noMic) this.setMuted(false);
      });
      return;
    }
    if (!muted && this.serverModerated().muted) toast('Um moderador silenciou você nesta call: ninguém ouve seu microfone até ele tirar.');
    const patch = { muted, ...(muted ? {} : { deafened: false }) };
    setV(patch);
    this.updateGate();
    getSocket()?.emit('voice:update', patch);
    playSound(muted ? 'mute' : 'unmute');
  }

  setDeafened(deafened: boolean) {
    // Ensurdecer também silencia o microfone, como de costume
    const patch = deafened ? { deafened: true, muted: true } : { deafened: false, muted: getV().noMic };
    setV(patch);
    this.updateGate();
    getSocket()?.emit('voice:update', patch);
    playSound(deafened ? 'mute' : 'unmute');
  }

  /** Push-to-talk: chamado pelos atalhos ao apertar/soltar a tecla. */
  setPtt(down: boolean) {
    if (this.pttDown === down) return;
    this.pttDown = down;
    setV({ pttActive: down });
    this.updateGate();
  }

  /**
   * Decide se o microfone transmite agora: nunca se silenciado; no push-to-talk só com a
   * tecla apertada; na ativação por voz só quando o volume passa da sensibilidade.
   * Desligar a faixa (enabled=false) faz o navegador mandar silêncio, sem renegociar.
   */
  /** um moderador me silenciou ou ensurdeceu neste servidor? */
  serverModerated() {
    const sid = getSocket()?.id;
    const me = sid ? useApp.getState().voiceStates[sid] : undefined;
    return { muted: !!(me?.serverMuted || me?.serverDeafened), deafened: !!me?.serverDeafened };
  }

  updateGate() {
    const { muted, settings } = getV();
    // Android em segundo plano: a medição de volume fica lenta demais para a ativação por voz
    const vad = this.vadOpen || !!this.bgAndroid;
    const open = !muted && !this.serverModerated().muted && (settings.inputMode === 'ptt' ? this.pttDown : vad);
    if (this.micTrack && this.micTrack.enabled !== open) this.micTrack.enabled = open;
  }

  // ---------------- câmera ----------------

  async toggleCamera() {
    if (this.camTrack) {
      this.camTrack.stop();
      this.camTrack = null;
      this.closePhoneLink(true);
      for (const p of this.peers.values()) await p.setTrack('camera', null, this.msid.camera);
      setV({ camera: false, localCamera: null, camSource: 'pc' });
      getSocket()?.emit('voice:update', { camera: false });
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 }, facingMode: 'user' },
      });
      this.camTrack = stream.getVideoTracks()[0];
      this.camTrack.onended = () => {
        if (this.camTrack) void this.toggleCamera();
      };
      for (const p of this.peers.values()) await this.addCamera(p);
      setV({ camera: true, localCamera: stream, camSource: 'pc' });
      getSocket()?.emit('voice:update', { camera: true });
    } catch (err) {
      console.warn(err);
      toast('Não foi possível acessar a câmera.');
    }
  }

  // ---------------- câmera do celular (QR Code; em teste) ----------------

  private phoneLink: PhoneLink | null = null;

  /** Pede o QR Code ao servidor (precisa estar numa call). O resto acontece pelos eventos phonecam:*. */
  async phoneCamStart() {
    const socket = getSocket();
    if (!socket) return;
    this.closePhoneLink(true);
    if (this.camTrack) await this.toggleCamera(); // troca a câmera do computador pela do celular
    setV({ phoneCam: { status: 'waiting' } });
    const res = await new Promise<{ ok: boolean; url?: string; qrSvg?: string; expiresInSec?: number; error?: string }>((resolve) => {
      const t = setTimeout(() => resolve({ ok: false, error: 'O servidor não respondeu. Tente de novo.' }), 8000);
      socket.emit('phonecam:create', {}, (r: any) => {
        clearTimeout(t);
        resolve(r ?? { ok: false });
      });
    });
    if (!res.ok || !res.url || !res.qrSvg) setV({ phoneCam: { status: 'ended', error: res.error ?? 'Não foi possível gerar o QR Code.' } });
    else setV({ phoneCam: { status: 'waiting', url: res.url, qrSvg: res.qrSvg, expiresAt: Date.now() + (res.expiresInSec ?? 120) * 1000 } });
  }

  /** Fecha a ligação com o celular. `tell`: avisa o servidor (e o celular) que acabou. */
  private closePhoneLink(tell: boolean) {
    const had = !!this.phoneLink || getV().phoneCam.status !== 'idle';
    this.phoneLink?.close();
    this.phoneLink = null;
    if (tell && had) getSocket()?.emit('phonecam:stop');
    if (had) setV({ phoneCam: { status: 'idle' } });
  }

  /** Cancelar o QR Code (ou desligar a câmera do celular). */
  phoneCamCancel() {
    if (getV().camSource === 'phone' && this.camTrack) void this.toggleCamera();
    else this.closePhoneLink(true);
  }

  /** A imagem do celular chegou: vira a minha câmera na call. */
  private async useCameraStream(stream: MediaStream) {
    const track = stream.getVideoTracks()[0];
    if (!track || (this.camTrack === track && getV().camera)) return;
    this.camTrack = track;
    for (const p of this.peers.values()) await this.addCamera(p);
    setV({ camera: true, localCamera: stream, camSource: 'phone', phoneCam: { status: 'connected' } });
    getSocket()?.emit('voice:update', { camera: true });
  }

  private bindPhoneCam(socket: Socket) {
    // o celular leu o QR Code: prepara a ligação (o celular manda a oferta)
    socket.on('phonecam:paired', ({ phone }: { phone: string }) => {
      this.phoneLink?.close();
      setV({ phoneCam: { status: 'connecting' } });
      this.phoneLink = new PhoneLink(socket, phone, this.iceServers ?? [], {
        onStream: (stream) => void this.useCameraStream(stream),
        onState: (st) => {
          if (st === 'failed') this.phoneCamEnded('A conexão com o celular falhou. Gere um QR Code novo.');
        },
      });
    });
    socket.on('phonecam:signal', ({ from, data }: { from: string; data: RtcSignal }) => {
      if (this.phoneLink && this.phoneLink.to === from) void this.phoneLink.handle(data).catch((err) => console.warn('[phonecam]', err));
    });
    socket.on('phonecam:ended', ({ reason }: { reason: string }) => {
      if (reason === 'replaced') return;
      this.phoneCamEnded(reason === 'stopped' || reason === 'closed' ? 'A câmera do celular foi desligada.' : undefined);
    });
  }

  /** o celular parou, caiu ou falhou: a câmera do celular some da call */
  private phoneCamEnded(message?: string) {
    const wasLive = getV().camSource === 'phone' && !!this.camTrack;
    this.phoneLink?.close();
    this.phoneLink = null;
    if (wasLive) {
      this.camTrack?.stop();
      this.camTrack = null;
      for (const p of this.peers.values()) void p.setTrack('camera', null, this.msid.camera);
      setV({ camera: false, localCamera: null, camSource: 'pc' });
      getSocket()?.emit('voice:update', { camera: false });
    }
    setV({ phoneCam: message ? { status: 'ended', error: message } : { status: 'idle' } });
    if (wasLive && message) toast(message);
  }

  private async addCamera(peer: Peer) {
    await peer.setTrack('camera', this.camTrack, this.msid.camera);
    this.applyEncodings(peer);
  }

  // ---------------- transmissão de tela ----------------

  /** Deve ser chamado diretamente de um clique (exigência do navegador). */
  async startScreen() {
    if (getV().focus === 'me:screen') setV({ focus: null });
    const { settings } = getV();
    const preset = screenPresetFor(settings);
    const { video, request } = this.captureConstraints('stream');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video,
        audio: settings.screenAudio
          ? // restrictOwnAudio: o navegador (onde suporta) tira o som do próprio Resenha da captura
            ({ echoCancellation: false, noiseSuppression: false, autoGainControl: false, restrictOwnAudio: true } as MediaTrackConstraints)
          : false,
        // opções extras do Chrome/Edge
        selfBrowserSurface: 'exclude',
        systemAudio: 'include',
        surfaceSwitching: 'include',
        preferCurrentTab: false,
      } as DisplayMediaStreamOptions);
    } catch (err) {
      if ((err as DOMException)?.name !== 'NotAllowedError') toast('Não foi possível transmitir a tela.');
      return false;
    }

    // app de Windows 0.3.9+: o som do PC vem do programa nativo, sem o Resenha (sem a voz da call
    // voltando para quem assiste). Num Windows antigo, o app manda o som do sistema inteiro e avisa.
    let sysAudio: SystemAudioTrack | null = null;
    if (desktop?.sysAudio && !stream.getAudioTracks().length) {
      sysAudio = await desktopSystemAudio();
      if (sysAudio && settings.screenAudio) stream.addTrack(sysAudio.track);
      else if (sysAudio) {
        sysAudio.stop();
        sysAudio = null;
      }
    } else if (desktop?.sysAudio && stream.getAudioTracks().length) {
      const st = await desktop.sysAudio.status().catch(() => null);
      if (st?.lastError) {
        this.dbg(`som do pc sem o resenha indisponível: ${st.lastError}`);
        if (!this.warnedSysAudio) {
          this.warnedSysAudio = true;
          toast('Seu Windows não deixa separar o som do Resenha: quem assiste pode ouvir a call de volta. Atualize o Windows (10 versão 2004 ou mais novo).');
        }
      }
    }
    // como o som está indo (quem assiste vê no "Relatar problema" e entende de onde vem um eco)
    const audioTrack = stream.getAudioTracks()[0];
    const surface = (stream.getVideoTracks()[0]?.getSettings() as { displaySurface?: string }).displaySurface;
    const restricted = !!(audioTrack?.getSettings() as { restrictOwnAudio?: boolean } | undefined)?.restrictOwnAudio;
    this.screenAudioMode = !audioTrack ? 'none' : sysAudio || restricted ? 'clean' : surface === 'browser' ? 'tab' : 'system';
    this.dbg(`som da transmissão: ${this.screenAudioMode}${sysAudio ? ' (programa nativo do app)' : restricted ? ' (o navegador separou)' : ''}`);

    // exclusividade: a captura isolada NUNCA coexiste com a transmissão real (antes ficava ligada por baixo e as
    // métricas da coleta saíam todas como "capture-only"). Mantém a prioridade: a transmissão vai ligá-la de novo.
    this.stopCaptureOnly('stream-start', true);
    this.captureRequest = request;
    this.stopScreenTracks();
    this.screenStream = stream;
    this.sysAudio = sysAudio;
    this.publishCapture();
    void this.refreshDesktopCapture().then(() => this.publishCapture());
    const videoTrack = stream.getVideoTracks()[0];
    videoTrack.contentHint = settings.contentType === 'motion' ? 'motion' : 'detail';
    videoTrack.onended = () => this.stopScreen();
    for (const t of stream.getAudioTracks()) t.contentHint = 'music';

    // 1º o turbo (codifica uma vez só para todo mundo, quando o navegador permite); 2º cada pessoa que já
    // estava assistindo é roteada UMA vez para o transporte certo. Antes o vídeo WebRTC ia primeiro para
    // todo mundo e o turbo nunca era reavaliado para quem já assistia (nem para quem trocava de tela).
    this.screenGen++;
    this.beginTurbo(videoTrack);
    this.startTurboStats();
    for (const id of [...this.screenWatchers]) {
      const p = this.peers.get(id);
      if (p) this.routeViewer(p);
    }
    void this.startSfu(stream);
    this.sendAudience();
    // Capture Lab: a prévia local da própria transmissão pode estar desligada (experimento); padrão = ligada
    setV({ screen: true, localScreen: effectiveLab().preview ? stream : null, screenLight: false });
    getSocket()?.emit('voice:update', { screen: true, screenAudioMode: this.screenAudioMode });
    desktop?.setStreaming?.(true);
    this.startPerfGuard();
    return true;
  }

  // ---------------- Capture Lab (experimentos locais) ----------------

  private probe: CaptureProbe | null = null;
  private probeStream: MediaStream | null = null;
  /** o que foi PEDIDO ao navegador na captura atual (para comparar com o que a faixa informa) */
  private captureRequest: CaptureRequest | null = null;
  /** o que o app de desktop sabe da origem escolhida no seletor (tipo, taxa de atualização); null fora do app */
  private captureDesktop: { type: 'monitor' | 'window' | null; refreshHz: number | null } | null = null;

  /**
   * Restrições da captura. Sem experimento são EXATAMENTE as de sempre (preset de tela); o Capture Lab pode
   * pedir outra altura/FPS no próximo início de captura. Devolve também o pedido para o relatório.
   */
  private captureConstraints(mode: 'stream' | 'capture-only', params?: { captureHeight: number | null; captureFps: number | null }): { video: MediaTrackConstraints; request: CaptureRequest } {
    // `params` explícitos (captura isolada iniciada pelo painel, que usa EXATAMENTE o que o painel mostra); sem eles, o experimento aplicado
    const lab = params ?? effectiveLab();
    const preset = screenPresetFor(getV().settings);
    const fps = lab.captureFps ?? preset.fps;
    const height = lab.captureHeight ?? preset.height ?? null;
    const width = lab.captureHeight ? Math.round((lab.captureHeight * 16) / 9) : (preset.width ?? null);
    const constraints: CaptureRequest['constraints'] = {
      frameRate: { ideal: fps, max: fps },
      ...(width ? { width: { ideal: width, max: width } } : {}),
      ...(height ? { height: { ideal: height, max: height } } : {}),
    };
    return { video: constraints as MediaTrackConstraints, request: { width, height, fps, constraints, mode, at: Date.now(), overrides: { height: lab.captureHeight !== null, fps: lab.captureFps !== null } } };
  }

  /**
   * Publica para a interface a captura em andamento (pedido x concedido), para ela avisar quando os controles divergem dela.
   * As restrições só valem quando a captura COMEÇA; mudar um controle depois não muda a captura que já existe.
   */
  private publishCapture() {
    const d = this.captureDescribe;
    if (!d || !d.request) return void useCaptureLab.setState({ activeCapture: null });
    useCaptureLab.setState({
      activeCapture: {
        mode: d.request.mode,
        requestHeight: d.request.height,
        requestFps: d.request.fps,
        overrides: d.request.overrides,
        grantedHeight: d.track?.settings?.height ?? null,
        grantedFps: d.track?.settings?.frameRate ?? null,
        kind: d.kind,
        at: d.request.at,
      },
    });
  }

  /** Pergunta ao app (só em modo laboratório) o tipo da origem escolhida e a taxa de atualização do monitor. */
  private async refreshDesktopCapture() {
    this.captureDesktop = null;
    try {
      const i = await desktop?.captureLab?.captureInfo();
      this.captureDesktop = i && 'type' in i ? { type: (i.type as 'monitor' | 'window' | null) ?? null, refreshHz: typeof i.refreshHz === 'number' ? i.refreshHz : null } : null;
    } catch {
      this.captureDesktop = null;
    }
  }

  /** A faixa de vídeo da captura ativa (transmissão real OU captura isolada; nunca as duas). */
  private get captureTrack(): MediaStreamTrack | null {
    return (this.screenStream ?? this.probeStream)?.getVideoTracks()[0] ?? null;
  }

  /** Descrição segura da captura atual: o que foi pedido, o que a faixa informa e de onde vem a origem. */
  get captureDescribe() {
    const track = this.captureTrack;
    if (!track) return null;
    const info = describeTrack(track);
    const kind = surfaceKind(info, this.captureDesktop?.type ?? null);
    return { request: this.captureRequest, track: info, kind: kind.kind, kindFrom: kind.from, refreshHz: this.captureDesktop?.refreshHz ?? null };
  }
  private labUnsub: (() => void) | null = null;

  /** A prévia local liga/desliga na hora quando o experimento muda (o <video> sai da tela: nada é decodificado nem desenhado). */
  private syncPreview() {
    if (!this.screenStream) return;
    const want = effectiveLab().preview;
    const showing = !!getV().localScreen;
    if (want === showing) return;
    this.tev('lab-preview', null, { on: want });
    setV({ localScreen: want ? this.screenStream : null });
  }

  /**
   * Captura isolada: adquire a tela e só LÊ e DESCARTA os quadros. Não codifica, não envia, não mostra prévia,
   * não avisa ninguém e não usa a call. Deve ser chamado de um clique (exigência do navegador).
   * Aplica a mesma prioridade da transmissão (setStreaming) para comparar nas mesmas condições.
   */
  async startCaptureOnly(params?: { captureHeight: number | null; captureFps: number | null }): Promise<boolean> {
    if (this.probe || this.screenStream) return false;
    if (!turboCanSend()) {
      toast('Este navegador não consegue ler os quadros da captura (precisa do Chrome/Edge/app).');
      return false;
    }
    const { settings } = getV();
    const { video, request } = this.captureConstraints('capture-only', params);
    const preset = screenPresetFor(settings);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video,
        audio: false,
        selfBrowserSurface: 'exclude',
        surfaceSwitching: 'include',
      } as DisplayMediaStreamOptions);
    } catch (err) {
      if ((err as DOMException)?.name !== 'NotAllowedError') toast('Não foi possível capturar a tela.');
      return false;
    }
    // o seletor do app pode ter ligado o som do PC: aqui ninguém o usa, então desliga (sem custo à toa)
    desktop?.sysAudio?.stop();
    const track = stream.getVideoTracks()[0];
    track.contentHint = settings.contentType === 'motion' ? 'motion' : 'detail';
    track.onended = () => this.stopCaptureOnly();
    this.probeStream = stream;
    this.captureRequest = request;
    this.probe = new CaptureProbe(track);
    this.publishCapture();
    void this.refreshDesktopCapture().then(() => this.publishCapture());
    desktop?.setStreaming?.(true);
    useCaptureLab.setState({ probeActive: true });
    this.tev('lab-capture-only-start', null, { fps: preset.fps, source: this.captureSource?.kind ?? null });
    return true;
  }

  /**
   * Para a captura isolada e libera tudo (faixas, leitor, cronômetro, prioridade) e DEVOLVE o que foi liberado
   * (também vai para o registro de eventos). `keepPriority`: a transmissão que vai começar já liga a prioridade.
   */
  stopCaptureOnly(reason = 'user', keepPriority = false) {
    if (!this.probe && !this.probeStream) return null;
    const tracks = this.probeStream?.getTracks() ?? [];
    this.probe?.stop();
    this.probe = null;
    tracks.forEach((t) => {
      t.onended = null;
      t.stop();
    });
    this.probeStream = null;
    if (!this.screenStream && !keepPriority) desktop?.setStreaming?.(false);
    useCaptureLab.setState({ probeActive: false });
    if (!this.screenStream) {
      this.captureRequest = null;
      useCaptureLab.setState({ activeCapture: null });
    }
    const released = { reason, tracksStopped: tracks.length, tracksEnded: tracks.every((t) => t.readyState === 'ended'), readerCancelled: true, timerCleared: true, priorityReleased: !this.screenStream && !keepPriority };
    this.tev('lab-capture-only-stop', null, released);
    return released;
  }

  /** Há captura isolada rodando agora? */
  get captureOnlyActive() {
    return !!this.probe;
  }

  /**
   * Amostra do que o motor mede, para o gravador do Capture Lab. Tudo `null` quando não medido; zero só quando
   * medido. `*At` permitem ao gravador saber se a amostra é nova (o motor mede 1x por segundo, com cronômetro próprio).
   */
  async benchEngineSample() {
    const probe = this.probe?.last() ?? null;
    const t = this.turboSendStats;
    const lab = effectiveLab();
    const desc = this.captureDescribe;
    const base = { captureSource: this.captureSource, capture: desc, lab };
    // Não pode haver captura isolada E transmissão real ao mesmo tempo (startScreen/startCaptureOnly garantem). Se
    // aparecer, a amostra é marcada como CONFLITO com todas as métricas nulas, em vez de escolher uma fonte no escuro.
    if (this.probe && this.screenStream) return { source: 'conflict' as const, transport: 'conflict' as const, probe: null, turbo: null, webrtc: null, light: null, previewOn: !!getV().localScreen, ...base };
    if (this.probe) {
      return {
        source: 'capture-only' as const,
        transport: 'capture-only' as const,
        probe: probe ? { ...probe, totalFrames: this.probe.total } : null,
        turbo: null,
        webrtc: null,
        light: null,
        previewOn: false,
        ...base,
      };
    }
    if (!this.screenStream) return { source: 'none' as const, transport: 'none' as const, probe: null, turbo: null, webrtc: null, light: null, previewOn: false, ...base };
    const snap = this.transportSnapshot();
    const modes = new Set(snap.map((x) => x.mode));
    const transport = t ? (modes.size > 1 ? ('mixed' as const) : ('turbo' as const)) : snap.length ? (modes.size > 1 ? ('mixed' as const) : modes.has('sfu') ? ('sfu' as const) : ('webrtc' as const)) : ('none' as const);
    let webrtc: { captureFps: number | null; fps: number | null; width: number | null; height: number | null; bytesSent: number; codec: string; limitedBy: string; hardware: boolean | null; encoderImpl: string | null; powerEfficient: boolean | null } | null = null;
    if (!t && snap.length) {
      const st = await this.screenSendStats();
      if (st) webrtc = { captureFps: st.captureFps, fps: st.fps, width: st.width, height: st.height, bytesSent: st.bytes, codec: st.codec, limitedBy: st.limitedBy, hardware: st.hardware, encoderImpl: st.encoderImpl ?? null, powerEfficient: st.powerEfficient ?? null };
    }
    return {
      source: 'stream' as const,
      transport,
      probe: null,
      turbo: t,
      webrtc,
      light: { level: this.lightLevel, reason: this.lightReason },
      previewOn: !!getV().localScreen,
      ...base,
    };
  }

  // ---------------- transmissão turbo ----------------

  private turbo: TurboSender | null = null;
  private turboStats: TurboSendStats | null = null;
  /** amostras de 1 s do turbo (para somar em janelas: relatório, modo desempenho) */
  private turboHistory: TurboSendStats[] = [];
  private turboStatsTimer: ReturnType<typeof setInterval> | null = null;
  /** quem assiste em modo turbo: socketId -> receptor */
  private turboRecv = new Map<string, TurboReceiver>();

  /** O que cada espectador disse no último pedido (reavaliado a cada pedido e a cada transmissão nova). */
  private watchCaps = new Map<string, { decoders: string[]; turboOff?: 'disabled' | 'unsupported' | 'unstable' }>();
  /** transporte atual de cada pessoa que assiste a MINHA transmissão */
  private transport = new Map<string, TransportInfo>();
  /** canais turbo ainda sendo negociados (ou à espera de a pessoa pedir de volta) */
  private turboPending = new Map<string, { dc: RTCDataChannel | null; timer: ReturnType<typeof setTimeout>; turbo: TurboSender }>();
  /** número da transmissão atual: respostas assíncronas de uma transmissão antiga são descartadas */
  private screenGen = 0;
  /** eventos estruturados do transporte (sem IP, token, mensagem, áudio ou imagem) */
  private tlog: TransportEvent[] = [];
  /** lado de quem assiste: estado do transporte de cada transmissão que EU assisto */
  private recvTransport = new Map<string, { state: TransportState; reason?: string; since: number }>();
  private recoverTimers = new Map<string, ReturnType<typeof setTimeout>>();

  private tev(ev: string, socketId: string | null, detail?: TurboEventDetail) {
    const e: TransportEvent = { at: Date.now(), ev, peer: socketId ? socketId.slice(0, 6) : null, ...(detail ? { detail } : {}) };
    this.tlog.push(e);
    if (this.tlog.length > 150) this.tlog.shift();
    this.dbg(`transporte: ${ev}${e.peer ? ` ${e.peer}` : ''}${detail ? ` ${JSON.stringify(detail)}` : ''}`);
  }

  /** Eventos estruturados do transporte (cópia). */
  get transportEvents(): TransportEvent[] {
    return this.tlog.slice();
  }

  private setTransport(id: string, state: TransportState, mode: TransportMode, reason?: string, codec?: string) {
    const prev = this.transport.get(id);
    const same = prev?.state === state && prev.mode === mode;
    this.transport.set(id, { state, mode, ...(reason ? { reason } : {}), codec: codec ?? prev?.codec, since: same ? prev.since : Date.now() });
    if (!same || prev?.reason !== reason) this.tev('transport', id, { state, mode, reason: reason ?? null, codec: codec ?? prev?.codec ?? null });
  }

  private setRecvState(id: string, state: TransportState, reason?: string) {
    const prev = this.recvTransport.get(id);
    if (prev?.state === state && prev.reason === reason) return;
    this.recvTransport.set(id, { state, ...(reason ? { reason } : {}), since: Date.now() });
    this.tev('recv-transport', id, { state, reason: reason ?? null });
  }

  /** Transporte de cada pessoa que assiste a minha tela, com o que está de fato anexado (para conferir duplicação). */
  transportSnapshot() {
    return [...this.screenWatchers].map((id) => {
      const peer = this.peers.get(id);
      const t = this.transport.get(id);
      const st = this.turboStats?.viewers.find((v) => v.id === id);
      return {
        id: id.slice(0, 6),
        mode: t?.mode ?? 'none',
        state: t?.state ?? 'enabled',
        reason: t?.reason ?? null,
        codec: t?.codec ?? null,
        inTurbo: !!this.turbo?.has(id),
        rtcVideo: !!peer?.isSending('screenVideo'),
        rtcAudio: !!peer?.isSending('screenAudio'),
        bufferedBytes: st ? st.buffered : null,
        pending: this.turboPending.has(id),
      };
    });
  }

  /** Transporte da transmissão de alguém que EU assisto. */
  watchTransport(socketId: string) {
    const r = this.recvTransport.get(socketId);
    const mode: TransportMode = this.turboRecv.has(socketId) ? 'turbo' : this.sfuViews.has(socketId) ? 'sfu' : getV().remotes[socketId]?.screen ? 'webrtc' : 'none';
    return { mode, state: r?.state ?? 'enabled', reason: r?.reason ?? null };
  }

  /** resolução máxima / FPS / bitrate da transmissão turbo (o modo leve baixa a resolução, nunca o FPS) */
  private turboTarget() {
    const { settings } = getV();
    const preset = screenPresetFor(settings);
    const fps = Math.max(40, preset.fps);
    const maxHeight = this.lightLevel >= 2 ? 540 : this.lightLevel === 1 ? 720 : (preset.height ?? 2160);
    const bitrate = this.lightLevel ? Math.min(effectiveBitrate(settings), this.lightLevel >= 2 ? 3_000_000 : 5_000_000) : effectiveBitrate(settings);
    return { fps, bitrate, maxHeight };
  }

  /** Cria o transmissor turbo desta transmissão (ou deixa sem, registrando por quê). */
  private beginTurbo(videoTrack: MediaStreamTrack) {
    const { settings } = getV();
    this.cancelAllPending('restart');
    this.turbo?.stop('restart');
    this.turbo = null;
    this.transport.clear();
    const apis = turboCanSend();
    const on = settings.turbo !== false;
    this.tev('turbo-config', null, { settingOn: on, apisAvailable: apis, watchers: this.screenWatchers.size, lab: labOn('fps') });
    if (!apis || !on) return;
    const t = new TurboSender(videoTrack, this.turboTarget(), (m) => this.dbg(m), labOn('fps'));
    t.onEvent = (ev, peer, detail) => this.tev(ev, peer, detail);
    t.onUnexpectedClose = (id) => this.onTurboDropped(id, t);
    t.onEncoderLost = (id, reason) => {
      if (this.turbo !== t) return;
      const peer = this.peers.get(id);
      if (peer && this.screenWatchers.has(id)) void this.useWebrtc(peer, reason);
    };
    this.turbo = t;
  }

  /**
   * Escolhe o transporte de UMA pessoa que quer assistir e já está em `screenWatchers`.
   * É o único caminho que decide entre turbo e WebRTC (pedido novo, reinício, troca de tela).
   */
  private routeViewer(peer: Peer) {
    const id = peer.id;
    if (!this.screenStream || !this.screenWatchers.has(id)) return;
    if (!this.canWatchMe(peer.userId)) {
      this.tev('audience-denied', id);
      this.onWatchRequest(id, false);
      return;
    }
    const reason = this.turboBlockReason(peer, this.watchCaps.get(id));
    if (reason) void this.useWebrtc(peer, reason);
    else void this.useTurbo(peer, this.watchCaps.get(id)!.decoders);
  }

  /** Por que o turbo NÃO pode ser usado para esta pessoa agora (null = pode). */
  private turboBlockReason(peer: Peer, caps: { decoders: string[]; turboOff?: string } | undefined): string | null {
    const { settings } = getV();
    if (!turboCanSend()) return 'sender-unsupported';
    if (settings.turbo === false) return 'sender-disabled';
    if (!this.turbo) return 'sender-unavailable';
    if (caps?.turboOff === 'disabled') return 'viewer-disabled';
    if (caps?.turboOff === 'unsupported') return 'viewer-unsupported';
    if (caps?.turboOff === 'unstable') return 'viewer-unstable';
    if (!caps?.decoders.length) return 'viewer-no-decoders';
    // via TURN com a economia ligada fica a versão econômica do WebRTC
    if (peer.relayed && settings.turnSaver) return 'turn-saver';
    return null;
  }

  /** Para tudo que estava negociando para esta pessoa (e tira do turbo, se já estava), avisando o motivo. */
  private cancelPending(id: string, reason: ByeReason = 'renegotiate') {
    const p = this.turboPending.get(id);
    if (!p) return;
    clearTimeout(p.timer);
    this.turboPending.delete(id);
    if (p.turbo.has(id)) p.turbo.removeViewer(id, reason);
    if (p.dc) {
      p.dc.onopen = p.dc.onclose = p.dc.onerror = null;
      try {
        p.dc.close();
      } catch {
        /* já fechado */
      }
    }
  }

  private cancelAllPending(reason: ByeReason) {
    for (const id of [...this.turboPending.keys()]) this.cancelPending(id, reason);
  }

  /** Vídeo pelo WebRTC convencional (turbo indisponível, recusado ou caído), sem deixar o turbo ligado para a pessoa. */
  private async useWebrtc(peer: Peer, reason: string) {
    const id = peer.id;
    const gen = this.screenGen;
    this.cancelPending(id, 'fallback');
    this.turbo?.removeViewer(id, 'fallback');
    this.setTransport(id, 'fallback', 'webrtc', reason);
    if (gen !== this.screenGen || !this.screenStream || !this.screenWatchers.has(id) || this.peers.get(id) !== peer) return;
    await this.addScreen(peer);
  }

  /** Abre o canal turbo para esta pessoa (o som continua pelo WebRTC); se não der, cai no WebRTC. */
  private async useTurbo(peer: Peer, decoders: string[]) {
    const turbo = this.turbo;
    const id = peer.id;
    if (!turbo) return void this.useWebrtc(peer, 'sender-unavailable');
    const gen = this.screenGen;
    const stale = () => this.turbo !== turbo || this.screenGen !== gen || !this.screenWatchers.has(id) || this.peers.get(id) !== peer;
    // pedido repetido (a pessoa perdeu o canal e pediu de novo): recomeça limpo, nunca dois canais para a mesma pessoa
    this.cancelPending(id, 'renegotiate');
    turbo.removeViewer(id, 'renegotiate');
    const dc = peer.openChannel(TURBO_LABEL);
    if (!dc) return void this.useWebrtc(peer, 'channel-create-failed');
    this.setTransport(id, 'negotiating', 'turbo');
    this.tev('dc-created', id, { state: dc.readyState });
    const fail = (reason: string) => {
      if (this.turboPending.get(id)?.dc !== dc) return;
      this.cancelPending(id, 'fallback');
      if (!stale()) void this.useWebrtc(peer, reason);
    };
    const timer = setTimeout(() => {
      this.tev('dc-timeout', id, { state: dc.readyState });
      fail('channel-timeout');
    }, 10_000);
    this.turboPending.set(id, { dc, timer, turbo });
    // os ouvintes entram ANTES de qualquer espera: o canal pode abrir enquanto o som é anexado
    dc.onerror = () => {
      this.tev('dc-error', id, { state: dc.readyState });
      if (dc.readyState !== 'open') fail('channel-error');
    };
    dc.onclose = () => {
      this.tev('dc-closed-early', id);
      fail('channel-closed');
    };
    const onOpen = async () => {
      if (this.turboPending.get(id)?.dc !== dc) return;
      clearTimeout(timer);
      this.tev('dc-open', id);
      const r = await turbo.addViewer(id, dc, decoders, this.peerWant.get(id) ?? 'auto');
      // cancelado ou substituído enquanto o codificador abria (cancelPending já tirou a pessoa do turbo)
      if (this.turboPending.get(id)?.dc !== dc) return;
      this.turboPending.delete(id);
      if (!r.ok) {
        this.tev('add-viewer-failed', id, { reason: r.reason });
        try {
          dc.close();
        } catch {
          /* já fechado */
        }
        if (!stale()) void this.useWebrtc(peer, r.reason);
        return;
      }
      if (stale()) return turbo.removeViewer(id, 'removed');
      this.setTransport(id, 'active', 'turbo', undefined, r.codec);
      this.applyEncodings(peer);
    };
    dc.onopen = () => void onOpen();
    const audio = this.screenStream?.getAudioTracks()[0] ?? null;
    if (audio) await peer.setTrack('screenAudio', audio, this.msid.screen);
    // sem vídeo pelo WebRTC para esta pessoa (o vídeo vai só pelo canal turbo)
    await peer.setTrack('screenVideo', null, this.msid.screen);
    if (dc.readyState === 'open' && this.turboPending.get(id)?.dc === dc) void onOpen();
  }

  /** O canal de alguém caiu sem querermos: quem assiste pede a transmissão de volta; se não pedir em 20 s, vai pelo WebRTC. */
  private onTurboDropped(id: string, turbo: TurboSender) {
    if (this.turbo !== turbo) return;
    const peer = this.peers.get(id);
    if (!peer || !this.screenWatchers.has(id)) return;
    this.setTransport(id, 'recovering', 'turbo', 'channel-closed');
    this.cancelPending(id, 'removed');
    const timer = setTimeout(() => {
      if (this.turboPending.get(id)?.timer !== timer) return;
      this.turboPending.delete(id);
      if (this.turbo === turbo && this.screenWatchers.has(id) && this.peers.get(id) === peer && !turbo.has(id)) void this.useWebrtc(peer, 'recovery-timeout');
    }, 20_000);
    this.turboPending.set(id, { dc: null, timer, turbo });
  }

  private startTurboStats() {
    if (this.turboStatsTimer) clearInterval(this.turboStatsTimer);
    this.turboStats = null;
    this.turboHistory = [];
    this.turboStatsTimer = setInterval(() => {
      this.turboStats = this.turbo?.active ? this.turbo.stats() : null;
      if (this.turboStats) {
        this.turboHistory.push(this.turboStats);
        if (this.turboHistory.length > 60) this.turboHistory.shift();
      }
    }, 1000);
  }

  private stopTurbo(reason: ByeReason = 'stopped') {
    this.cancelAllPending(reason);
    this.turbo?.stop(reason);
    this.turbo = null;
    this.turboStats = null;
    this.turboHistory = [];
    if (this.turboStatsTimer) clearInterval(this.turboStatsTimer);
    this.turboStatsTimer = null;
  }

  /** Fecha o que EU recebo em modo turbo de alguém (recursos: decodificador, gerador de vídeo, canal). */
  private closeTurboView(socketId: string) {
    const recv = this.turboRecv.get(socketId);
    if (!recv) return;
    this.turboRecv.delete(socketId);
    recv.close();
    this.patchRemote(socketId, (r) => ({ screenTurbo: undefined, v: r.v + 1 }));
    setV((s) => {
      const streamInfo = { ...s.streamInfo };
      delete streamInfo[socketId];
      return { streamInfo };
    });
  }

  /** Quem assiste: chegou o canal da transmissão turbo de alguém. */
  private onScreenChannel(socketId: string, dc: RTCDataChannel) {
    if (dc.label !== TURBO_LABEL) return dc.close();
    this.closeTurboView(socketId);
    const recv = new TurboReceiver(dc, (m) => this.dbg(m));
    recv.onInfo = (info) => setV((s) => ({ streamInfo: { ...s.streamInfo, [socketId]: info } }));
    recv.onHint = (height) => setV((s) => ({ streamHint: { ...s.streamHint, [socketId]: height } }));
    this.turboRecv.set(socketId, recv);
    this.patchRemote(socketId, (r) => ({ screenTurbo: recv.stream, v: r.v + 1 }));
    this.tev('recv-dc-open', socketId, { state: dc.readyState });
    this.setRecvState(socketId, 'active');
    dc.addEventListener('error', () => this.tev('recv-dc-error', socketId, { state: dc.readyState }));
    dc.addEventListener('close', () => {
      if (this.turboRecv.get(socketId) !== recv) return;
      // fechamento de propósito (quem transmite avisou com "bye", eu mesmo sai, parei de assistir ou a transmissão acabou)
      // NÃO é queda: não conta no limite de quedas e não pede a transmissão de volta (quem transmite refaz sozinho)
      const reason = recv.byeReason ?? (recv.closedLocally ? 'local' : !getV().watching[socketId] ? 'not-watching' : !useApp.getState().voiceStates[socketId]?.screen ? 'stream-ended' : null);
      this.closeTurboView(socketId);
      if (reason) {
        this.tev('recv-dc-closed-intentional', socketId, { reason });
        this.setRecvState(socketId, 'enabled');
        return;
      }
      this.tev('recv-dc-closed-unexpected', socketId);
      this.recoverWatch(socketId);
    });
  }

  /** quantas vezes o canal turbo de cada transmissão caiu SEM querermos (para desistir do turbo se cair toda hora) */
  private turboDrops = new Map<string, { n: number; since: number }>();

  /**
   * O canal da transmissão turbo fechou sem ninguém pedir (oscilação na internet de um dos dois, erro no
   * codificador de quem transmite): se a pessoa ainda está transmitindo e eu ainda estou assistindo, peço
   * a transmissão de novo sozinho. Caiu 3 vezes em 2 minutos: volta pela transmissão normal (mais
   * resistente a internet instável). Encerramentos de propósito não passam por aqui.
   */
  private recoverWatch(socketId: string) {
    const now = Date.now();
    const prev = this.turboDrops.get(socketId);
    const d = prev && now - prev.since < 120_000 ? { n: prev.n + 1, since: prev.since } : { n: 1, since: now };
    this.turboDrops.set(socketId, d);
    this.setRecvState(socketId, 'recovering', 'channel-closed-unexpected');
    clearTimeout(this.recoverTimers.get(socketId));
    this.recoverTimers.set(
      socketId,
      setTimeout(() => {
        this.recoverTimers.delete(socketId);
        const streaming = useApp.getState().voiceStates[socketId]?.screen;
        if (!getV().watching[socketId] || !this.peers.has(socketId) || !streaming || this.turboRecv.has(socketId) || this.sfuViews.has(socketId) || this.sfuPending.has(socketId)) {
          this.setRecvState(socketId, 'enabled');
          return;
        }
        const turbo = d.n < 3;
        this.dbg(`turbo: a transmissão de ${socketId.slice(0, 6)} caiu (${d.n}x): pedindo de novo${turbo ? '' : ' pela transmissão normal'}`);
        if (!turbo) this.setRecvState(socketId, 'fallback', 'repeated-drops');
        this.sendWatch(socketId, true, turbo);
      }, 1000),
    );
  }

  /** Limpa tudo que é do lado de quem assiste uma transmissão (parou de assistir, a pessoa saiu). */
  private forgetWatch(socketId: string) {
    clearTimeout(this.recoverTimers.get(socketId));
    this.recoverTimers.delete(socketId);
    this.turboDrops.delete(socketId);
    this.recvTransport.delete(socketId);
    this.closeTurboView(socketId);
  }

  /** Estatísticas do que estou recebendo em modo turbo (null = não é turbo ou ainda sem o primeiro segundo medido). */
  turboRecvStats(socketId: string) {
    return this.turboRecv.get(socketId)?.stats() ?? null;
  }

  /** Amostras de 1 s do que recebo em modo turbo nos últimos `ms` ms. */
  turboRecvHistory(socketId: string, ms: number) {
    return this.turboRecv.get(socketId)?.recent(ms) ?? [];
  }

  /** Estatísticas da minha transmissão turbo (null = ninguém em modo turbo). */
  get turboSendStats() {
    return this.turbo?.active ? this.turboStats : null;
  }

  /** Amostras de 1 s da minha transmissão turbo nos últimos `ms` ms. */
  turboSendHistory(ms: number) {
    const from = Date.now() - ms;
    return this.turboHistory.filter((s) => s.at >= from);
  }

  /** Origem e tamanho da captura (monitor, janela ou aba); null onde nada informa. Vale para a transmissão e para a captura isolada. */
  get captureSource() {
    const d = this.captureDescribe;
    if (!d) return null;
    const st = d.track?.settings;
    return { kind: d.kind, width: st?.width ?? null, height: st?.height ?? null, frameRate: st?.frameRate ?? null };
  }

  // ---------------- modo desempenho ----------------

  /**
   * Versão leve da transmissão: 0 = normal, 1 = até 720p, 2 = até 540p. O FPS NÃO cai: menos pixels
   * para codificar mantém a transmissão fluida (o que importa em jogo).
   */
  private lightLevel = 0;
  private perfTimer: ReturnType<typeof setInterval> | null = null;

  /** por que a resolução baixou da última vez (aparece no diagnóstico; sem dados pessoais) */
  private lightReason: string | null = null;
  private lastPerfSkip = 0;

  /**
   * Modo desempenho: a cada 3 s confere a transmissão e baixa a resolução um degrau SE houver evidência
   * sustentada de que o CODIFICADOR não acompanha (3 janelas seguidas, cada uma com a média dos últimos 3 s).
   * Não baixa por: captura lenta (menos pixels não aceleram a captura), uma queda passageira, nem pela
   * latência do codificador sozinha (ela mede entrada→saída, não diz se é software ou placa de vídeo).
   * O FPS é mantido. Cada redução é registrada com o motivo e as medidas.
   */
  private startPerfGuard() {
    this.stopPerfGuard();
    this.lightLevel = 0;
    this.lightReason = null;
    let strikes = 0;
    this.perfTimer = setInterval(async () => {
      if (!getV().settings.performanceMode || this.lightLevel >= 2 || !this.screenStream) return;
      const target = this.turboTarget().fps;
      const win = this.turboSendHistory(3500);
      let reason: 'encoder-drops' | 'encode-below-capture' | 'software-too-big' | 'browser-cpu-limit' | null = null;
      let confirmedSoftware = false;
      let height = 0;
      let measures: TurboEventDetail = {};
      if (win.length >= 2) {
        const d = decidePerf(
          win.map((t) => ({ captureFps: t.captureFps, encodeFps: t.encodeFps, encoderBusy: t.dropped.encoderBusy, encoderLatencyMs: t.encoderLatencyMs, hardware: t.hardware, height: t.height })),
          target,
          this.lightLevel,
        );
        const last = win[win.length - 1];
        reason = d.reason;
        confirmedSoftware = d.confirmedSoftware;
        height = last.height;
        measures = { captureFps: last.captureFps, encodeFps: last.encodeFps, encoderBusy: last.dropped.encoderBusy, encoderLatencyMs: last.encoderLatencyMs, hardware: last.hardware, height };
        // captura lenta (jogo abrindo, tela parada): menos pixels NÃO ajudam; só registra, no máximo a cada 30 s
        if (!reason && d.captureLimited && Date.now() - this.lastPerfSkip > 30_000) {
          this.lastPerfSkip = Date.now();
          this.tev('perf-no-reduce', null, { why: 'capture-limited', ...measures });
        }
      } else if (!this.turbo?.active) {
        const st = await this.screenSendStats();
        if (!st || !isNum(st.fps) || st.fps === 0) return; // sem medida (ou sem quadros): não dá para acusar o codificador
        if (st.limitedBy === 'cpu') reason = 'browser-cpu-limit'; // o próprio navegador informou limitação por CPU
        confirmedSoftware = st.hardware === false;
        height = st.height ?? 0;
        measures = { sentFps: st.fps, hardware: st.hardware, height };
      }
      strikes = reason ? strikes + 1 : 0;
      if (strikes < 3) return;
      strikes = 0;
      const from = this.lightLevel;
      this.setLightLevel(this.lightLevel + 1);
      this.lightReason = reason;
      this.tev('perf-reduce', null, { from, to: this.lightLevel, reason, ...measures });
      const res = this.lightLevel >= 2 ? '540p' : '720p';
      toast(
        confirmedSoftware
          ? `Sua transmissão foi para ${res} (mantendo ${target} FPS): o vídeo está sendo codificado pelo processador.`
          : `Sua transmissão foi para ${res} (mantendo ${target} FPS): o codificador não estava acompanhando a captura.`,
      );
    }, 3000);
  }

  private setLightLevel(level: number) {
    this.lightLevel = Math.max(0, Math.min(2, level));
    if (!this.lightLevel) this.lightReason = null;
    setV({ screenLight: this.lightLevel > 0 });
    this.turbo?.setTarget(this.turboTarget());
    this.refreshEncodings();
  }

  private stopPerfGuard() {
    if (this.perfTimer) clearInterval(this.perfTimer);
    this.perfTimer = null;
  }

  /** Liga/desliga a versão leve da transmissão (sem parar). */
  setScreenLight(on: boolean) {
    this.setLightLevel(on ? 1 : 0);
  }

  stopScreen() {
    if (!this.screenStream) return;
    desktop?.setStreaming?.(false);
    this.screenGen++;
    this.tev('stream-stopped', null, { watchers: this.screenWatchers.size });
    this.captureRequest = null;
    useCaptureLab.setState({ activeCapture: null });
    this.stopTurbo('stopped');
    this.transport.clear();
    this.stopSfu();
    this.stopPerfGuard();
    this.lightLevel = 0;
    this.stopScreenTracks();
    for (const id of this.screenWatchers) {
      const p = this.peers.get(id);
      if (p) {
        void p.setTrack('screenVideo', null, this.msid.screen);
        void p.setTrack('screenAudio', null, this.msid.screen);
      }
    }
    setV((s) => ({ screen: false, localScreen: null, screenAudioOff: false, screenLight: false, focus: s.focus === 'me:screen' ? null : s.focus }));
    getSocket()?.emit('voice:update', { screen: false, screenAudioOff: false });
  }

  /** Liga/desliga o áudio da minha transmissão sem parar a imagem (os outros passam a receber silêncio). */
  setScreenAudioOff(off: boolean) {
    const track = this.screenStream?.getAudioTracks()[0];
    if (!track) return;
    track.enabled = !off;
    setV({ screenAudioOff: off });
    getSocket()?.emit('voice:update', { screenAudioOff: off });
  }

  /** A transmissão atual tem áudio (só quando a pessoa escolheu compartilhar o som). */
  get screenHasAudio() {
    return !!this.screenStream?.getAudioTracks().length;
  }

  private stopScreenTracks() {
    this.screenStream?.getTracks().forEach((t) => {
      t.onended = null;
      t.stop();
    });
    this.screenStream = null;
    this.sysAudio?.stop();
    this.sysAudio = null;
  }

  private async addScreen(peer: Peer) {
    if (!this.screenStream) return;
    // nunca vídeo pelos DOIS caminhos: se o turbo é o dono desta pessoa (ou está negociando), o WebRTC não leva vídeo
    if (this.turbo?.has(peer.id) || this.turboPending.has(peer.id)) return;
    const { settings } = getV();
    const video = this.screenStream.getVideoTracks()[0];
    const audio = this.screenStream.getAudioTracks()[0] ?? null;
    const transceiver = await peer.setTrack('screenVideo', video, this.msid.screen);
    if (transceiver) {
      const codec = CODECS.find((c) => c.id === screenCodecFor(settings));
      if (codec) preferCodec(transceiver, codec.mime);
    }
    if (audio) await peer.setTrack('screenAudio', audio, this.msid.screen);
    this.applyEncodings(peer);
  }

  /** Aplica bitrate/FPS nos envios (repetido a cada renegociação). */
  private applyEncodings(peer: Peer) {
    const { settings } = getV();
    const preset = screenPresetFor(settings);
    // Via TURN cada byte conta na cota: envia uma versão mais leve só para essa pessoa.
    const save = peer.relayed && settings.turnSaver;
    if (peer.isSending('screenVideo')) {
      const height = this.screenStream?.getVideoTracks()[0]?.getSettings().height ?? 0;
      // quem assiste escolheu 720p/480p: só ela recebe menor (cada pessoa tem o próprio envio aqui)
      const want = this.peerWant.get(peer.id);
      const wantH = want === '720' || want === '480' ? Number(want) : 0;
      const lightH = this.lightLevel ? (this.lightLevel >= 2 ? 540 : 720) : 0;
      const capH = [wantH, lightH].filter(Boolean).reduce((a, b) => Math.min(a, b), Infinity);
      const capBitrate = wantH ? (wantH >= 720 ? (preset.fps >= 50 ? 4_000_000 : 2_500_000) : preset.fps >= 50 ? 2_000_000 : 1_200_000) : Infinity;
      void peer.setEncoding('screenVideo', save
        ? {
            maxBitrate: Math.min(TURN_LIMITS.screen.maxBitrate, effectiveBitrate(settings)),
            maxFramerate: Math.min(TURN_LIMITS.screen.maxFramerate, preset.fps),
            scaleDown: height > TURN_LIMITS.screen.maxHeight ? height / TURN_LIMITS.screen.maxHeight : 1,
            degradation: 'balanced',
          }
        : this.lightLevel || wantH
          ? {
              // versão leve (modo desempenho) ou qualidade menor escolhida por quem assiste: menos pixels, mesmo FPS
              maxBitrate: Math.min(effectiveBitrate(settings), this.lightLevel ? (this.lightLevel >= 2 ? 3_000_000 : 5_000_000) : Infinity, capBitrate),
              maxFramerate: preset.fps,
              scaleDown: height > capH ? height / capH : 1,
              degradation: 'maintain-framerate',
              codecMime: CODECS.find((c) => c.id === screenCodecFor(settings))?.mime,
            }
          : {
              maxBitrate: effectiveBitrate(settings),
              maxFramerate: preset.fps,
              degradation: settings.contentType === 'motion' ? 'maintain-framerate' : 'maintain-resolution',
              codecMime: CODECS.find((c) => c.id === screenCodecFor(settings))?.mime,
            });
    }
    if (peer.isSending('screenAudio')) void peer.setEncoding('screenAudio', { maxBitrate: save ? 64_000 : 128_000 });
    // microfone na qualidade escolhida para o canal (via TURN, no máximo 64 kbps para poupar a cota)
    if (peer.isSending('mic')) void peer.setEncoding('mic', { maxBitrate: Math.min(this.opusKbps, save ? 64 : 510) * 1000 });
    if (peer.isSending('camera')) {
      void peer.setEncoding('camera', save ? TURN_LIMITS.camera : { maxBitrate: CAMERA_BITRATE, maxFramerate: 30 });
    }
  }

  /**
   * Estatísticas do envio da minha tela: pega o espectador com pior FPS (o gargalo).
   * Retorna null se ninguém está assistindo.
   */
  async screenSendStats(): Promise<SendStats | null> {
    const t = this.turboSendStats;
    if (t) {
      // o pior espectador é o gargalo; zero medido ganha de "não informou" (que fica de fora, mas NÃO vira zero)
      const shown = minMeasured(t.viewers.map((v) => v.shownFps));
      const sentFps = minMeasured(t.viewers.map((v) => v.fps));
      const netDrops = t.viewers.reduce((a, v) => a + v.netDrops, 0);
      const limit = classifyLimit({
        targetFps: t.configuredFps,
        captureFps: t.captureFps,
        encodeFps: t.encodeFps,
        sentFps,
        viewerShownFps: shown,
        encoderDrops: t.dropped.encoderBusy,
        netDrops,
      });
      return {
        captureFps: t.captureFps,
        fps: t.encodeFps,
        width: t.width,
        height: t.height,
        codec: t.codec,
        hardware: t.hardware,
        limitedBy: limit.where === 'encoder' ? 'cpu' : limit.where === 'transport' ? 'bandwidth' : 'none',
        limit,
        bytes: 0,
        ts: Date.now(),
        turbo: true,
        encodeMs: t.encoderLatencyMs,
        mbps: t.viewers.reduce((a, v) => Math.max(a, v.mbps), 0),
        viewerFps: shown,
        raw: t,
      };
    }
    let worst: SendStats | null = null;
    for (const id of this.screenWatchers) {
      const report = await this.peers.get(id)?.screenSendStats();
      if (!report) continue;
      const s: SendStats = { captureFps: null, fps: null, width: null, height: null, codec: '', hardware: null, limitedBy: 'none', limit: { where: 'unknown', evidence: '' }, bytes: 0, ts: 0 };
      report.forEach((r: any) => {
        if (r.type === 'media-source' && r.kind === 'video' && isNum(r.framesPerSecond)) s.captureFps = r.framesPerSecond;
        if (r.type === 'outbound-rtp' && r.kind === 'video') {
          if (isNum(r.framesPerSecond)) s.fps = Math.max(s.fps ?? 0, r.framesPerSecond);
          if (isNum(r.frameWidth)) s.width = Math.max(s.width ?? 0, r.frameWidth);
          if (isNum(r.frameHeight)) s.height = Math.max(s.height ?? 0, r.frameHeight);
          s.codec = r.codecId ? (report.get(r.codecId)?.mimeType ?? '').replace('video/', '') : s.codec;
          if (typeof r.powerEfficientEncoder === 'boolean') {
            s.hardware = r.powerEfficientEncoder;
            s.powerEfficient = r.powerEfficientEncoder;
          }
          if (typeof r.encoderImplementation === 'string' && /^[A-Za-z0-9_ ./()-]{1,80}$/.test(r.encoderImplementation)) s.encoderImpl = r.encoderImplementation;
          if (r.qualityLimitationReason) s.limitedBy = r.qualityLimitationReason;
          s.bytes += r.bytesSent ?? 0;
          s.ts = r.timestamp;
        }
      });
      // o navegador informou o motivo da limitação (WebRTC): vale como evidência; senão, as contas de sempre
      s.limit =
        s.limitedBy === 'cpu'
          ? { where: 'encoder', evidence: 'o navegador informou limitação por processador (WebRTC)' }
          : s.limitedBy === 'bandwidth'
            ? { where: 'transport', evidence: 'o navegador informou limitação por banda (WebRTC)' }
            : classifyLimit({ targetFps: this.turboTarget().fps, captureFps: s.captureFps, encodeFps: s.fps, sentFps: s.fps, viewerShownFps: null, encoderDrops: null, netDrops: null });
      if (!worst || (s.fps ?? Infinity) < (worst.fps ?? Infinity)) worst = s;
    }
    return worst;
  }

  /** Quantas pessoas estão assistindo a minha tela agora. */
  screenViewerCount() {
    return this.turbo?.active ? (this.turboStats?.viewers.length ?? 0) : this.screenWatchers.size;
  }

  /** Quantas pessoas estão recebendo minha tela via TURN agora. */
  relayedWatchers() {
    return [...this.screenWatchers].filter((id) => this.peers.get(id)?.relayed).length;
  }

  /** qualidade que cada pessoa escolheu para assistir a minha tela (socketId -> qualidade) */
  private peerWant = new Map<string, StreamQuality>();

  /** Quem assiste trocou a qualidade: turbo troca de versão; no modo normal, muda o envio só para ela. */
  private qualityTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private onQualityRequest(socketId: string, q: StreamQuality) {
    this.peerWant.set(socketId, q);
    // no máximo uma troca por segundo por pessoa: ninguém consegue fazer o meu PC abrir e fechar
    // codificadores sem parar trocando de qualidade (vale a última escolha)
    if (this.qualityTimers.has(socketId)) return;
    const apply = () => {
      const want = this.peerWant.get(socketId) ?? 'auto';
      if (this.turbo?.has(socketId)) this.turbo.setWant(socketId, want);
      else {
        const peer = this.peers.get(socketId);
        if (peer) this.applyEncodings(peer);
      }
    };
    apply();
    this.qualityTimers.set(
      socketId,
      setTimeout(() => {
        this.qualityTimers.delete(socketId);
        // mudou de novo durante a espera: aplica a última
        if ((this.peerWant.get(socketId) ?? 'auto') !== q) apply();
      }, 1000),
    );
  }

  /** Esta pessoa pode assistir a minha tela? (o servidor confere antes; aqui é a última palavra) */
  private canWatchMe(userId: string) {
    const a = getV().settings.screenAudience ?? { mode: 'all', userIds: [] };
    if (a.mode === 'all' || userId === useApp.getState().me?.id) return true;
    if (a.mode === 'only') return a.userIds.includes(userId);
    if (a.mode === 'except') return !a.userIds.includes(userId);
    return useApp.getState().friends.some((f) => f.user.id === userId && f.status === 'friend');
  }

  /** Conta ao servidor quem pode assistir a minha tela. */
  private sendAudience() {
    if (getV().status === 'idle') return;
    getSocket()?.emit('screen:audience', getV().settings.screenAudience ?? { mode: 'all', userIds: [] });
  }

  /** Muda quem pode assistir: vale na hora (quem saiu da lista para de receber a imagem). */
  setScreenAudience(a: ScreenAudience) {
    updateSettings({ screenAudience: { mode: a.mode, userIds: [...new Set(a.userIds)].slice(0, 100) } });
    this.sendAudience();
    for (const id of [...this.screenWatchers]) {
      const p = this.peers.get(id);
      if (p && !this.canWatchMe(p.userId)) {
        this.dbg(`audiência: ${id.slice(0, 6)} não pode mais assistir`);
        this.onWatchRequest(id, false);
      }
    }
  }

  private onWatchRequest(socketId: string, on: boolean, decoders?: string[], quality?: StreamQuality, sfu?: boolean, turboOff?: 'disabled' | 'unsupported' | 'unstable') {
    const peer = this.peers.get(socketId);
    if (!peer) return;
    if (quality) this.peerWant.set(socketId, quality);
    if (on && !this.canWatchMe(peer.userId)) {
      this.dbg(`pedido para assistir de ${socketId.slice(0, 6)} recusado (fora de quem pode assistir)`);
      return;
    }
    // o que a pessoa aceita vale para ESTE pedido: reavaliado a cada pedido e a cada transmissão nova
    if (on) this.watchCaps.set(socketId, { decoders: decoders ?? [], ...(turboOff ? { turboOff } : {}) });
    else this.watchCaps.delete(socketId);
    if (sfu) this.sfuCapable.add(socketId);
    else this.sfuCapable.delete(socketId);
    // laboratório 'sfu': quem assiste puxa do servidor de mídia (nada sai direto do meu PC para essa pessoa)
    if (on && sfu && this.sfuPub) {
      this.screenWatchers.add(socketId);
      this.sendSfuTo(peer);
      return;
    }
    if (!on) this.sfuWatchers.delete(socketId);
    if (on) {
      this.screenWatchers.add(socketId);
      this.tev('watch-request', socketId, { decoders: decoders?.length ?? 0, turboOff: turboOff ?? null, relayed: peer.relayed, streaming: !!this.screenStream });
      this.routeViewer(peer);
    } else {
      this.screenWatchers.delete(socketId);
      this.cancelPending(socketId, 'viewer-left');
      this.turbo?.removeViewer(socketId, 'viewer-left');
      this.transport.delete(socketId);
      this.tev('watch-stop', socketId);
      void peer.setTrack('screenVideo', null, this.msid.screen);
      void peer.setTrack('screenAudio', null, this.msid.screen);
    }
  }

  // ---------------- assistir transmissões ----------------

  watch(socketId: string, on: boolean) {
    void this.audioCtx?.resume();
    setV((s) => {
      const watching = { ...s.watching };
      if (on) watching[socketId] = true;
      else delete watching[socketId];
      if (!on) this.sfuFailed.delete(socketId);
      return { watching, focus: on ? `${socketId}:screen` : s.focus === `${socketId}:screen` ? null : s.focus };
    });
    if (!on) this.forgetWatch(socketId);
    this.sendWatch(socketId, on);
  }

  /** Quem assiste: escolhe a qualidade da transmissão de alguém (só para si). */
  setStreamQuality(socketId: string, q: StreamQuality) {
    void this.sfuViews.get(socketId)?.setQuality(q);
    setV((s) => {
      const streamHint = { ...s.streamHint };
      delete streamHint[socketId];
      return { streamQuality: { ...s.streamQuality, [socketId]: q }, streamHint };
    });
    getSocket()?.emit('rtc:signal', { to: socketId, data: { type: 'quality', q } satisfies RtcSignal });
  }

  /** Quem assiste: ignora a sugestão de baixar a qualidade desta transmissão. */
  dismissStreamHint(socketId: string) {
    setV((s) => {
      const streamHint = { ...s.streamHint };
      delete streamHint[socketId];
      return { streamHint };
    });
  }

  private sendWatch(socketId: string, on: boolean, turbo = true, sfu = true) {
    const quality = getV().streamQuality[socketId];
    if (!on) this.closeSfuView(socketId);
    const settingOff = getV().settings.turbo === false;
    const apis = turboCanReceive();
    // por que NÃO peço o turbo (o transmissor registra o motivo exato do fallback)
    const turboOff: 'disabled' | 'unsupported' | 'unstable' | undefined = !on ? undefined : !turbo ? 'unstable' : settingOff ? 'disabled' : !apis ? 'unsupported' : undefined;
    const send = (decoders?: string[], viaSfu = false) => {
      this.tev('watch-sent', socketId, { on, decoders: decoders?.length ?? 0, turboOff: turboOff ?? null, sfu: viaSfu, settingOn: !settingOff, apisAvailable: apis });
      getSocket()?.emit('rtc:signal', {
        to: socketId,
        data: { type: 'watch', on, ...(decoders?.length ? { decoders } : {}), ...(on && quality ? { quality } : {}), ...(viaSfu ? { sfu: true } : {}), ...(turboOff ? { turboOff } : {}) } satisfies RtcSignal,
      });
    };
    // aceito o servidor de mídia (se estiver ligado) e a transmissão turbo (se este aparelho decodifica)
    const withSfu = (decoders?: string[]) =>
      on && sfu && !this.sfuFailed.has(socketId) ? void sfuAvailable().then((ok) => send(decoders, ok), () => send(decoders)) : send(decoders);
    if (on && !turboOff) {
      if (!this.turboRecv.has(socketId)) this.setRecvState(socketId, 'negotiating');
      void decodableCodecs().then(withSfu, () => withSfu());
    } else {
      if (on && turboOff !== 'unstable') this.setRecvState(socketId, 'fallback', turboOff === 'disabled' ? 'viewer-disabled' : 'viewer-unsupported');
      withSfu();
    }
  }

  // ---------------- servidor de mídia (laboratório 'sfu', etapa 3) ----------------

  private sfuPub: SfuPublisher | null = null;
  /** quem assiste a minha tela pelo servidor de mídia */
  private sfuWatchers = new Set<string>();
  /** quem disse que consegue assistir pelo servidor de mídia */
  private sfuCapable = new Set<string>();
  /** transmissões que estou assistindo pelo servidor de mídia */
  private sfuViews = new Map<string, SfuViewer>();
  /** transmissões em que o servidor de mídia falhou para mim (fico no direto até parar de assistir) */
  private sfuFailed = new Set<string>();
  private sfuBytesSeen = 0;
  /** pedidos ao servidor de mídia em andamento (quem transmite → sessão) */
  private sfuPending = new Map<string, string>();

  private async startSfu(stream: MediaStream) {
    if (!labOn('sfu') || !(await sfuAvailable())) return;
    const video = stream.getVideoTracks()[0];
    if (!video) return;
    const s = getV().settings;
    const preset = screenPresetFor(s);
    try {
      const pub = await SfuPublisher.start(video, stream.getAudioTracks()[0] ?? null, { fps: preset.fps, bitrate: effectiveBitrate(s), codec: screenCodecFor(s) }, (m) => this.dbg(m));
      if (this.screenStream !== stream) return pub.close(); // parou de transmitir enquanto conectava
      this.sfuPub = pub;
      pub.pc.addEventListener('connectionstatechange', () => {
        if (this.sfuPub === pub && (pub.pc.connectionState === 'failed' || pub.pc.connectionState === 'closed')) {
          this.dbg('sfu: conexão caiu; quem assiste volta para o direto');
          this.stopSfu();
        }
      });
      // quem já assistia e aceita o servidor de mídia passa para ele
      for (const id of this.screenWatchers) {
        const p = this.peers.get(id);
        if (p && this.sfuCapable.has(id)) this.sendSfuTo(p);
      }
    } catch (err) {
      this.dbg(`sfu: não deu para publicar (${(err as Error).message}); segue no direto`);
    }
  }

  private sendSfuTo(peer: Peer) {
    if (!this.sfuPub) return;
    this.sfuWatchers.add(peer.id);
    this.cancelPending(peer.id, 'fallback');
    this.turbo?.removeViewer(peer.id, 'fallback');
    this.setTransport(peer.id, 'active', 'sfu');
    void peer.setTrack('screenVideo', null, this.msid.screen);
    void peer.setTrack('screenAudio', null, this.msid.screen);
    getSocket()?.emit('rtc:signal', { to: peer.id, data: { type: 'sfu', info: this.sfuPub.info } satisfies RtcSignal });
  }

  private stopSfu() {
    const pub = this.sfuPub;
    this.sfuPub = null;
    if (!pub) return;
    pub.close();
    // quem assistia por ele volta para o direto (se eu ainda estiver transmitindo)
    for (const id of [...this.sfuWatchers]) {
      this.sfuWatchers.delete(id);
      getSocket()?.emit('rtc:signal', { to: id, data: { type: 'sfu', info: null } satisfies RtcSignal });
    }
  }

  /** quem assiste: chegou onde puxar a tela (ou null: voltar para o direto) */
  private async onSfuInfo(socketId: string, info: SfuInfo | null) {
    // a mesma transmissão já está chegando (pedido repetido): não puxa duas vezes
    if (info && (this.sfuPending.get(socketId) === info.sessionId || this.sfuViews.get(socketId)?.remote.sessionId === info.sessionId)) return;
    this.closeSfuView(socketId);
    if (!getV().watching[socketId]) return;
    if (!info) {
      this.sendWatch(socketId, true, true, false);
      return;
    }
    this.sfuPending.set(socketId, info.sessionId);
    try {
      const view = await SfuViewer.pull(info, getV().streamQuality[socketId] ?? 'auto', (m) => this.dbg(`[${socketId.slice(0, 6)}] ${m}`)).finally(() => {
        if (this.sfuPending.get(socketId) === info.sessionId) this.sfuPending.delete(socketId);
      });
      if (!getV().watching[socketId] || !this.peers.has(socketId) || this.sfuViews.has(socketId)) return view.close();
      this.sfuViews.set(socketId, view);
      this.patchRemote(socketId, (r) => ({ screen: view.stream, v: r.v + 1 }));
      view.pc.addEventListener('connectionstatechange', () => {
        if (this.sfuViews.get(socketId) === view && (view.pc.connectionState === 'failed' || view.pc.connectionState === 'closed')) {
          this.closeSfuView(socketId);
          this.sfuFailed.add(socketId);
          if (getV().watching[socketId]) this.sendWatch(socketId, true, true, false);
        }
      });
    } catch (err) {
      this.dbg(`[${socketId.slice(0, 6)}] sfu: não deu para assistir (${(err as Error).message}); pedindo pelo direto`);
      this.sfuFailed.add(socketId);
      if (getV().watching[socketId]) this.sendWatch(socketId, true, true, false);
    }
  }

  private closeSfuView(socketId: string) {
    const view = this.sfuViews.get(socketId);
    if (!view) return;
    this.sfuViews.delete(socketId);
    view.close();
    this.patchRemote(socketId, (r) => (r.screen === view.stream ? { screen: undefined, v: r.v + 1 } : {}));
  }

  /** diagnóstico e painel de saúde: FPS da transmissão que assisto pelo servidor de mídia */
  async sfuRecvStats(socketId: string) {
    return (await this.sfuViews.get(socketId)?.stats()) ?? null;
  }

  /** MB recebidos pelo servidor de mídia desde a última pergunta (franquia da Cloudflare) */
  async sfuMbSinceLast() {
    let total = 0;
    for (const v of this.sfuViews.values()) total += (await v.stats()).bytes;
    const d = Math.max(0, total - this.sfuBytesSeen);
    this.sfuBytesSeen = total;
    return d / 1e6;
  }

  /** quem transmite: estou publicando no servidor de mídia? (e as qualidades) */
  async sfuSendStats() {
    return this.sfuPub ? { watchers: this.sfuWatchers.size, ...(await this.sfuPub.stats()) } : null;
  }

  /** Diagnóstico: nível do áudio recebido de cada participante (0..1, via getStats). */
  async inboundAudioLevels(): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const [id, p] of this.peers) {
      const report = await p.pc.getStats();
      report.forEach((r: any) => {
        if (r.type === 'inbound-rtp' && r.kind === 'audio') out[id] = Math.max(out[id] ?? 0, r.audioLevel ?? 0);
      });
    }
    return out;
  }

  /**
   * Segurança de cada conexão da chamada: estado, se passa pelo TURN, a cifra em uso e um CÓDIGO DE
   * SEGURANÇA calculado das impressões digitais dos certificados DTLS dos dois lados. As duas pessoas
   * veem o mesmo código; se alguém estivesse no meio interceptando (até o próprio servidor), os
   * códigos seriam diferentes. É a mesma ideia do "número de segurança" de apps como o Signal.
   */
  async securityInfo(): Promise<Record<string, CallSecurity>> {
    const out: Record<string, CallSecurity> = {};
    for (const [id, p] of this.peers) {
      const info: CallSecurity = { state: p.pc.connectionState, relayed: !!useVoice.getState().remotes[id]?.relayed, code: null, cipher: null, dtls: null };
      try {
        const report = await p.pc.getStats();
        const byId = new Map<string, any>(); // eslint-disable-line @typescript-eslint/no-explicit-any
        report.forEach((r: any) => byId.set(r.id, r)); // eslint-disable-line @typescript-eslint/no-explicit-any
        const transport = [...byId.values()].find((r) => r.type === 'transport' && r.localCertificateId && r.remoteCertificateId);
        if (transport) {
          info.dtls = transport.dtlsState ?? null;
          const version = ({ FEFF: 'DTLS 1.0', FEFD: 'DTLS 1.2', FEFC: 'DTLS 1.3' } as Record<string, string>)[String(transport.tlsVersion).toUpperCase()] ?? transport.tlsVersion;
          info.cipher = [version, transport.srtpCipher].filter(Boolean).join(' · ') || null;
          const local = byId.get(transport.localCertificateId)?.fingerprint as string | undefined;
          const remote = byId.get(transport.remoteCertificateId)?.fingerprint as string | undefined;
          if (local && remote) info.code = await safetyCode(local, remote);
          const pair = byId.get(transport.selectedCandidatePairId);
          if (pair) {
            const lc = byId.get(pair.localCandidateId);
            const rc = byId.get(pair.remoteCandidateId);
            info.relayed = lc?.candidateType === 'relay' || rc?.candidateType === 'relay';
          }
        }
      } catch {
        /* sem estatísticas ainda */
      }
      out[id] = info;
    }
    return out;
  }

  async screenStats(socketId: string) {
    return this.peers.get(socketId)?.screenStats() ?? null;
  }

  /** Reaplica bitrate quando o usuário muda a qualidade durante a transmissão. */
  refreshEncodings() {
    for (const p of this.peers.values()) this.applyEncodings(p);
  }

  // ---------------- diagnóstico da call ----------------

  /** Conexões abertas agora (para o "Relatar problema da call"). */
  diagnosticPeers() {
    return [...this.peers.values()].map((p) => ({ socketId: p.id, userId: p.userId, pc: p.pc, relayed: p.relayed }));
  }

  /** Estado interno da transmissão (modo leve, turbo). */
  get streamInfo() {
    return {
      lightLevel: this.lightLevel,
      lightReason: this.lightReason,
      turbo: !!this.turbo,
      turboViewers: this.turbo?.active ? (this.turboStats?.viewers.length ?? 0) : 0,
      target: this.screenStream ? this.turboTarget() : null,
      watchingTurbo: [...this.turboRecv.keys()],
    };
  }

  get uploadPeers() {
    return this.screenWatchers.size;
  }

  // ---------------- indicador de quem está falando ----------------

  private monitor(id: string, stream: MediaStream) {
    if (!this.audioCtx) return;
    const existing = this.meters.get(id);
    if (existing?.stream === stream) return;
    existing?.source.disconnect();
    try {
      const source = this.audioCtx.createMediaStreamSource(stream);
      const analyser = this.audioCtx.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser);
      this.meters.set(id, { stream, source, analyser, data: new Float32Array(analyser.fftSize), lastLoud: 0 });
    } catch (err) {
      console.warn('medidor de áudio falhou', err);
    }
  }

  private startMeters() {
    if (this.meterTimer) return;
    this.meterTimer = setInterval(() => {
      const now = performance.now();
      const current = getV().speaking;
      let changed = false;
      const next: Record<string, boolean> = {};
      for (const [id, m] of this.meters) {
        m.analyser.getFloatTimeDomainData(m.data);
        let sum = 0;
        for (const x of m.data) sum += x * x;
        const rms = Math.sqrt(sum / m.data.length);
        let speaking: boolean;
        if (id === 'me') {
          speaking = this.meterSelf(rms, now);
        } else {
          if (rms > SPEAKING_THRESHOLD) m.lastLoud = now;
          speaking = now - m.lastLoud < 300;
        }
        next[id] = speaking;
        if (!!current[id] !== speaking) changed = true;
      }
      if (changed) setV({ speaking: next });
    }, 50);
  }

  /** Mede o próprio microfone: alimenta o medidor, a ativação por voz e o indicador de fala. */
  private meterSelf(rms: number, now: number): boolean {
    const { settings, micLevelDb } = getV();
    const db = rms > 0 ? Math.max(-100, 20 * Math.log10(rms)) : -100;
    if (Math.abs(db - micLevelDb) >= 1.5) setV({ micLevelDb: Math.round(db) });
    const threshold = settings.inputMode === 'voice' ? settings.vadThresholdDb : -50;
    if (db > threshold) this.meLastLoud = now;
    // segura aberto por 400 ms para não cortar o fim das palavras
    const loud = now - this.meLastLoud < 400;
    if (settings.inputMode === 'voice' && loud !== this.vadOpen) {
      this.vadOpen = loud;
      this.updateGate();
    }
    return !!this.micTrack?.enabled && loud;
  }
}

export const voice = new VoiceEngine();
// acesso para diagnóstico no console do navegador (e para os testes automáticos)
(globalThis as { __resenhaVoice?: VoiceEngine }).__resenhaVoice = voice;
export type { SenderSlot };
