import { api } from './api';
import { installId } from './push';
import { createFcmRegistrar, type FcmBridge, type FcmRegState } from './fcmRegistrar';

/**
 * Notificações nativas do app Android (FCM, N4.2). Só existe dentro do app Android com o Firebase configurado; em navegadores e no
 * Windows nada disto roda. A conta vem sempre da sessão (o servidor ignora qualquer id de conta).
 */
type Bridge = FcmBridge & { version?(): string };
const bridge = (): Bridge | undefined => {
  const b = (window as Window & { ResenhaAndroid?: Partial<Bridge> }).ResenhaAndroid;
  return b && typeof b.fcmAvailable === 'function' ? (b as Bridge) : undefined;
};

/** O app Android deste aparelho tem notificações nativas (então o Web Push da WebView não é oferecido: um canal por aparelho). */
export const hasNativePush = () => {
  try {
    return !!bridge()?.fcmAvailable();
  } catch {
    return false;
  }
};

let registrar: ReturnType<typeof createFcmRegistrar> | null = null;
let currentAccount: () => string | null = () => null;

export interface NativeOpen {
  openNotification(id: string): void;
  openSupport(id: string): void;
}

/** Depois de entrar: registra/renova o token e passa a escutar a ponte nativa (uma vez por abertura do app). */
export function initAndroidPush(account: () => string | null, open: NativeOpen) {
  const b = bridge();
  if (!b) return;
  currentAccount = account;
  if (!registrar) {
    const listen = (event: string, fn: (detail: unknown) => void) => {
      const h = (e: Event) => fn((e as CustomEvent).detail);
      window.addEventListener(event, h);
      return () => window.removeEventListener(event, h);
    };
    registrar = createFcmRegistrar({
      bridge: b,
      get: (p) => api(p),
      post: (p, body) => api(p, { body }),
      installId,
      account: () => currentAccount(),
      listen,
      appVersion: (() => {
        try {
          return b.version?.() ?? null;
        } catch {
          return null;
        }
      })(),
    });
    let lastVerify = 0;
    const verify = () => {
      if (Date.now() - lastVerify < 20_000) return;
      lastVerify = Date.now();
      void registrar?.verify();
    };
    // token novo (rotação) ou permissão mudou: registra de novo; voltou ao app ou a lista de aparelhos mudou: confere a associação
    window.addEventListener('resenha:fcm-rotated', () => void registrar?.sync());
    window.addEventListener('resenha:native-permission', () => void registrar?.sync());
    window.addEventListener('resenha:native-resume', verify);
    window.addEventListener('resenha:devices-changed', () => {
      lastVerify = 0;
      verify();
    });
    // toque numa notificação com o app aberto: abre no lugar (sem recarregar, sem derrubar a call). Só ids no formato fechado.
    window.addEventListener('resenha:native-open', (e) => {
      const d = (e as CustomEvent).detail as { n?: unknown; suporte?: unknown } | null;
      if (typeof d?.n === 'string' && /^[\w-]{1,64}$/.test(d.n)) open.openNotification(d.n);
      else if (typeof d?.suporte === 'string' && /^[\w-]{1,64}$/.test(d.suporte)) open.openSupport(d.suporte);
    });
  }
  void registrar.sync();
}

/** Saiu da conta: nada desta conta continua aparecendo neste aparelho (associação, avisos da bandeja e token apagados). */
export function androidPushLogout() {
  registrar?.logout();
}

/** "Ativar notificações neste aparelho" (gesto explícito): pede a permissão, se faltar, e autoriza de novo uma instalação revogada. */
export async function androidPushReauthorize(): Promise<FcmRegState | null> {
  const b = bridge();
  if (!b || !registrar) return null;
  if (b.notificationPermission() !== 'granted') b.requestNotificationPermission();
  const r = await registrar.sync({ reauthorize: true });
  return r === 'stale' || r === 'skipped' ? registrar.state() : r;
}

export const androidPushState = () => registrar?.state() ?? null;
export const onAndroidPushState = (fn: (s: FcmRegState) => void) => registrar?.subscribe(fn) ?? (() => {});
