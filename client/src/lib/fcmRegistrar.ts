/**
 * Registro do token FCM do app Android (N4.2), sem dependências do navegador (testável no Node: e2e/fcm-registrar.mts).
 *
 * Segurança entre contas, em três camadas:
 *  1. GERAÇÃO: sair, trocar de conta ou começar outro registro invalida tudo o que estava em andamento; uma resposta atrasada é ignorada;
 *  2. ÉPOCA do app nativo: a associação só é guardada se a época não mudou desde o início do registro (o nativo recusa senão);
 *  3. ORDEM (seq) no servidor: um registro atrasado, mesmo com sessão válida, não desfaz um mais novo.
 * O token só passa da ponte nativa para o servidor (nunca é guardado nem registrado em log aqui).
 */

export interface FcmBridge {
  fcmAvailable(): boolean;
  notificationPermission(): string;
  requestNotificationPermission(): void;
  fcmEpoch(): number;
  fcmNextSeq(): number;
  fcmRequestToken(id: number): void;
  fcmGetBinding(id: number): void;
  fcmSetBinding(binding: string, epoch: number): boolean;
  fcmClear(): void;
}

export type FcmRegState = 'idle' | 'unavailable' | 'disabled' | 'registered' | 'permission_denied' | 'revoked' | 'error';

export interface RegistrarDeps {
  bridge: FcmBridge;
  /** chamadas autenticadas à API (lança erro com `status` em falha HTTP) */
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body: unknown): Promise<T>;
  installId(): string;
  /** conta logada agora (id) ou null */
  account(): string | null;
  /** escuta eventos da ponte (window.addEventListener no app) */
  listen(event: string, fn: (detail: unknown) => void): () => void;
  appVersion?: string | null;
  timeoutMs?: number;
}

type Outcome = FcmRegState | 'stale' | 'skipped';
const errStatus = (e: unknown) => (e as { status?: number })?.status ?? 0;

export function createFcmRegistrar(d: RegistrarDeps) {
  let generation = 0;
  let reqId = 0;
  let state: FcmRegState = 'idle';
  const subs = new Set<(s: FcmRegState) => void>();
  const set = (s: FcmRegState): FcmRegState => {
    state = s;
    subs.forEach((f) => f(s));
    return s;
  };

  /** pede algo à ponte nativa e espera a resposta (evento com o mesmo id), com prazo */
  const ask = <T extends string>(event: string, call: (id: number) => void, key: string): Promise<T | null> =>
    new Promise((resolve) => {
      const id = ++reqId;
      let done = false;
      const stop = d.listen(event, (detail) => {
        const x = detail as { id?: number } & Record<string, unknown>;
        if (done || x?.id !== id) return;
        done = true;
        stop();
        resolve(typeof x[key] === 'string' ? (x[key] as T) : null);
      });
      setTimeout(() => {
        if (done) return;
        done = true;
        stop();
        resolve(null);
      }, d.timeoutMs ?? 15_000);
      try {
        call(id);
      } catch {
        done = true;
        stop();
        resolve(null);
      }
    });

  const available = () => {
    try {
      return !!d.bridge.fcmAvailable();
    } catch {
      return false;
    }
  };

  /** Registra (ou renova) o token desta instalação para a conta atual. `reauthorize` só com gesto explícito da pessoa. */
  async function sync(opts: { reauthorize?: boolean } = {}): Promise<Outcome> {
    if (!available()) return set('unavailable');
    const acct = d.account();
    if (!acct) return 'skipped';
    const gen = ++generation;
    const epoch = d.bridge.fcmEpoch();
    const stale = () => gen !== generation || d.account() !== acct || d.bridge.fcmEpoch() !== epoch;
    try {
      // FCM desligado no servidor: nem gera token (não conversa com o Google)
      const cfg = await d.get<{ enabled: boolean }>('/devices/fcm/config');
      if (stale()) return 'stale';
      if (!cfg.enabled) {
        await forgetIfBound();
        return set('disabled');
      }
    } catch (e) {
      if (stale()) return 'stale';
      return set(errStatus(e) === 404 ? 'disabled' : 'error');
    }
    const token = await ask<string>('resenha:fcm-token', (id) => d.bridge.fcmRequestToken(id), 'token');
    if (stale()) return 'stale';
    if (!token) return set('error');
    const seq = d.bridge.fcmNextSeq();
    if (seq < 0) return set('error');
    const permission = d.bridge.notificationPermission();
    let r: { ok: boolean; enabled: boolean; binding?: string };
    try {
      r = await d.post('/devices/fcm/register', {
        installId: d.installId(),
        token,
        permission: permission === 'granted' || permission === 'denied' ? permission : 'default',
        seq,
        ...(d.appVersion ? { appVersion: d.appVersion } : {}),
        ...(opts.reauthorize ? { reauthorize: true } : {}),
      });
    } catch (e) {
      if (stale()) return 'stale';
      // revogado pelo dono nesta sessão: fica desligado aqui até a pessoa ativar de novo (nada é recriado em silêncio)
      if (errStatus(e) === 409) {
        d.bridge.fcmClear();
        return set('revoked');
      }
      // o servidor já tem um registro mais novo deste aparelho: este ficou para trás
      if (errStatus(e) === 412) return 'stale';
      return set(errStatus(e) === 404 ? 'disabled' : 'error');
    }
    // RESPOSTA ATRASADA: saiu, trocou de conta ou outro registro começou enquanto este estava em andamento
    if (stale()) return 'stale';
    if (!r.enabled || !r.binding) {
      await forgetIfBound();
      return set('disabled');
    }
    if (!d.bridge.fcmSetBinding(r.binding, epoch)) return 'stale';
    return set(permission === 'granted' ? 'registered' : 'permission_denied');
  }

  async function forgetIfBound() {
    const b = await ask<string>('resenha:fcm-binding', (id) => d.bridge.fcmGetBinding(id), 'binding');
    if (b) d.bridge.fcmClear();
  }

  /** Confere no servidor se a associação guardada ainda vale (revogação em outro aparelho, sessão expirada). Se não vale, limpa tudo. */
  async function verify(): Promise<Outcome> {
    if (!available() || !d.account()) return 'skipped';
    const gen = generation;
    const binding = await ask<string>('resenha:fcm-binding', (id) => d.bridge.fcmGetBinding(id), 'binding');
    if (!binding || gen !== generation) return 'skipped';
    try {
      const r = await d.post<{ bound: boolean }>('/devices/fcm/status', { installId: d.installId(), binding });
      if (gen !== generation) return 'stale';
      if (!r.bound) {
        d.bridge.fcmClear();
        return set('revoked');
      }
      return state;
    } catch (e) {
      if (gen !== generation) return 'stale';
      if (errStatus(e) === 401) {
        d.bridge.fcmClear();
        return set('idle');
      }
      return 'skipped';
    }
  }

  /** Saiu da conta (ou trocou): invalida o que estiver em andamento e limpa a associação, os avisos e o token do aparelho. */
  function logout() {
    generation++;
    if (available()) d.bridge.fcmClear();
    set('idle');
  }

  return {
    sync,
    verify,
    logout,
    state: () => state,
    subscribe(fn: (s: FcmRegState) => void) {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
  };
}
