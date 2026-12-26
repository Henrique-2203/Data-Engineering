import type { Db } from './db.ts';
import { isDbUnavailable } from './dbGuard.ts';

/**
 * Relógio único da manutenção. O Neon grátis só dorme depois de 5 minutos sem nenhuma consulta e cobra pelas horas acordado:
 * o que custa não é a quantidade de consultas, é ACORDAR o banco. Antes cada tarefa tinha o próprio relógio e, juntas, elas o
 * acordavam a cada 30 minutos, o dia inteiro, mesmo sem ninguém online.
 *
 * Agora cada tarefa diz duas coisas:
 *   - everyMs: de quanto em quanto tempo gostaria de rodar. Só roda nesse ritmo se alguém acabou de usar o banco (carona).
 *   - maxMs: o prazo que não pode passar. Vencido, roda mesmo com o banco dormindo, e leva junto as outras que já gostariam.
 * `pending` (na memória) evita consultar quando se sabe que não há nada a fazer.
 */
export interface Job {
  name: string;
  everyMs: number;
  maxMs: number | (() => number);
  /** primeira rodada depois de o servidor subir (padrão 30 s, junto com as outras) */
  firstMs?: number;
  /** não rodar logo que o servidor sobe: o prazo começa a contar na subida */
  skipBoot?: boolean;
  pending?: () => boolean;
  /** maior espera depois de falhar (padrão 1 h) */
  retryMaxMs?: number;
  /** recebe o banco "de fundo": o uso dele não conta como alguém usando o Resenha */
  run(db: Db): Promise<unknown>;
}
interface Entry extends Job {
  dueAt: number;
  lastAt: number;
  failures: number;
}

export const HOUR = 3600_000;
const TICK_MS = 15_000;
/** "alguém acabou de usar o banco": rodar agora quase não estende o tempo acordado */
const AWAKE_MS = 60_000;
const RETRY_MS = 5 * 60_000;

export class Maintenance {
  private jobs: Entry[] = [];
  private busy = false;
  private timer: ReturnType<typeof setInterval> | null = null;

  add(job: Job) {
    const now = Date.now();
    this.jobs.push({ ...job, dueAt: now + (job.firstMs ?? 30_000), lastAt: job.skipBoot ? now : 0, failures: 0 });
  }

  start(db: Db) {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(db), TICK_MS);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async tick(db: Db) {
    if (this.busy) return;
    this.busy = true;
    try {
      const now = Date.now();
      // (dueAt no futuro: primeira rodada ainda por vir, ou espera depois de uma falha)
      const ready = this.jobs.filter((j) => now >= j.dueAt && (j.pending?.() ?? true));
      const max = (j: Entry) => (typeof j.maxMs === 'function' ? j.maxMs() : j.maxMs);
      const late = ready.some((j) => !j.lastAt || j.failures > 0 || now - j.lastAt >= max(j));
      if (!late && now - db.meter.lastUseAt > AWAKE_MS) return;
      for (const j of ready) {
        if (j.lastAt && !j.failures && now - j.lastAt < Math.min(j.everyMs, max(j))) continue;
        try {
          await j.run(db.background);
          j.lastAt = Date.now();
          j.dueAt = 0;
          j.failures = 0;
        } catch (err) {
          // falhou: a tarefa continua devendo, com espera crescente (5 min até 1 h)
          j.failures++;
          j.dueAt = Date.now() + Math.min(j.retryMaxMs ?? HOUR, RETRY_MS * 2 ** Math.min(6, j.failures - 1));
          console.warn(`[manutenção] ${j.name} falhou (${j.failures}x)`, isDbUnavailable(err) ? (err as Error).message : err);
        }
      }
    } finally {
      this.busy = false;
    }
  }
}

export const maintenance = new Maintenance();

/**
 * Relógio de avisos com hora marcada (eventos e /lembrar): guarda na memória quando é o próximo e só consulta o banco quando
 * ele chega ou quando algo muda. Falhou, tenta de novo com espera crescente, no máximo de 5 em 5 min (os avisos de evento valem
 * até 30 min depois da hora).
 */
export function dueClock(o: { name: string; tickMs: number; next(): Promise<string | null | undefined>; fire(): Promise<void> }) {
  let nextAt = Number.POSITIVE_INFINITY;
  let version = 1; // muda a cada aviso de "mudou algo"
  let loadedVersion = 0;
  let busy = false;
  let failures = 0;
  let retryAt = 0;
  const refresh = async () => {
    // anota a versão ANTES de consultar: o que mudar durante a consulta provoca outra leitura (antes esse aviso se perdia)
    const v = version;
    const t = await o.next();
    nextAt = t ? new Date(t).getTime() : Number.POSITIVE_INFINITY;
    loadedVersion = v;
  };
  const tick = async () => {
    if (busy || Date.now() < retryAt) return;
    if (loadedVersion === version && nextAt > Date.now()) return;
    busy = true;
    try {
      if (loadedVersion !== version) await refresh();
      if (nextAt <= Date.now()) {
        await o.fire();
        await refresh();
      }
      failures = 0;
      retryAt = 0;
    } catch (err) {
      failures++;
      retryAt = Date.now() + Math.min(5 * 60_000, 30_000 * 2 ** Math.min(6, failures - 1));
      console.warn(`[${o.name}]`, isDbUnavailable(err) ? (err as Error).message : err);
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(() => void tick(), o.tickMs);
  timer.unref?.();
  return { changed: () => void version++, refresh, stop: () => clearInterval(timer) };
}
