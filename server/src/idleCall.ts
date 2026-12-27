import type { VoiceState } from '../../shared/types.ts';
import { type IdleMode, type IdleSeen, type IdleWarning } from '../../shared/idleCall.ts';

/**
 * Proteção contra chamadas abandonadas: quem ficou SOZINHO na call por 30 min e sem atividade por 20 min vê "Ainda está por aí?" com
 * 2 min para responder; sem resposta, sai só da call (login e chat continuam).
 *
 * Tudo aqui é memória: nenhuma consulta ao banco. Quem decide é o servidor, e ele confere tudo de novo no instante da retirada.
 *
 * Nunca é motivo para sair: microfone mudo, janela minimizada ou aba escondida. Nunca conta como atividade: conexão viva, aba visível ou
 * microfone aberto. Na dúvida, a pessoa FICA:
 *  - câmera, transmissão, "assistir juntos"/DJ tocando, ligação chamando e jogo aberto (app de computador) suspendem a contagem;
 *  - o relógio dos 2 min só começa quando o aparelho confirma que mostrou o aviso. Com o Resenha em segundo plano, só vale se ele tocou som
 *    ou mostrou notificação, e o prazo passa a ser de 10 min. Sem confirmação (celular congelado, app antigo), não tira ninguém.
 */
export interface IdleLimits {
  aloneMs: number;
  inactiveMs: number;
  warnMs: number;
  hiddenWarnMs: number;
  /** aviso não confirmado pelo aparelho: quanto esperar pela confirmação, e quando oferecer de novo */
  ackMs: number;
  retryMs: number;
}

export const IDLE_COUNTERS = [
  'warned', 'unseen', 'continued', 'left', 'active', 'joined', 'removed',
  'would_warn', 'would_remove', 'would_remove_hidden', 'would_remove_back',
] as const;
export type IdleCounter = (typeof IDLE_COUNTERS)[number];

export interface IdleHost {
  /** todos em call agora */
  states(): Iterable<VoiceState>;
  /** algo em andamento que não pode ser interrompido */
  busy(s: VoiceState): boolean;
  /** o Resenha está visível em algum aparelho da pessoa (só para o contador de observação) */
  visible(userId: string): boolean;
  warn(socketId: string, w: IdleWarning): void;
  cancel(socketId: string, id: number): void;
  remove(socketId: string): void;
  count(c: IdleCounter): void;
}

interface Entry {
  state: VoiceState;
  aloneSince: number | null;
  activeAt: number;
  warning: { id: number; offeredAt: number; deadline: number | null; hidden: boolean } | null;
  retryAt: number;
  /** último aviso respondido: repetir a resposta (confirmação perdida no caminho) dá o mesmo "sim", sem reiniciar o prazo de novo */
  keptId: number;
  /** modo observação: quando o aviso teria aparecido, e se a pessoa já teria sido tirada */
  wouldWarnAt: number | null;
  wouldBeOut: boolean;
}

/** folga para um "continuar" clicado no último segundo que ainda está a caminho (a mesma espera do app: client/src/voice/idleCall.ts) */
const GRACE_MS = 5000;

export class IdleCallGuard {
  private entries = new Map<string, Entry>();
  private nextId = 1;
  private _mode: IdleMode = 'off';

  constructor(
    private host: IdleHost,
    private limits: IdleLimits,
    private now: () => number,
  ) {}

  get mode() {
    return this._mode;
  }

  /** Vale na hora. Desligar cancela os avisos que estiverem na tela. */
  setMode(mode: IdleMode) {
    if (mode === this._mode) return;
    for (const [sid, e] of this.entries) if (e.warning) this.host.cancel(sid, e.warning.id);
    this.entries.clear(); // recomeça a contagem do zero: ninguém sai por um tempo contado antes de ligar
    this._mode = mode;
    this.sync();
  }

  /** Alguém entrou ou saiu de alguma call. */
  sync() {
    if (this._mode === 'off') return;
    const now = this.now();
    const people = new Map<string, Set<string>>();
    const present = new Set<string>();
    const states = [...this.host.states()];
    for (const s of states) {
      present.add(s.socketId);
      (people.get(s.channelId) ?? people.set(s.channelId, new Set()).get(s.channelId)!).add(s.userId);
    }
    for (const [sid, e] of this.entries) {
      if (present.has(sid)) continue;
      if (e.warning) this.host.count('left');
      this.entries.delete(sid);
    }
    for (const s of states) {
      let e = this.entries.get(s.socketId);
      // entrou agora (ou trocou de call): tudo começa do zero
      if (!e || e.state !== s) this.entries.set(s.socketId, (e = { state: s, aloneSince: null, activeAt: now, warning: null, retryAt: 0, keptId: 0, wouldWarnAt: null, wouldBeOut: false }));
      if (people.get(s.channelId)!.size > 1) {
        if (e.warning) this.host.count('joined');
        this.reset(e, now);
        e.aloneSince = null;
      } else e.aloneSince ??= now;
    }
  }

  private reset(e: Entry, now: number) {
    if (e.warning) this.host.cancel(e.state.socketId, e.warning.id);
    if (e.wouldBeOut) this.host.count('would_remove_back'); // estava por aí: a retirada teria sido um engano (ou um amigo chegou)
    e.warning = null;
    e.wouldWarnAt = null;
    e.wouldBeOut = false;
    e.retryAt = 0;
    e.activeAt = now;
  }

  /** Falou, clicou, digitou, mudou o microfone, mandou mensagem... */
  activity(socketId: string) {
    const e = this.entries.get(socketId);
    if (!e) return;
    if (e.warning) this.host.count('active');
    this.reset(e, this.now());
  }

  /** O mesmo, quando só se sabe a conta (mensagem mandada por outro aparelho). */
  activityOf(userId: string) {
    for (const [sid, e] of this.entries) if (e.state.userId === userId) this.activity(sid);
  }

  /** O aparelho conta se o aviso foi percebido. Devolve quanto falta (ms), ou null se o aviso não vale mais. */
  seen(socketId: string, id: number, how: IdleSeen): number | null {
    const e = this.entries.get(socketId);
    const w = e?.warning;
    if (!e || !w || w.id !== id) return null;
    const now = this.now();
    if (w.deadline === null) {
      if (how === 'none') {
        this.unseen(e, now);
        return null;
      }
      w.hidden = how === 'alerted';
      w.deadline = now + (w.hidden ? this.limits.hiddenWarnMs : this.limits.warnMs);
    } else if (w.hidden && how === 'visible') {
      // voltou para a janela com o prazo no fim: garante os 2 min inteiros na tela (uma vez só; ver a tela não é atividade)
      w.hidden = false;
      w.deadline = Math.max(w.deadline, now + this.limits.warnMs);
    }
    return Math.max(0, w.deadline - now);
  }

  /** "Continuar na chamada": recomeça o período inteiro. */
  keep(socketId: string, id: number) {
    const e = this.entries.get(socketId);
    if (e && e.keptId === id) return true;
    if (!e?.warning || e.warning.id !== id) return false;
    e.keptId = id;
    this.host.count('continued');
    this.reset(e, this.now());
    e.aloneSince = this.now();
    return true;
  }

  private unseen(e: Entry, now: number) {
    this.host.count('unseen');
    if (e.warning) this.host.cancel(e.state.socketId, e.warning.id);
    e.warning = null;
    e.retryAt = now + this.limits.retryMs;
  }

  /** Está mesmo sozinha, parada e sem nada em andamento, agora? */
  private abandoned(e: Entry, now: number) {
    return e.aloneSince !== null && now - e.aloneSince >= this.limits.aloneMs && now - e.activeAt >= this.limits.inactiveMs;
  }

  /** Relógio (a cada 2 s, só com alguém em call e a proteção ligada). */
  tick() {
    if (this._mode === 'off') return;
    this.sync();
    const now = this.now();
    for (const [sid, e] of [...this.entries]) {
      if (e.aloneSince === null) continue;
      if (this.host.busy(e.state)) {
        // enquanto durar, conta como presença: ao acabar, ainda há 20 min pela frente
        this.reset(e, now);
        continue;
      }
      if (!this.abandoned(e, now)) continue;

      if (this._mode === 'observe') {
        if (e.wouldWarnAt === null) {
          e.wouldWarnAt = now;
          this.host.count('would_warn');
        } else if (!e.wouldBeOut && now - e.wouldWarnAt >= this.limits.warnMs) {
          e.wouldBeOut = true;
          this.host.count('would_remove');
          if (!this.host.visible(e.state.userId)) this.host.count('would_remove_hidden');
        }
        continue;
      }

      const w = e.warning;
      if (!w) {
        if (now < e.retryAt) continue;
        e.warning = { id: this.nextId++, offeredAt: now, deadline: null, hidden: false };
        this.host.count('warned');
        this.host.warn(sid, { id: e.warning.id, ms: this.limits.warnMs });
      } else if (w.deadline === null) {
        if (now - w.offeredAt >= this.limits.ackMs) this.unseen(e, now);
      } else if (now >= w.deadline + GRACE_MS) {
        this.host.count('removed');
        this.entries.delete(sid);
        this.host.remove(sid);
      }
    }
  }
}
