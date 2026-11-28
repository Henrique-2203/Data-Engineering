/**
 * Captura isolada (Capture Lab): adquire e CONSOME os quadros da captura de tela e descarta cada um na hora.
 * Sem codificação, sem envio, sem prévia, sem canvas, sem rede. Serve para medir o custo da captura sozinha.
 * Nada do conteúdo é guardado: só contagens e o intervalo entre quadros.
 */
import { histToSparse, newHist, histAdd } from './limits';

export interface ProbeSample {
  at: number;
  /** quadros lidos no segundo (o pipeline leu e descartou) */
  readFps: number;
  /** cadência da fonte pelos carimbos dos quadros (1000 / intervalo médio); null = menos de 2 quadros */
  sourceFps: number | null;
  width: number | null;
  height: number | null;
  /** intervalos individuais entre quadros no segundo, em baldes de 1 ms: [[ms, quantidade], ...] */
  intervalHist: [number, number][];
  intervalMs: { avg: number; max: number } | null;
}

export class CaptureProbe {
  private reader: ReadableStreamDefaultReader<VideoFrame> | null = null;
  private stopped = false;
  private lastTs: number | null = null;
  private win = { frames: 0, gaps: 0, gapSum: 0, gapMax: 0, hist: newHist(), at: performance.now(), w: 0, h: 0 };
  private history: ProbeSample[] = [];
  private timer: ReturnType<typeof setInterval>;
  /** total de quadros consumidos desde o início (métrica acumulada) */
  total = 0;

  constructor(private track: MediaStreamTrack) {
    this.timer = setInterval(() => this.sample(), 1000);
    void this.loop();
  }

  private async loop() {
    const processor = new MediaStreamTrackProcessor({ track: this.track, maxBufferSize: 2 });
    this.reader = processor.readable.getReader();
    while (!this.stopped) {
      let frame: VideoFrame | undefined;
      try {
        const r = await this.reader.read();
        if (r.done) break;
        frame = r.value;
      } catch {
        break;
      }
      try {
        this.win.frames++;
        this.total++;
        this.win.w = frame.displayWidth;
        this.win.h = frame.displayHeight;
        if (this.lastTs !== null) {
          const gap = (frame.timestamp - this.lastTs) / 1000;
          if (gap >= 0) {
            this.win.gaps++;
            this.win.gapSum += gap;
            this.win.gapMax = Math.max(this.win.gapMax, gap);
            histAdd(this.win.hist, gap);
          }
        }
        this.lastTs = frame.timestamp;
      } finally {
        frame.close(); // descarta o quadro na hora: nada é guardado, nada sai daqui
      }
    }
  }

  private sample() {
    const now = performance.now();
    const secs = Math.max(0.25, (now - this.win.at) / 1000);
    const w = this.win;
    const avg = w.gaps ? w.gapSum / w.gaps : null;
    this.history.push({
      at: Date.now(),
      readFps: Math.round(w.frames / secs),
      sourceFps: avg ? Math.round((1000 / avg) * 10) / 10 : null,
      width: w.w || null,
      height: w.h || null,
      intervalHist: histToSparse(w.hist),
      intervalMs: avg === null ? null : { avg: Math.round(avg * 10) / 10, max: Math.round(w.gapMax) },
    });
    if (this.history.length > 300) this.history.shift();
    this.win = { frames: 0, gaps: 0, gapSum: 0, gapMax: 0, hist: newHist(), at: now, w: w.w, h: w.h };
  }

  /** Última amostra de 1 s (null = ainda não completou o primeiro segundo). */
  last(): ProbeSample | null {
    return this.history[this.history.length - 1] ?? null;
  }

  stop() {
    this.stopped = true;
    clearInterval(this.timer);
    void this.reader?.cancel().catch(() => {});
    this.reader = null;
    this.history = [];
  }
}
