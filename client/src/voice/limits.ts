/**
 * Contas puras das métricas da transmissão (sem DOM, sem navegador: testáveis em Node).
 *
 * Regra de ouro: `null` = "não medido"; `0` = "medido e deu zero". Nunca misturar os dois
 * (o código antigo usava `if (st && st.fps)` e descartava justamente as amostras com 0 FPS).
 */

export const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export interface Stat {
  /** quantas amostras MEDIDAS entraram (null/undefined ficam de fora) */
  n: number;
  avg: number;
  min: number;
  max: number;
  /** quantas dessas amostras foram exatamente 0 */
  zero: number;
}

/** Resume uma série: amostras ausentes (null/undefined) NÃO viram zero; zeros medidos contam. Sem nenhuma medida → null. */
export function stat(values: readonly (number | null | undefined)[]): Stat | null {
  const v = values.filter(isNum);
  if (!v.length) return null;
  const round = (n: number) => Math.round(n * 10) / 10;
  return { n: v.length, avg: round(v.reduce((a, b) => a + b, 0) / v.length), min: round(Math.min(...v)), max: round(Math.max(...v)), zero: v.filter((x) => x === 0).length };
}

/** Menor valor medido (o "gargalo"), ou null se ninguém mediu. Zero medido ganha de tudo. */
export function minMeasured(values: readonly (number | null | undefined)[]): number | null {
  const v = values.filter(isNum);
  return v.length ? Math.min(...v) : null;
}

export type LimitWhere = 'none' | 'capture' | 'encoder' | 'transport' | 'receiver' | 'unknown';

export interface LimitInput {
  /** FPS que a pessoa escolheu */
  targetFps: number;
  captureFps: number | null;
  encodeFps: number | null;
  sentFps: number | null;
  /** o que o pior espectador conseguiu mostrar (null = ainda não informou) */
  viewerShownFps: number | null;
  /** quadros que o codificador não aguentou, por segundo */
  encoderDrops: number | null;
  /** quadros pulados porque a fila de envio de alguém encheu (por intervalo) */
  netDrops: number | null;
}

export interface Limit {
  where: LimitWhere;
  /** em português simples: o que sustenta a conclusão */
  evidence: string;
}

/**
 * Onde o FPS escolhido ficou para trás. Só afirma uma causa quando há EVIDÊNCIA dela:
 * sem medida da captura não dá para acusar captura; sem medida de quem assiste não dá para
 * acusar internet nem aparelho dele (antes tudo que sobrava virava "internet").
 */
export function classifyLimit(i: LimitInput): Limit {
  const t = Math.max(1, i.targetFps);
  const low = (n: number | null, k = 0.9) => isNum(n) && n < t * k;
  const encoderBusy = isNum(i.encoderDrops) && i.encoderDrops >= 3;
  if (!isNum(i.captureFps)) return { where: 'unknown', evidence: 'sem medida da captura' };
  if (low(i.captureFps) && !encoderBusy)
    return { where: 'capture', evidence: `a captura entregou ${i.captureFps} FPS (alvo ${t}); tela parada também gera isso` };
  if (encoderBusy || (isNum(i.encodeFps) && i.encodeFps < Math.min(i.captureFps, t) * 0.9))
    return { where: 'encoder', evidence: `a captura entregou ${i.captureFps} FPS e o codificador só ${i.encodeFps ?? '?'} (${i.encoderDrops ?? 0} quadros pulados/s)` };
  if (isNum(i.netDrops) && i.netDrops > 0) return { where: 'transport', evidence: `a fila de envio de alguém encheu (${i.netDrops} quadros pulados)` };
  if (isNum(i.viewerShownFps)) {
    const sent = isNum(i.sentFps) ? Math.min(i.sentFps, t) : t;
    if (i.viewerShownFps < sent * 0.9)
      return { where: 'receiver', evidence: `foram enviados ${i.sentFps ?? '?'} FPS e quem assiste mostrou ${i.viewerShownFps} (recepção, decodificação ou exibição dele; não prova que seja a internet)` };
    return { where: 'none', evidence: `quem assiste mostrou ${i.viewerShownFps} FPS` };
  }
  if (isNum(i.sentFps)) {
    return i.sentFps >= t * 0.9 ? { where: 'none', evidence: `foram enviados ${i.sentFps} FPS` } : { where: 'unknown', evidence: `enviou ${i.sentFps} FPS e quem assiste ainda não informou o que mostrou` };
  }
  return { where: 'unknown', evidence: 'sem medida do envio' };
}

/** Uma amostra de 1 s do turbo, só com o que a decisão de reduzir precisa. */
export interface PerfSample {
  captureFps: number;
  encodeFps: number;
  /** quadros que o codificador pulou por segundo */
  encoderBusy: number;
  /** latência entrada→saída do codificador; null = nenhum quadro saiu */
  encoderLatencyMs: number | null;
  /** false = foi PRECISO pedir software (nenhuma placa de vídeo aceitou); null = pedimos placa de vídeo e o navegador não diz o que usou */
  hardware: boolean | null;
  height: number;
}

export type PerfReason = 'encoder-drops' | 'encode-below-capture' | 'software-too-big';
export interface PerfDecision {
  /** null = nada a reduzir nesta janela */
  reason: PerfReason | null;
  /** software CONFIRMADO (só quando foi pedido software). Latência alta sozinha NUNCA confirma. */
  confirmedSoftware: boolean;
  /** a captura está abaixo do alvo: menos pixels não resolvem, então só registra */
  captureLimited: boolean;
}

/**
 * Decide, com a média de uma janela de amostras, se há EVIDÊNCIA de que o codificador não acompanha.
 * Não reduz por captura lenta (jogo abrindo, tela parada) nem pela latência do codificador isolada: a
 * latência mede entrada→saída (inclui fila e espera), não diz se a codificação é por software.
 * Quem chama ainda exige várias janelas seguidas antes de baixar a resolução.
 */
export function decidePerf(win: readonly PerfSample[], targetFps: number, lightLevel: number): PerfDecision {
  if (win.length < 2) return { reason: null, confirmedSoftware: false, captureLimited: false };
  const avg = (f: (s: PerfSample) => number) => win.reduce((a, s) => a + f(s), 0) / win.length;
  const capture = avg((s) => s.captureFps);
  const encode = avg((s) => s.encodeFps);
  const drops = avg((s) => s.encoderBusy);
  const last = win[win.length - 1];
  const confirmedSoftware = last.hardware === false;
  let reason: PerfReason | null = null;
  if (drops >= 3) reason = 'encoder-drops';
  else if (capture >= targetFps * 0.85 && encode < Math.min(capture, targetFps) * 0.85) reason = 'encode-below-capture';
  else if (confirmedSoftware && last.height > (lightLevel ? 540 : 720)) reason = 'software-too-big';
  return { reason, confirmedSoftware, captureLimited: capture < targetFps * 0.85 };
}

// ---------------------------------------------------------------------------------------------
// Histograma de intervalos entre quadros (ms). Cada intervalo INDIVIDUAL entre quadros entregues pela
// captura cai num balde de 1 ms (0..100 ms; o último balde é "mais de 100 ms"). Somando os histogramas de
// vários segundos dá para calcular percentis REAIS de frame time (resolução de 1 ms), coisa que médias
// de 1 s por amostra não permitem.
// ---------------------------------------------------------------------------------------------
export const HIST_BUCKETS = 102;
export const newHist = (): number[] => new Array(HIST_BUCKETS).fill(0);

export function histAdd(h: number[], ms: number) {
  if (!Number.isFinite(ms) || ms < 0) return;
  h[Math.min(HIST_BUCKETS - 1, Math.floor(ms))]++;
}
export const histCount = (h: readonly number[]) => h.reduce((a, b) => a + b, 0);
export function histMerge(into: number[], from: readonly number[]) {
  for (let i = 0; i < HIST_BUCKETS; i++) into[i] += from[i] ?? 0;
}
/** Percentil `p` (0–100) em ms: limite superior do balde onde o percentil cai. null = sem intervalos. */
export function histPercentile(h: readonly number[], p: number): number | null {
  const total = histCount(h);
  if (!total) return null;
  const target = Math.ceil((p / 100) * total);
  let acc = 0;
  for (let i = 0; i < HIST_BUCKETS; i++) {
    acc += h[i];
    if (acc >= target) return i + 1;
  }
  return HIST_BUCKETS;
}
/** Forma compacta para o JSON exportado: [[ms, quantidade], ...] só dos baldes usados. */
export const histToSparse = (h: readonly number[]): [number, number][] => h.flatMap((c, i) => (c ? [[i, c] as [number, number]] : []));
export function histFromSparse(sp: readonly (readonly [number, number])[] | null | undefined): number[] {
  const h = newHist();
  for (const [i, c] of sp ?? []) if (i >= 0 && i < HIST_BUCKETS && Number.isFinite(c)) h[i] += c;
  return h;
}
