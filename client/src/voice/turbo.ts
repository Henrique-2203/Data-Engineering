/**
 * Transmissão turbo: o vídeo da tela é codificado UMA vez (WebCodecs, pela placa de vídeo quando dá)
 * e os mesmos pacotes vão para cada pessoa assistindo por um canal de dados direto (RTCDataChannel).
 *
 * Por que é mais estável que mandar a tela como faixa de vídeo do WebRTC:
 *  - no WebRTC cada espectador ganha um codificador próprio (3 amigos = 3 codificações no seu PC);
 *  - o controle interno do WebRTC derruba o FPS sozinho quando acha que o processador está ocupado;
 *  - aqui NÓS decidimos o ritmo: sob pressão a resolução cai, o FPS não; e quem tem internet mais
 *    lenta perde quadros só para ele, sem piorar a transmissão de todo mundo.
 * Quem não suporta (navegador antigo, Firefox/Safari transmitindo) usa a transmissão normal do WebRTC.
 */

import type { StreamQuality } from '../../../shared/types';

export const TURBO_LABEL = 'resenha-screen';

/** ordem de preferência: H.264 (placa de vídeo em quase todo PC), depois VP9/VP8 */
const CODECS = ['avc1.64002A', 'avc1.4D402A', 'avc1.42E02A', 'vp09.00.41.08', 'vp8'];
const PART = 60_000; // tamanho de cada pedaço enviado (o limite do canal é 256 KB)
const HEADER = 20;
const HIGH_WATER = 1_500_000; // fila de envio acima disso: a internet desse espectador não está dando conta
/** laboratório (camadas temporais): acima disso, quem assiste deixa de receber os quadros "extras" e cai para metade do FPS, sem travar */
const SOFT_WATER = 500_000;

/** teste de laboratório: simula a internet de quem assiste (n = ordem em que entrou → kbps). Só nos testes automáticos. */
function simulatedKbps(n: number): number {
  try {
    const m = JSON.parse(localStorage.getItem('resenha.lab.netKbps') || '{}') as Record<string, number>;
    return Number(m[String(n)]) || 0;
  } catch {
    return 0;
  }
}

type Log = (msg: string) => void;

/** Motivos pelos quais o turbo não pôde ser usado para alguém (vão para o diagnóstico; nunca contêm dados pessoais). */
import { histAdd, histToSparse, newHist } from './limits';

export type TurboFailReason = 'stopped' | 'no-common-codec' | 'encoder-unsupported' | 'codec-mismatch';
export type AddViewerResult = { ok: true; codec: string; hardware: boolean | null } | { ok: false; reason: TurboFailReason };
/** Por que um canal turbo foi fechado de propósito (o espectador não conta isso como queda). */
export type ByeReason = 'stopped' | 'restart' | 'fallback' | 'viewer-left' | 'renegotiate' | 'removed';
export type TurboEventDetail = Record<string, string | number | boolean | null>;
/** Texto de erro curto e sem endereços (erros do navegador não trazem IP, mas por garantia). */
export const shortErr = (e: unknown) => String((e as { message?: string })?.message ?? e).replace(/\b\d{1,3}(\.\d{1,3}){3}\b/g, '[ip]').slice(0, 120);

declare global {
  // APIs do Chrome/Edge/Electron que ainda não estão nos tipos do TypeScript
  class MediaStreamTrackProcessor<T = VideoFrame> {
    constructor(init: { track: MediaStreamTrack; maxBufferSize?: number });
    readonly readable: ReadableStream<T>;
  }
  class MediaStreamTrackGenerator extends MediaStreamTrack {
    constructor(init: { kind: 'video' | 'audio' });
    readonly writable: WritableStream<VideoFrame>;
  }
}

export const turboCanSend = () =>
  typeof window !== 'undefined' && 'MediaStreamTrackProcessor' in window && 'VideoEncoder' in window && 'VideoFrame' in window;
export const turboCanReceive = () => typeof window !== 'undefined' && 'VideoDecoder' in window && 'EncodedVideoChunk' in window;

let decodable: Promise<string[]> | null = null;
/** Codecs que este aparelho consegue decodificar (vai junto do pedido para assistir). */
export function decodableCodecs(): Promise<string[]> {
  if (!turboCanReceive()) return Promise.resolve([]);
  decodable ??= (async () => {
    const out: string[] = [];
    for (const codec of CODECS) {
      try {
        if ((await VideoDecoder.isConfigSupported({ codec, codedWidth: 1920, codedHeight: 1080 })).supported) out.push(codec);
      } catch {
        /* não suportado */
      }
    }
    return out;
  })();
  return decodable;
}

const codecName = (c: string) => (c.startsWith('avc1') ? 'H.264' : c.startsWith('vp09') ? 'VP9' : c.toUpperCase());
const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

// ======================================================================
// Quem transmite
// ======================================================================

/**
 * Qualidade que cada pessoa escolhe para assistir. 'auto' (padrão): o Resenha desce para 720p/480p
 * quando a internet DELA não dá conta e sobe de novo quando melhora. As versões menores só são
 * codificadas enquanto alguém está nelas (e são as primeiras a parar se o PC de quem transmite apertar).
 */
export type { StreamQuality };
export const QUALITY_HEIGHTS = [720, 480] as const;

/** bitrate de cada versão menor (nunca acima do da transmissão original) */
const layerBitrate = (h: number, fps: number, max: number) => Math.min(max, h >= 720 ? (fps >= 50 ? 4_000_000 : 2_500_000) : fps >= 50 ? 2_000_000 : 1_200_000);

interface Layer {
  h: number;
  encoder: VideoEncoder;
  config: VideoEncoderConfig;
  forceKey: boolean;
  frameNo: number;
  lastKeyReq: number;
}

interface Viewer {
  id: string;
  dc: RTCDataChannel;
  /** o que a pessoa escolheu */
  want: StreamQuality;
  /** no automático: a altura que o Resenha escolheu (0 = original) */
  autoH: number;
  /** versão que ela está recebendo agora (0 = original) */
  layerH: number;
  /** segundos seguidos com problema / sem problema (para o automático e a sugestão) */
  bad: number;
  good: number;
  /** quanto esperar (s) sem problema antes de tentar subir a qualidade de novo */
  upWait: number;
  lastUp: number;
  lastHint: number;
  /** quadros pulados porque a fila de envio dela encheu (internet dela) neste segundo */
  netSkips: number;
  /** perdeu quadros por fila cheia: só volta a receber no próximo quadro-chave */
  waitKey: boolean;
  needCfg: boolean;
  sentFrames: number;
  skipped: number;
  bytes: number;
  /** FPS que ele está conseguindo mostrar (ele avisa a cada segundo). null = ainda não informou (NÃO é zero) */
  shownFps: number | null;
  /** quadros pulados neste intervalo porque a fila de envio dele encheu (zerado a cada leitura) */
  netDrops: number;
  /** laboratório: quadros "extras" (camada temporal 1) que ele deixou de receber para não travar */
  tlDrops: number;
  /** a própria pessoa avisou ("bye") que está saindo: o fechamento do canal não é queda */
  left: boolean;
  /** teste de laboratório: internet simulada (kbps) e a fila simulada */
  simKbps: number;
  simQ: number;
  simAt: number;
}

export interface TurboSendStats {
  captureFps: number;
  encodeFps: number;
  width: number;
  height: number;
  codec: string;
  /** o navegador não diz se é placa de vídeo; o que importa é o tempo por quadro (encodeMs) */
  hardware: boolean | null;
  /** igual a encoderLatencyMs (nome antigo, mantido); 0 quando nenhum quadro saiu */
  encodeMs: number;
  /** quadros que o codificador não conseguiu acompanhar (por segundo) */
  encoderDrops: number;
  /** quando a amostra foi tirada (ms desde a época) */
  at: number;
  /** intervalos individuais entre os quadros que a captura entregou neste intervalo, em baldes de 1 ms ([[ms, quantidade], ...]) */
  captureIntervalHist: [number, number][];
  /** intervalos entre a CHEGADA dos quadros ao JavaScript (relógio local), em baldes de 1 ms */
  captureArrivalHist: [number, number][];
  /** tempo esperando o próximo quadro da captura e tempo tratando cada quadro (inclui entregar ao codificador) antes de voltar a ler; null = nenhum quadro */
  readWaitMs: { avg: number; max: number } | null;
  loopProcMs: { avg: number; max: number } | null;
  /** tamanho e origem da captura (resolução da faixa, antes de qualquer redução) */
  srcWidth: number;
  srcHeight: number;
  /** FPS que o Resenha configurou no codificador (para comparar com o medido) */
  configuredFps: number;
  /** tamanho da fila do codificador agora e o maior valor no intervalo (null = não medido) */
  encodeQueue: number | null;
  encodeQueueMax: number | null;
  /** quadros descartados por segundo, com o motivo */
  dropped: { encoderBusy: number; layerBusy: number };
  /** latência entre entrada e saída do codificador (NÃO é só o tempo de processamento); null = nenhum quadro saiu no intervalo */
  encoderLatencyMs: number | null;
  viewers: {
    id: string;
    fps: number;
    /** FPS que a pessoa conseguiu mostrar; null = ainda não informou */
    shownFps: number | null;
    skipped: number;
    /** quadros pulados por fila de envio cheia no intervalo */
    netDrops: number;
    /** bytes na fila do canal dessa pessoa (RTCDataChannel.bufferedAmount) */
    buffered: number;
    mbps: number;
    height: number;
    want: StreamQuality;
    tlDrops?: number;
  }[];
  /** laboratório: o codificador está com camadas temporais (L1T2)? */
  temporal?: boolean;
  /** versões menores sendo codificadas agora (alturas) */
  layers: number[];
}

export class TurboSender {
  private viewers = new Map<string, Viewer>();
  private encoder: VideoEncoder | null = null;
  private config: VideoEncoderConfig | null = null;
  /** pedimos a placa de vídeo ("prefer-hardware")? O navegador pode cair no software sem avisar. */
  private hardware: boolean | null = null;
  private reader: ReadableStreamDefaultReader<VideoFrame> | null = null;
  private stopped = false;
  private lastTs = -Infinity;
  private frameNo = 0;
  private seq = 0;
  private forceKey = true;
  private lastKeyReq = 0;
  private srcW = 0;
  private srcH = 0;
  /** alvo atual (muda com o modo leve) */
  private target: { fps: number; bitrate: number; maxHeight: number };
  // contadores para as estatísticas (zerados a cada leitura)
  private counters = { captured: 0, encoded: 0, encoderDrops: 0, layerDrops: 0, encodeMsSum: 0, queueMax: 0, hist: newHist(), arrival: newHist(), waitSum: 0, waitMax: 0, procSum: 0, procMax: 0, at: performance.now() };
  private lastStats: TurboSendStats | null = null;
  /** carimbo (µs) do último quadro entregue pela captura, para medir o intervalo entre quadros */
  private lastRawTs: number | null = null;
  /** chegada (relógio local) do último quadro ao JavaScript */
  private lastArrival: number | null = null;
  /** quando cada quadro entrou no codificador (para medir o tempo de codificação) */
  private inFlight = new Map<number, number>();
  /** versões menores (720p/480p), só enquanto alguém assiste nelas */
  private layers = new Map<number, Layer>();
  /** laboratório "FPS mais fixo": o codificador conseguiu camadas temporais (L1T2)? */
  private temporal = false;
  private joined = 0;
  /** abertura do codificador em andamento (compartilhada entre espectadores que chegam juntos) */
  private opening: Promise<{ ok: true } | { ok: false; reason: TurboFailReason }> | null = null;

  constructor(
    private track: MediaStreamTrack,
    target: { fps: number; bitrate: number; maxHeight: number },
    private log: Log = () => {},
    /** laboratório: camadas temporais + bitrate constante (só aparelhos da equipe, nunca para usuários) */
    private lab = false,
  ) {
    this.target = target;
    void this.pump();
  }

  get active() {
    return this.viewers.size > 0;
  }

  /** Começa a mandar para esta pessoa. Retorna o motivo se ela não consegue decodificar o que estamos codificando. */
  async addViewer(id: string, dc: RTCDataChannel, decoders: string[], want: StreamQuality = 'auto'): Promise<AddViewerResult> {
    if (this.stopped) return { ok: false, reason: 'stopped' };
    if (!this.encoder) {
      // vários espectadores abrindo ao mesmo tempo dividem UMA abertura (antes cada um abria um codificador e um vazava)
      this.opening ??= this.openEncoder(decoders).finally(() => (this.opening = null));
      const r = await this.opening;
      if (!r.ok) return r;
    }
    // enquanto o codificador abria, a transmissão pode ter parado
    if (this.stopped) return { ok: false, reason: 'stopped' };
    if (!this.config || !decoders.includes(this.config.codec)) return { ok: false, reason: 'codec-mismatch' };
    dc.binaryType = 'arraybuffer';
    const v: Viewer = {
      id,
      dc,
      want,
      autoH: 0,
      layerH: 0,
      bad: 0,
      good: 0,
      upWait: 30,
      lastUp: -Infinity,
      lastHint: -Infinity,
      netSkips: 0,
      waitKey: true,
      needCfg: true,
      sentFrames: 0,
      skipped: 0,
      bytes: 0,
      shownFps: null,
      netDrops: 0,
      tlDrops: 0,
      left: false,
      simKbps: simulatedKbps(++this.joined),
      simQ: 0,
      simAt: performance.now(),
    };
    dc.onmessage = (e) => {
      if (typeof e.data !== 'string') return;
      try {
        const m = JSON.parse(e.data) as { t: string; fps?: number | null; v?: number };
        if (m.t === 'key') this.requestKey(this.viewers.get(id)?.layerH ?? 0);
        if (m.t === 'bye') v.left = true; // quem assiste está saindo de propósito (parou de assistir / saiu da call)
        // protocolo 2: o número é medido (pode ser 0 de verdade; null = sem medida). Receptor antigo mandava 0 por "não sei".
        if (m.t === 'st') v.shownFps = m.v === 2 ? (typeof m.fps === 'number' ? m.fps : null) : typeof m.fps === 'number' && m.fps > 0 ? m.fps : null;
      } catch {
        /* mensagem inválida */
      }
    };
    dc.onclose = () => {
      // fechado por nós (removeViewer) já saiu da lista: não é queda
      if (this.viewers.get(id)?.dc !== dc) return;
      this.viewers.delete(id);
      this.rebind();
      if (v.left) return this.event('viewer-left', id); // saída avisada pela própria pessoa
      this.event('viewer-dc-closed-unexpected', id);
      this.onUnexpectedClose?.(id);
    };
    dc.onerror = () => this.event('viewer-dc-error', id, { state: dc.readyState });
    this.viewers.set(id, v);
    this.forceKey = true;
    this.rebind();
    this.log(`turbo: +${id.slice(0, 6)} (${this.config!.codec}${this.hardware === false ? ', processador' : ''})`);
    this.event('viewer-added', id, { codec: this.config!.codec, hardware: this.hardware, width: this.config!.width, height: this.config!.height });
    return { ok: true, codec: this.config!.codec, hardware: this.hardware };
  }

  /** Eventos estruturados do transporte (o motor de voz junta tudo no diagnóstico). */
  onEvent?: (ev: string, peerId: string | null, detail?: TurboEventDetail) => void;
  /** O canal de alguém fechou sem que nós pedíssemos (queda de internet, aba fechada). */
  onUnexpectedClose?: (id: string) => void;
  private event(ev: string, peerId: string | null, detail?: TurboEventDetail) {
    try {
      this.onEvent?.(ev, peerId, detail);
    } catch {
      /* diagnóstico nunca atrapalha a transmissão */
    }
  }

  /**
   * Tira a pessoa do turbo de propósito. Antes de fechar o canal avisa ("bye") o motivo, para quem
   * assiste NÃO tratar isso como queda e não pedir a transmissão de volta por conta própria.
   */
  removeViewer(id: string, reason: ByeReason = 'removed') {
    const v = this.viewers.get(id);
    if (!v) return;
    this.viewers.delete(id);
    try {
      if (v.dc.readyState === 'open') v.dc.send(JSON.stringify({ t: 'bye', reason }));
    } catch {
      /* canal fechando: quem assiste vai tratar como queda e recuperar */
    }
    try {
      v.dc.close();
    } catch {
      /* já fechado */
    }
    this.event('viewer-removed', id, { reason });
    this.rebind();
  }

  /** A pessoa escolheu outra qualidade para assistir. */
  setWant(id: string, want: StreamQuality) {
    const v = this.viewers.get(id);
    if (!v || v.want === want) return;
    v.want = want;
    v.autoH = 0;
    v.bad = 0;
    v.good = 0;
    v.upWait = 30;
    this.rebind();
  }

  /** altura da versão original sendo codificada agora */
  private get mainH() {
    return this.config?.height ?? 0;
  }

  /** versão que a pessoa deve receber: 0 (original) ou uma versão menor que a original */
  private effective(v: Viewer) {
    const req = v.want === 'auto' ? v.autoH : v.want === 'source' ? 0 : Number(v.want);
    return req && req < this.mainH ? req : 0;
  }

  /** Liga cada pessoa à versão certa; cria as versões que alguém precisa e fecha as que ninguém usa. */
  private rebind() {
    const used = new Set<number>();
    for (const v of this.viewers.values()) {
      const h = this.effective(v);
      used.add(h);
      if (h && !this.layers.has(h)) this.openLayer(h);
      if (h && !this.layers.has(h)) {
        // não deu para criar a versão menor: fica na original
        v.layerH = 0;
        continue;
      }
      if (v.layerH !== h) {
        v.layerH = h;
        v.waitKey = true;
        v.needCfg = true;
        this.requestKey(h, true);
      }
    }
    for (const [h, L] of this.layers) {
      if (used.has(h)) continue;
      this.layers.delete(h);
      try {
        if (L.encoder.state !== 'closed') L.encoder.close();
      } catch {
        /* já fechado */
      }
      this.log(`turbo: parou a versão ${h}p (ninguém assistindo nela)`);
    }
  }

  private layerConfig(h: number): VideoEncoderConfig | null {
    if (!this.config || !this.srcW || !this.srcH) return null;
    const k = this.srcH > h ? h / this.srcH : 1;
    return {
      ...this.config,
      width: even(this.srcW * k),
      height: even(this.srcH * k),
      bitrate: layerBitrate(h, this.target.fps, this.target.bitrate),
      framerate: this.target.fps,
    };
  }

  private openLayer(h: number) {
    const config = this.layerConfig(h);
    if (!config) return;
    try {
      const L: Layer = {
        h,
        config,
        forceKey: true,
        frameNo: 0,
        lastKeyReq: 0,
        encoder: new VideoEncoder({
          output: (chunk, meta) => this.onChunk(chunk, h, (meta as { svc?: { temporalLayerId?: number } } | undefined)?.svc?.temporalLayerId ?? 0),
          error: (e) => {
            this.log(`turbo: erro na versão ${h}p: ${e}`);
            // a versão menor quebrou: quem estava nela volta para a original
            this.layers.delete(h);
            for (const v of this.viewers.values()) {
              if (v.layerH !== h) continue;
              v.layerH = 0;
              v.waitKey = true;
              v.needCfg = true;
            }
            this.requestKey(0, true);
          },
        }),
      };
      L.encoder.configure(config);
      this.layers.set(h, L);
      this.log(`turbo: começou a versão ${h}p (${config.width}x${config.height})`);
    } catch (e) {
      this.log(`turbo: não deu para criar a versão ${h}p: ${e}`);
    }
  }

  has(id: string) {
    return this.viewers.has(id);
  }

  /** Modo leve / qualidade mudou: aplica no codificador (o FPS é mantido; cai a resolução). */
  setTarget(target: { fps: number; bitrate: number; maxHeight: number }) {
    this.target = target;
    if (this.encoder && this.srcW) this.configure(this.srcW, this.srcH);
  }

  /** pede um quadro-chave na versão `h` (0 = original) */
  private requestKey(h = 0, force = false) {
    const now = performance.now();
    if (h) {
      const L = this.layers.get(h);
      if (!L || (!force && now - L.lastKeyReq < 300)) return;
      L.lastKeyReq = now;
      L.forceKey = true;
      return;
    }
    if (!force && now - this.lastKeyReq < 300) return;
    this.lastKeyReq = now;
    this.forceKey = true;
  }

  /** Escolhe o codec: o primeiro que a placa de vídeo codifica e o espectador decodifica; senão, por software. */
  private async openEncoder(decoders: string[]): Promise<{ ok: true } | { ok: false; reason: TurboFailReason }> {
    const s = this.track.getSettings();
    const { width, height } = this.scaled(s.width ?? 1280, s.height ?? 720);
    const base = { width, height, bitrate: this.target.bitrate, framerate: this.target.fps, latencyMode: 'realtime' as const };
    const candidates = CODECS.filter((c) => decoders.includes(c));
    this.event('codecs', null, { announced: decoders.join(',').slice(0, 120), candidates: candidates.join(',') });
    if (!candidates.length) return { ok: false, reason: 'no-common-codec' };
    let configErrors = 0;
    let chosen: { codec: string; hw: boolean; extra: Partial<VideoEncoderConfig> } | null = null;
    // laboratório: primeiro tenta com camadas temporais (L1T2) e bitrate constante; depois como sempre
    const extras: Partial<VideoEncoderConfig>[] = this.lab
      ? [{ scalabilityMode: 'L1T2', bitrateMode: 'constant' }, { scalabilityMode: 'L1T2' }, { bitrateMode: 'constant' }, {}]
      : [{}];
    for (const extra of extras) {
      for (const hw of [true, false]) {
        for (const codec of candidates) {
          const cfg: VideoEncoderConfig = {
            ...base,
            ...extra,
            codec,
            hardwareAcceleration: hw ? 'prefer-hardware' : 'prefer-software',
            ...(codec.startsWith('avc1') ? { avc: { format: 'annexb' } } : {}),
          };
          try {
            const r = await VideoEncoder.isConfigSupported(cfg);
            if (r.supported) {
              chosen = { codec, hw, extra };
              break;
            }
          } catch (e) {
            // config inválida neste aparelho: registra o motivo (uma vez por tentativa)
            configErrors++;
            this.event('encoder-config-error', null, { codec, hardware: hw, error: shortErr(e) });
          }
        }
        if (chosen) break;
      }
      if (chosen) break;
    }
    if (this.stopped) return { ok: false, reason: 'stopped' }; // parou enquanto testava: não abrir codificador órfão
    if (!chosen) {
      this.event('encoder-unsupported', null, { candidates: candidates.join(','), configErrors });
      return { ok: false, reason: 'encoder-unsupported' };
    }
    // só sabemos que NÃO é placa de vídeo quando pedimos software
    this.hardware = chosen.hw ? null : false;
    this.temporal = chosen.extra.scalabilityMode === 'L1T2';
    if (this.lab) this.log(`turbo/lab: ${chosen.codec} ${chosen.extra.scalabilityMode ?? 'sem camadas'} ${chosen.extra.bitrateMode ?? 'vbr'}`);
    this.encoder = new VideoEncoder({
      output: (chunk, meta) => this.onChunk(chunk, 0, (meta as { svc?: { temporalLayerId?: number } } | undefined)?.svc?.temporalLayerId ?? 0),
      error: (e) => {
        this.log(`turbo: erro no codificador: ${e}`);
        this.event('encoder-error', null, { error: shortErr(e) });
        // recomeça com um codificador novo no próximo quadro
        this.encoder = null;
        this.config = null;
        this.closeLayers();
        const ids = [...this.viewers.keys()];
        void this.openEncoder(decoders).then((r) => {
          if (!r.ok) {
            // sem codificador: quem assistia volta pelo WebRTC (o motor de voz decide)
            ids.forEach((id) => {
              this.removeViewer(id, 'fallback');
              this.onEncoderLost?.(id, r.reason);
            });
          }
          else {
            this.viewers.forEach((v) => {
              v.needCfg = true;
              v.layerH = 0;
              v.waitKey = true;
            });
            this.rebind();
          }
        });
      },
    });
    this.config = {
      ...base,
      ...chosen.extra,
      codec: chosen.codec,
      hardwareAcceleration: chosen.hw ? 'prefer-hardware' : 'prefer-software',
      ...(chosen.codec.startsWith('avc1') ? { avc: { format: 'annexb' } } : {}),
    };
    this.srcW = s.width ?? width;
    this.srcH = s.height ?? height;
    this.encoder.configure(this.config);
    this.event('encoder-open', null, { codec: chosen.codec, hardwareRequested: chosen.hw, width, height, fps: this.target.fps, source: `${this.srcW}x${this.srcH}` });
    return { ok: true };
  }

  /** O codificador quebrou e não deu para recriar: a pessoa precisa voltar para o WebRTC. */
  onEncoderLost?: (id: string, reason: TurboFailReason) => void;

  private scaled(w: number, h: number) {
    const k = h > this.target.maxHeight ? this.target.maxHeight / h : 1;
    return { width: even(w * k), height: even(h * k) };
  }

  private configure(srcW: number, srcH: number) {
    if (!this.encoder || !this.config) return;
    this.srcW = srcW;
    this.srcH = srcH;
    const { width, height } = this.scaled(srcW, srcH);
    this.config = { ...this.config, width, height, bitrate: this.target.bitrate, framerate: this.target.fps };
    try {
      this.encoder.configure(this.config);
    } catch (e) {
      this.log(`turbo: reconfigurar falhou: ${e}`);
    }
    this.forceKey = true;
    this.viewers.forEach((v) => (v.needCfg = true));
    // as versões menores acompanham o tamanho da captura (e somem se a original ficou menor que elas)
    for (const L of this.layers.values()) {
      const cfg = this.layerConfig(L.h);
      if (!cfg) continue;
      L.config = cfg;
      try {
        L.encoder.configure(cfg);
      } catch (e) {
        this.log(`turbo: reconfigurar ${L.h}p falhou: ${e}`);
      }
      L.forceKey = true;
    }
    this.rebind();
  }

  private closeLayers() {
    for (const L of this.layers.values()) {
      try {
        if (L.encoder.state !== 'closed') L.encoder.close();
      } catch {
        /* já fechado */
      }
    }
    this.layers.clear();
  }

  /** Lê os quadros capturados e codifica no ritmo certo. */
  private async pump() {
    const processor = new MediaStreamTrackProcessor({ track: this.track, maxBufferSize: 2 });
    this.reader = processor.readable.getReader();
    while (!this.stopped) {
      let frame: VideoFrame | undefined;
      const tAsk = performance.now();
      try {
        const r = await this.reader.read();
        if (r.done) break;
        frame = r.value;
      } catch {
        break;
      }
      const tGot = performance.now();
      this.counters.waitSum += tGot - tAsk;
      this.counters.waitMax = Math.max(this.counters.waitMax, tGot - tAsk);
      if (this.lastArrival !== null) histAdd(this.counters.arrival, tGot - this.lastArrival);
      this.lastArrival = tGot;
      this.counters.captured++;
      if (this.lastRawTs !== null) histAdd(this.counters.hist, (frame.timestamp - this.lastRawTs) / 1000);
      this.lastRawTs = frame.timestamp;
      try {
        if (!this.encoder || !this.config || !this.viewers.size) continue;
        // ritmo: no máximo o FPS alvo (a captura pode mandar mais)
        const minGap = 1e6 / this.target.fps;
        if (frame.timestamp - this.lastTs < minGap * 0.85) continue;
        this.counters.queueMax = Math.max(this.counters.queueMax, this.encoder.encodeQueueSize);
        // o codificador não está dando conta: pula o quadro (sem acumular atraso)
        if (this.encoder.encodeQueueSize > 2) {
          this.counters.encoderDrops++;
          continue;
        }
        if (frame.displayWidth !== this.srcW || frame.displayHeight !== this.srcH) this.configure(frame.displayWidth, frame.displayHeight);
        this.lastTs = frame.timestamp;
        // quadro-chave: a cada 4 s ou quando alguém precisa
        const keyFrame = this.forceKey || this.frameNo % (this.target.fps * 4) === 0;
        this.forceKey = false;
        this.frameNo++;
        this.inFlight.set(frame.timestamp, performance.now());
        if (this.inFlight.size > 30) this.inFlight.delete(this.inFlight.keys().next().value!);
        this.encoder.encode(frame, { keyFrame });
        // versões menores: a original tem prioridade; se o PC apertar, elas pulam quadros primeiro
        for (const L of this.layers.values()) {
          if (this.encoder.encodeQueueSize > 1 || L.encoder.encodeQueueSize > 2 || L.encoder.state !== 'configured') {
            this.counters.layerDrops++;
            continue;
          }
          const k = L.forceKey || L.frameNo % (this.target.fps * 4) === 0;
          L.forceKey = false;
          L.frameNo++;
          L.encoder.encode(frame, { keyFrame: k });
        }
      } catch (e) {
        this.log(`turbo: falha ao codificar: ${e}`);
      } finally {
        frame?.close();
        const proc = performance.now() - tGot;
        this.counters.procSum += proc;
        this.counters.procMax = Math.max(this.counters.procMax, proc);
      }
    }
  }

  /** fila de envio desse espectador (a real; nos testes, também a da internet simulada) */
  private buffered(v: Viewer) {
    if (!v.simKbps) return v.dc.bufferedAmount;
    const now = performance.now();
    v.simQ = Math.max(0, v.simQ - (now - v.simAt) * v.simKbps * 0.125);
    v.simAt = now;
    return Math.max(v.dc.bufferedAmount, v.simQ);
  }

  private onChunk(chunk: EncodedVideoChunk, layerH = 0, tl = 0) {
    if (!layerH) {
      this.counters.encoded++;
      const began = this.inFlight.get(chunk.timestamp);
      if (began !== undefined) {
        this.counters.encodeMsSum += performance.now() - began;
        this.inFlight.delete(chunk.timestamp);
      }
    }
    const cfg = layerH ? this.layers.get(layerH)?.config : this.config;
    if (!cfg) return;
    const key = chunk.type === 'key';
    const data = new Uint8Array(chunk.byteLength);
    chunk.copyTo(data);
    const seq = ++this.seq;
    const parts = Math.max(1, Math.ceil(data.byteLength / PART));
    let packets: ArrayBuffer[] | null = null;
    for (const v of this.viewers.values()) {
      if (v.dc.readyState !== 'open' || v.layerH !== layerH) continue;
      if (v.waitKey && !key) {
        v.skipped++;
        continue;
      }
      const queued = this.buffered(v);
      // laboratório: a fila começou a encher e este é um quadro "extra" (ninguém depende dele):
      // pula só ele. Quem assiste cai para metade do FPS por um instante, sem travar nem esperar quadro-chave.
      if (this.temporal && tl > 0 && queued > SOFT_WATER) {
        v.tlDrops++;
        continue;
      }
      // fila de envio cheia (internet desse espectador): pula até o próximo quadro-chave só para ele
      if (queued > HIGH_WATER) {
        v.waitKey = true;
        v.skipped++;
        v.netSkips++;
        v.netDrops++;
        this.requestKeySoon(layerH);
        continue;
      }
      if (v.needCfg) {
        v.dc.send(
          JSON.stringify({
            t: 'cfg',
            codec: cfg.codec,
            width: cfg.width,
            height: cfg.height,
            fps: this.target.fps,
            want: v.want,
            srcHeight: this.mainH,
          }),
        );
        v.needCfg = false;
      }
      packets ??= this.packetize(data, seq, parts, key, chunk.timestamp, tl);
      try {
        for (const p of packets) v.dc.send(p);
      } catch (err) {
        // o canal desse espectador está fechando: não pode atrapalhar o quadro dos outros
        // (quem assiste pede a transmissão de novo sozinho)
        this.log(`turbo: falha ao enviar para ${[...this.viewers].find(([, x]) => x === v)?.[0].slice(0, 6)}: ${(err as Error).message}`);
        v.waitKey = true;
        continue;
      }
      v.waitKey = false;
      v.sentFrames++;
      v.bytes += data.byteLength;
      if (v.simKbps) v.simQ += data.byteLength;
    }
  }

  private keyTimers = new Map<number, ReturnType<typeof setTimeout>>();
  /** depois de esvaziar a fila de quem ficou para trás, manda um quadro-chave (na versão dele) */
  private requestKeySoon(h = 0) {
    if (this.keyTimers.has(h)) return;
    this.keyTimers.set(
      h,
      setTimeout(() => {
        this.keyTimers.delete(h);
        this.requestKey(h);
      }, 400),
    );
  }

  /**
   * Uma vez por segundo, para cada pessoa: está perdendo quadros por causa da internet dela (ou o
   * aparelho dela não está dando conta)? No automático desce a qualidade só para ela; quem escolheu
   * "Original" recebe uma sugestão (uma vez a cada 5 min).
   */
  private adapt(v: Viewer, sentFps: number) {
    const now = performance.now();
    // compara com o que foi de fato ENVIADO para ela: se o PC de quem transmite está lento, todo mundo
    // recebe menos e isso não conta contra a internet de ninguém
    // laboratório (FPS fixo): cortar quadros "extras" segura a imagem sem travar, mas o objetivo é o FPS
    // escolhido; se ela continua sem receber todos, desce a RESOLUÇÃO só para ela (o FPS volta)
    const tlStruggle = this.temporal && v.tlDrops >= Math.max(3, sentFps * 0.15);
    const struggling = v.netSkips > 0 || tlStruggle || (sentFps >= 10 && v.shownFps !== null && v.shownFps < sentFps * 0.6);
    v.netSkips = 0;
    if (struggling) {
      v.bad++;
      v.good = 0;
    } else {
      v.good++;
      v.bad = Math.max(0, v.bad - 1);
    }
    const options = [0, ...QUALITY_HEIGHTS.filter((h) => h < this.mainH)];
    if (v.want === 'auto') {
      const i = Math.max(0, options.indexOf(this.effective(v)));
      if (v.bad >= (this.temporal ? 2 : 4) && i < options.length - 1) {
        // subiu há pouco e já voltou a sofrer: espera mais antes de tentar de novo
        if (now - v.lastUp < 20_000) v.upWait = Math.min(300, v.upWait * 2);
        v.autoH = options[i + 1];
        v.bad = 0;
        v.good = 0;
        this.log(`turbo: automático ${v.id.slice(0, 6)} -> ${v.autoH}p`);
        this.rebind();
      } else if (i > 0 && v.good >= v.upWait) {
        v.autoH = options[i - 1];
        v.good = 0;
        v.lastUp = now;
        this.log(`turbo: automático ${v.id.slice(0, 6)} -> ${v.autoH || 'original'}`);
        this.rebind();
      }
    } else if (v.want === 'source' && v.bad >= 8 && options.length > 1 && now - v.lastHint > 300_000 && v.dc.readyState === 'open') {
      v.lastHint = now;
      v.bad = 0;
      v.dc.send(JSON.stringify({ t: 'hint', height: options[1] }));
    }
  }

  private packetize(data: Uint8Array, seq: number, parts: number, key: boolean, ts: number, tl = 0) {
    const out: ArrayBuffer[] = [];
    for (let i = 0; i < parts; i++) {
      const slice = data.subarray(i * PART, Math.min(data.byteLength, (i + 1) * PART));
      const buf = new ArrayBuffer(HEADER + slice.byteLength);
      const dv = new DataView(buf);
      dv.setUint8(0, 1); // tipo: pedaço de quadro
      dv.setUint8(1, key ? 1 : 0);
      dv.setUint16(2, i);
      dv.setUint16(4, parts);
      dv.setUint8(6, tl); // camada temporal (0 = base; 1 = quadro "extra" que pode ser pulado)
      dv.setUint32(8, seq);
      dv.setFloat64(12, ts);
      new Uint8Array(buf, HEADER).set(slice);
      out.push(buf);
    }
    return out;
  }

  /** Estatísticas desde a última leitura (chamar ~1 vez por segundo). */
  stats(): TurboSendStats | null {
    if (!this.config) return this.lastStats;
    const now = performance.now();
    const secs = Math.max(0.25, (now - this.counters.at) / 1000);
    const viewers = [...this.viewers.values()].map((v) => {
      const r = {
        id: v.id,
        fps: Math.round(v.sentFrames / secs),
        shownFps: v.shownFps,
        skipped: v.skipped,
        netDrops: v.netDrops,
        buffered: v.dc.bufferedAmount,
        mbps: (v.bytes * 8) / secs / 1e6,
        height: v.layerH || this.mainH,
        want: v.want,
        tlDrops: v.tlDrops,
      };
      this.adapt(v, r.fps);
      v.sentFrames = 0;
      v.skipped = 0;
      v.netDrops = 0;
      v.tlDrops = 0;
      v.bytes = 0;
      return r;
    });
    const encoded = this.counters.encoded;
    this.lastStats = {
      at: Date.now(),
      captureIntervalHist: histToSparse(this.counters.hist),
      captureArrivalHist: histToSparse(this.counters.arrival),
      readWaitMs: this.counters.captured ? { avg: Math.round((this.counters.waitSum / this.counters.captured) * 100) / 100, max: Math.round(this.counters.waitMax * 10) / 10 } : null,
      loopProcMs: this.counters.captured ? { avg: Math.round((this.counters.procSum / this.counters.captured) * 1000) / 1000, max: Math.round(this.counters.procMax * 100) / 100 } : null,
      srcWidth: this.srcW,
      srcHeight: this.srcH,
      configuredFps: this.target.fps,
      encodeQueue: this.encoder?.encodeQueueSize ?? null,
      encodeQueueMax: this.counters.queueMax,
      dropped: { encoderBusy: Math.round(this.counters.encoderDrops / secs), layerBusy: Math.round(this.counters.layerDrops / secs) },
      encoderLatencyMs: encoded ? Math.round((this.counters.encodeMsSum / encoded) * 10) / 10 : null,
      captureFps: Math.round(this.counters.captured / secs),
      encodeFps: Math.round(this.counters.encoded / secs),
      encoderDrops: Math.round(this.counters.encoderDrops / secs),
      encodeMs: this.counters.encoded ? Math.round((this.counters.encodeMsSum / this.counters.encoded) * 10) / 10 : 0,
      width: this.config.width,
      height: this.config.height,
      codec: codecName(this.config.codec),
      hardware: this.hardware,
      viewers,
      layers: [...this.layers.keys()],
      temporal: this.temporal,
    };
    this.counters = { captured: 0, encoded: 0, encoderDrops: 0, layerDrops: 0, encodeMsSum: 0, queueMax: 0, hist: newHist(), arrival: newHist(), waitSum: 0, waitMax: 0, procSum: 0, procMax: 0, at: now };
    return this.lastStats;
  }

  stop(reason: ByeReason = 'stopped') {
    this.stopped = true;
    for (const id of [...this.viewers.keys()]) this.removeViewer(id, reason);
    void this.reader?.cancel().catch(() => {});
    try {
      if (this.encoder && this.encoder.state !== 'closed') this.encoder.close();
    } catch {
      /* já fechado */
    }
    this.encoder = null;
    this.closeLayers();
    for (const t of this.keyTimers.values()) clearTimeout(t);
    this.keyTimers.clear();
    this.inFlight.clear();
    this.onEvent = this.onUnexpectedClose = this.onEncoderLost = undefined;
  }
}

// ======================================================================
// Quem assiste
// ======================================================================

export interface TurboRecvStats {
  /** quando a amostra foi tirada (ms desde a época) */
  at: number;
  /** FPS apresentado (entregue à tela). Mantido com o nome antigo. */
  fps: number;
  /** quadros completos recebidos pelo canal / saídos do decodificador / entregues à tela, por segundo */
  receivedFps: number;
  decodedFps: number;
  presentedFps: number;
  width: number;
  height: number;
  mbps: number;
  codec: string;
  /** intervalo entre quadros apresentados no último segundo (ms); null = menos de 2 quadros */
  frameIntervalMs: { avg: number; max: number } | null;
  /** travadas (intervalo muito maior que o normal) no último segundo e quanto tempo duraram */
  freezes: number;
  freezeMs: number;
  /** quadros descartados no último segundo, por motivo */
  dropped: { waitingKey: number; decoderBacklog: number; layerSkip: number; invalid: number; incomplete: number };
  /** fila do decodificador agora */
  decodeQueue: number | null;
}

/** O que quem transmite contou sobre a versão que estou recebendo. */
export interface TurboRecvInfo {
  /** altura da versão que estou recebendo */
  height: number;
  /** altura da transmissão original */
  srcHeight: number;
  fps: number;
  want: StreamQuality;
}

export class TurboReceiver {
  private decoder: VideoDecoder | null = null;
  private codec = '';
  private waitKey = true;
  private parts: Uint8Array[] = [];
  private cur = { seq: -1, total: 0, got: 0, key: false, ts: 0, tl: 0 };
  private lastKeyReq = 0;
  private closed = false;
  readonly stream: MediaStream;
  private writer: WritableStreamDefaultWriter<VideoFrame> | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private counters = this.freshCounters();
  private freshCounters() {
    return {
      received: 0,
      decoded: 0,
      presented: 0,
      bytes: 0,
      freezes: 0,
      freezeMs: 0,
      intervals: [] as number[],
      dropped: { waitingKey: 0, decoderBacklog: 0, layerSkip: 0, invalid: 0, incomplete: 0 },
      at: performance.now(),
    };
  }
  /** instante do último quadro apresentado e média móvel do intervalo (para detectar travadas) */
  private lastPresent = 0;
  private avgInterval = 0;
  private history: TurboRecvStats[] = [];
  /** motivo do fechamento de propósito avisado por quem transmite ("bye"); null = não avisou */
  byeReason: string | null = null;
  /** fui eu que fechei (sair da transmissão, sair da call) */
  closedLocally = false;
  private size = { w: 0, h: 0 };
  private last: TurboRecvStats | null = null;
  private stTimer: ReturnType<typeof setInterval>;
  private dims = '';
  info: TurboRecvInfo | null = null;
  /** quem transmite sugeriu uma qualidade menor (minha internet não está dando conta) */
  onHint?: (height: number) => void;
  onInfo?: (info: TurboRecvInfo) => void;

  constructor(
    private dc: RTCDataChannel,
    private log: Log = () => {},
  ) {
    dc.binaryType = 'arraybuffer';
    if ('MediaStreamTrackGenerator' in window) {
      const gen = new MediaStreamTrackGenerator({ kind: 'video' });
      this.writer = gen.writable.getWriter();
      this.stream = new MediaStream([gen]);
    } else {
      // Safari/Firefox: desenha num canvas e usa a imagem dele como vídeo
      this.canvas = document.createElement('canvas');
      this.ctx = this.canvas.getContext('2d');
      this.stream = this.canvas.captureStream();
    }
    dc.onmessage = (e) => this.onMessage(e.data);
    // UMA medição por segundo, feita aqui (antes quem chamava stats() "zerava" a janela dos outros e,
    // sem a tela de estatísticas aberta, nada era medido). Também conta a quem transmite quanto estou mostrando.
    this.stTimer = setInterval(() => {
      this.sample();
      if (this.dc.readyState === 'open') {
        // v:2 = número medido (0 é zero de verdade; null = sem medida)
        try {
          this.dc.send(JSON.stringify({ t: 'st', v: 2, fps: this.last ? this.last.presentedFps : null }));
        } catch {
          /* canal fechando */
        }
      }
    }, 1000);
  }

  private onMessage(data: string | ArrayBuffer) {
    if (this.closed) return;
    if (typeof data === 'string') {
      try {
        const m = JSON.parse(data) as { t: string; codec?: string; width?: number; height?: number; srcHeight?: number; fps?: number; want?: StreamQuality; };
        if (m.t === 'cfg' && m.codec) {
          // trocou de versão (qualidade) ou de tamanho: recomeça o decodificador no próximo quadro-chave
          const dims = `${m.width}x${m.height}`;
          this.setup(m.codec, dims !== this.dims && !!this.dims);
          this.dims = dims;
          if (typeof m.height === 'number') {
            this.info = { height: m.height, srcHeight: m.srcHeight ?? m.height, fps: m.fps ?? 0, want: m.want ?? 'auto' };
            this.onInfo?.(this.info);
          }
        }
        if (m.t === 'hint' && typeof m.height === 'number') this.onHint?.(m.height);
        if (m.t === 'bye') this.byeReason = String((m as { reason?: string }).reason ?? 'removed').slice(0, 30);
      } catch {
        /* inválida */
      }
      return;
    }
    const dv = new DataView(data);
    if (dv.getUint8(0) !== 1) return;
    const key = dv.getUint8(1) === 1;
    const part = dv.getUint16(2);
    const total = dv.getUint16(4);
    const seq = dv.getUint32(8);
    const ts = dv.getFloat64(12);
    if (part === 0) {
      // começou outro quadro sem terminar o anterior: o anterior se perdeu
      if (this.cur.seq !== -1 && this.cur.got < this.cur.total) this.counters.dropped.incomplete++;
      this.cur = { seq, total, got: 0, key, ts, tl: dv.getUint8(6) };
      this.parts = [];
    } else if (seq !== this.cur.seq) {
      return; // pedaço de um quadro que já foi descartado
    }
    this.parts.push(new Uint8Array(data, HEADER));
    this.cur.got++;
    this.counters.bytes += data.byteLength;
    if (this.cur.got === this.cur.total) this.decode();
  }

  private setup(codec: string, force = false) {
    if (this.decoder && this.codec === codec && !force) return;
    this.codec = codec;
    try {
      this.decoder?.close();
    } catch {
      /* já fechado */
    }
    this.decoder = new VideoDecoder({
      output: (frame) => this.show(frame),
      error: (e) => {
        this.log(`turbo: erro ao decodificar: ${e}`);
        // decodificador quebrado: recria e pede um quadro-chave
        const c = this.codec;
        this.codec = '';
        this.decoder = null;
        this.setup(c);
        this.askKey();
      },
    });
    this.decoder.configure({ codec, optimizeForLatency: true });
    this.waitKey = true;
  }

  private decode() {
    const { key, ts, tl } = this.cur;
    const size = this.parts.reduce((a, p) => a + p.byteLength, 0);
    const data = new Uint8Array(size);
    let o = 0;
    for (const p of this.parts) {
      data.set(p, o);
      o += p.byteLength;
    }
    this.parts = [];
    this.counters.received++;
    if (!this.decoder || this.decoder.state !== 'configured') {
      this.counters.dropped.invalid++;
      return;
    }
    if (this.waitKey && !key) {
      this.counters.dropped.waitingKey++;
      return;
    }
    // aparelho lento: com camadas temporais, pula só o quadro "extra" (sem travar)
    if (tl > 0 && this.decoder.decodeQueueSize > 2) {
      this.counters.dropped.layerSkip++;
      return;
    }
    // aparelho lento ficando para trás: pula até o próximo quadro-chave
    if (!key && this.decoder.decodeQueueSize > 3) {
      this.counters.dropped.decoderBacklog++;
      this.waitKey = true;
      this.askKey();
      return;
    }
    try {
      this.decoder.decode(new EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp: ts, data }));
      this.waitKey = false;
    } catch (e) {
      this.log(`turbo: quadro inválido: ${e}`);
      this.counters.dropped.invalid++;
      this.waitKey = true;
      this.askKey();
    }
  }

  private askKey() {
    const now = performance.now();
    if (now - this.lastKeyReq < 500 || this.dc.readyState !== 'open') return;
    this.lastKeyReq = now;
    this.dc.send(JSON.stringify({ t: 'key' }));
  }

  private show(frame: VideoFrame) {
    this.counters.decoded++;
    this.size = { w: frame.displayWidth, h: frame.displayHeight };
    if (this.closed) {
      frame.close();
      return;
    }
    if (this.writer) {
      // "apresentado" = o gerador de vídeo aceitou o quadro (a escrita só termina quando ele consome)
      this.writer.write(frame).then(() => this.presented(), () => frame.close());
      return;
    }
    if (this.canvas && this.ctx) {
      if (this.canvas.width !== frame.displayWidth) this.canvas.width = frame.displayWidth;
      if (this.canvas.height !== frame.displayHeight) this.canvas.height = frame.displayHeight;
      this.ctx.drawImage(frame, 0, 0);
      this.presented();
    }
    frame.close();
  }

  /** Um quadro foi entregue à tela: registra o intervalo desde o anterior e detecta travadas. */
  private presented() {
    if (this.closed) return;
    const now = performance.now();
    this.counters.presented++;
    if (this.lastPresent) {
      const gap = now - this.lastPresent;
      // mesma regra do WebRTC: travou se o intervalo passou de max(3x a média, média + 150 ms)
      const frozen = this.avgInterval > 0 && gap > Math.max(3 * this.avgInterval, this.avgInterval + 150);
      if (frozen) {
        this.counters.freezes++;
        this.counters.freezeMs += gap;
      } else {
        this.avgInterval = this.avgInterval ? this.avgInterval * 0.9 + gap * 0.1 : gap;
      }
      this.counters.intervals.push(gap);
      if (this.counters.intervals.length > 400) this.counters.intervals.shift();
    }
    this.lastPresent = now;
  }

  /** Fecha a janela de 1 s e guarda a amostra (chamado só pelo cronômetro interno). */
  private sample() {
    const now = performance.now();
    const secs = Math.max(0.25, (now - this.counters.at) / 1000);
    const c = this.counters;
    const iv = c.intervals;
    const rate = (n: number) => Math.round(n / secs);
    this.last = {
      at: Date.now(),
      fps: rate(c.presented),
      receivedFps: rate(c.received),
      decodedFps: rate(c.decoded),
      presentedFps: rate(c.presented),
      width: this.size.w,
      height: this.size.h,
      mbps: (c.bytes * 8) / secs / 1e6,
      codec: codecName(this.codec),
      frameIntervalMs: iv.length ? { avg: Math.round((iv.reduce((a, b) => a + b, 0) / iv.length) * 10) / 10, max: Math.round(Math.max(...iv)) } : null,
      freezes: c.freezes,
      freezeMs: Math.round(c.freezeMs),
      dropped: { ...c.dropped },
      decodeQueue: this.decoder?.decodeQueueSize ?? null,
    };
    this.history.push(this.last);
    if (this.history.length > 60) this.history.shift();
    this.counters = this.freshCounters();
  }

  /** Última amostra de 1 s (null = ainda não completou o primeiro segundo; NÃO é "0 FPS"). */
  stats(): TurboRecvStats | null {
    return this.last;
  }

  /** Amostras de 1 s dos últimos `ms` milissegundos (para somar em janelas, como a do relatório de 5 s). */
  recent(ms: number): TurboRecvStats[] {
    const from = Date.now() - ms;
    return this.history.filter((h) => h.at >= from);
  }

  close() {
    this.closed = true;
    this.closedLocally = true;
    clearInterval(this.stTimer);
    try {
      this.decoder?.close();
    } catch {
      /* já fechado */
    }
    this.stream.getTracks().forEach((t) => t.stop());
    void this.writer?.close().catch(() => {});
    try {
      // avisa quem transmite que a saída é de propósito (senão ele trataria o fechamento como queda)
      if (this.dc.readyState === 'open') this.dc.send(JSON.stringify({ t: 'bye', reason: 'viewer-left' }));
    } catch {
      /* canal fechando */
    }
    try {
      this.dc.close();
    } catch {
      /* já fechado */
    }
  }
}
