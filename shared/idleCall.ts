/** Proteção contra chamadas abandonadas (servidor: server/src/idleCall.ts; app: client/src/voice/idleCall.ts). */

/** off: desligada · observe: só conta quem teria saído, sem avisar nem tirar ninguém · on: avisa e tira */
export const IDLE_MODES = ['off', 'observe', 'on'] as const;
export type IdleMode = (typeof IDLE_MODES)[number];

export interface IdleWarning {
  id: number;
  /** prazo com o aviso na tela (o servidor devolve o prazo de verdade quando o aparelho confirma) */
  ms: number;
}

/** visible: na tela · alerted: em segundo plano, mas tocou som ou mostrou notificação · none: a pessoa não tinha como perceber */
export type IdleSeen = 'visible' | 'alerted' | 'none';
