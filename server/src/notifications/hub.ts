import type { NotificationEngine, PublishInput } from './engine.ts';

/**
 * Ponto de contato LEVE entre os produtores de eventos (suporte, denúncias, cadastro, e-mail, backup...) e o motor.
 * Sem importar o motor em tempo de execução (evita dependência circular). Com o motor desligado (padrão), tudo aqui
 * é um "não faz nada" e NUNCA lança erro: um aviso não pode quebrar o fluxo de negócio.
 */
let instance: NotificationEngine | null = null;
export const getEngine = () => instance;
export const setEngine = (e: NotificationEngine | null) => void (instance = e);

/** Publica um evento. Sem motor ligado não faz nada. */
export async function notify(input: PublishInput): Promise<void> {
  try {
    await instance?.publish(input);
  } catch {
    /* publish() já registra; nunca propaga */
  }
}

/** Falha DEFINITIVA de envio de e-mail (conta para o aviso de "falhando repetidamente"). */
export async function notifyEmailFailure(): Promise<void> {
  try {
    await instance?.noteEmailFailure();
  } catch {
    /* nunca propaga */
  }
}
