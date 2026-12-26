import type { Db } from './db.ts';

/**
 * Proteção em volta do banco (Neon grátis: dorme depois de 5 min sem consultas e tem cota de horas por mês).
 *
 * 1. Anota, só na memória, quando o banco foi usado pela última vez por causa de PESSOAS (a faxina não conta): a
 *    manutenção aproveita os momentos em que ele já está acordado (ver maintenance.ts).
 * 2. Banco fora do ar ou com a cota esgotada (SQLSTATE 53000): depois de 3 falhas seguidas, para de insistir por 1 s, 2 s,
 *    4 s... até 30 s, deixando passar UMA consulta de teste por vez. O erro continua chegando a quem pediu (nada é
 *    escondido nem dado como feito); só não vira uma avalanche de tentativas.
 */
export class DbUnavailableError extends Error {
  constructor(public code: string) {
    super(`Banco de dados indisponível (${code}).`);
  }
}

// Só falhas em que o banco INTEIRO não responde. Ficam de fora 53100 (disco cheio) e 53200 (memória de uma consulta):
// nesses casos as leituras continuam funcionando e não podem ser barradas.
const DOWN_CODES = new Set(['53000', '53300', '57P01', '57P02', '57P03', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE', 'EHOSTUNREACH']);
const DOWN_TEXT = /connection terminated|timeout exceeded when trying to connect|compute time quota/i;

/** código da indisponibilidade, ou null se o erro é de outra natureza (SQL errado, valor repetido, regra da tabela...) */
export function unavailableCode(err: unknown): string | null {
  if (err instanceof DbUnavailableError) return err.code;
  const e = err as { code?: unknown; message?: unknown } | null;
  const code = typeof e?.code === 'string' ? e.code : '';
  if (DOWN_CODES.has(code) || code.startsWith('08')) return code;
  return DOWN_TEXT.test(String(e?.message ?? '')) ? code || 'CONEXAO' : null;
}
export const isDbUnavailable = (err: unknown) => unavailableCode(err) !== null;

const FAILURES_TO_OPEN = 3;
const MAX_WAIT_MS = 30_000;

/** comandos que podem mandar arquivo para a lixeira (gatilho no banco) ou deixar arquivo órfão */
const MAY_TRASH = /^\s*(?:with|delete|update)\b[\s\S]*\b(?:attachments|images|messages|channels|guilds|users)\b/i;

export class DbMeter {
  /** última consulta feita por causa de pessoas (não conta a manutenção) */
  lastUseAt = 0;
  lastOkAt = 0;
  lastErrorAt = 0;
  lastErrorCode: string | null = null;
  /** consultas desde que o servidor subiu */
  queries = 0;
  /** quantos comandos já podem ter criado trabalho para a faxina de arquivos */
  mayTrash = 0;
  private failures = 0;
  private openUntil = 0;
  private probing = false;

  constructor(private now: () => number = Date.now) {}

  /** null = ainda não se sabe; não faz consulta nenhuma, só conta o que as últimas mostraram */
  get up(): boolean | null {
    if (!this.lastOkAt && !this.lastErrorAt) return null;
    return this.failures === 0;
  }

  async run<T>(sql: string, background: boolean, fn: () => Promise<T>): Promise<T> {
    const probe = this.failures >= FAILURES_TO_OPEN;
    if (probe) {
      if (this.probing || this.now() < this.openUntil) throw new DbUnavailableError(this.lastErrorCode ?? 'CONEXAO');
      this.probing = true;
    }
    this.queries++;
    if (!background) this.lastUseAt = this.now();
    if (MAY_TRASH.test(sql)) this.mayTrash++;
    try {
      const out = await fn();
      this.ok();
      return out;
    } catch (err) {
      const code = unavailableCode(err);
      // o banco respondeu (mesmo que com erro de SQL): está no ar
      if (code === null) this.ok();
      else this.fail(code, probe);
      throw err;
    } finally {
      if (probe) this.probing = false;
    }
  }

  private ok() {
    if (this.failures >= FAILURES_TO_OPEN) console.warn('[db] o banco voltou a responder.');
    this.failures = 0;
    this.lastOkAt = this.now();
  }

  private fail(code: string, probe: boolean) {
    this.lastErrorAt = this.now();
    this.lastErrorCode = code;
    // já parado: só a consulta de teste aumenta a espera. As que estavam no ar quando o banco caiu falham todas juntas e são uma
    // queda só, não dezenas.
    if (this.failures >= FAILURES_TO_OPEN && !probe) return;
    this.failures++;
    if (this.failures < FAILURES_TO_OPEN) return;
    const wait = Math.min(MAX_WAIT_MS, 1000 * 2 ** Math.min(10, this.failures - FAILURES_TO_OPEN));
    this.openUntil = this.now() + wait;
    console.error(`[db] banco indisponível (${code}): nova tentativa em ${wait / 1000} s.`);
  }
}

/** Envolve o banco com o medidor. `background` é o mesmo banco, mas para a manutenção (não conta como uso). */
export function guardDb(inner: Omit<Db, 'meter' | 'background'>, meter = new DbMeter()): Db {
  const make = (background: boolean): Db => ({
    meter,
    background: undefined as unknown as Db,
    query: (sql, params) => meter.run(sql, background, () => inner.query(sql, params)),
    exec: (sql) => meter.run(sql, background, () => inner.exec(sql)),
    close: () => inner.close(),
    snapshot: (fn) => meter.run('snapshot', background, () => inner.snapshot(fn)),
  });
  const bg = make(true);
  bg.background = bg;
  const main = make(false);
  main.background = bg;
  return main;
}

/**
 * Subida do servidor com o banco temporariamente fora: tenta de novo por ~1 min antes de desistir. Antes caía na primeira
 * falha e a hospedagem reiniciava em sequência (cada reinício é uma nova rodada de consultas).
 */
export async function withBootRetry<T>(fn: () => Promise<T>, waits = [1000, 2000, 4000, 8000, 15_000, 30_000], sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (err) {
      const code = unavailableCode(err);
      if (code === null || i >= waits.length) throw err;
      console.error(`[db] o banco não respondeu na subida (${code}); tentativa ${i + 2} em ${waits[i] / 1000} s.`);
      await sleep(waits[i]);
    }
  }
}
