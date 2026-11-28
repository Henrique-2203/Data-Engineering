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
  /** cadência derivada dos carimbos dos MESMOS quadros lidos (1000 / intervalo médio); NÃO é medição independente da origem; null = menos de 2 quadros */
  timestampCadenceFps: number | null;
  width: number | null;
  height: number | null;
  /** intervalos individuais entre os CARIMBOS dos quadros (momento de origem), em baldes de 1 ms: [[ms, quantidade], ...] */
  intervalHist: [number, number][];
  intervalMs: { avg: number; max: number } | null;
  /** intervalos entre a CHEGADA dos quadros ao JavaScript (relógio local). Se forem bem mais irregulares que os carimbos, o atraso é do pipeline/loop, não da origem. */
  arrivalHist: [number, number][];
  /** tempo esperando o próximo quadro (alto = a origem não entrega mais rápido) e tempo tratando cada quadro antes de voltar a ler (alto = o loop é o gargalo) */
  readWaitMs: { avg: number; max: number } | null;
  procMs: { avg: number; max: number } | null;
}

export class CaptureProbe {
  private reader: ReadableStreamDefaultReader<VideoFrame> | null = null;
  private stopped = false;
  private lastTs: number | null = null;
  private win = this.freshWin(0, 0);
  private lastArrival: number | null = null;
  private freshWin(w: number, h: number) {
    return { frames: 0, gaps: 0, gapSum: 0, gapMax: 0, hist: newHist(), arrival: newHist(), waitSum: 0, waitMax: 0, procSum: 0, procMax: 0, at: performance.now(), w, h };
  }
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
      const tAsk = performance.now();
      try {
        const r = await this.reader.read();
        if (r.done) break;
        frame = r.value;
      } catch {
        break;
      }
      const tGot = performance.now();
      try {
        // chegada ao JavaScript (relógio local) x carimbo do quadro (relógio da origem): são medidas diferentes
        if (this.lastArrival !== null) histAdd(this.win.arrival, tGot - this.lastArrival);
        this.lastArrival = tGot;
        this.win.waitSum += tGot - tAsk;
        this.win.waitMax = Math.max(this.win.waitMax, tGot - tAsk);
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
        const proc = performance.now() - tGot;
        this.win.procSum += proc;
        this.win.procMax = Math.max(this.win.procMax, proc);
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
      timestampCadenceFps: avg ? Math.round((1000 / avg) * 10) / 10 : null,
      width: w.w || null,
      height: w.h || null,
      intervalHist: histToSparse(w.hist),
      intervalMs: avg === null ? null : { avg: Math.round(avg * 10) / 10, max: Math.round(w.gapMax) },
      arrivalHist: histToSparse(w.arrival),
      readWaitMs: w.frames ? { avg: Math.round((w.waitSum / w.frames) * 100) / 100, max: Math.round(w.waitMax * 10) / 10 } : null,
      procMs: w.frames ? { avg: Math.round((w.procSum / w.frames) * 1000) / 1000, max: Math.round(w.procMax * 100) / 100 } : null,
    });
    if (this.history.length > 300) this.history.shift();
    this.win = this.freshWin(w.w, w.h);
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
