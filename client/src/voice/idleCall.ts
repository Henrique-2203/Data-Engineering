import type { Socket } from 'socket.io-client';
import { create } from 'zustand';
import type { IdleSeen, IdleWarning } from '../../../shared/idleCall';
import { getSocket } from '../lib/socket';
import { notificationsSupported } from '../lib/notify';
import { alertSound } from '../lib/sounds';
import { useVoice } from '../store/voice';
import { SpeechActivity } from './speechActivity';

/**
 * Lado do app da proteção contra chamadas abandonadas (quem decide é o servidor: server/src/idleCall.ts).
 * 1) enquanto a proteção está ligada, conta ao servidor, no máximo 1 vez por minuto, que a pessoa falou ou mexeu no Resenha (só isso:
 *    nenhum áudio, nenhuma tecla);
 * 2) mostra "Ainda está por aí?" e diz ao servidor se deu para perceber: na tela, por som/notificação, ou não deu.
 */
export const useIdleCall = create<{
  warning: { id: number; endsAt: number } | null;
  /** canal de onde a pessoa saiu por falta de atividade (para voltar com um clique) */
  left: string | null;
}>(() => ({ warning: null, left: null }));

const REPORT_MS = 60_000;
let on = false;
let lastReport = -Infinity;
let trailing: ReturnType<typeof setTimeout> | null = null;
let nudge: ReturnType<typeof setInterval> | null = null;
let notification: Notification | null = null;
const speech = new SpeechActivity();

/** Tela na frente da pessoa? No app de computador a janela minimizada continua "visível" para o navegador: por isso olha o foco também. */
const inFront = () => document.visibilityState === 'visible' && document.hasFocus();

function activity() {
  if (!on || useVoice.getState().status !== 'connected') return;
  const wait = lastReport + REPORT_MS - performance.now();
  // com o aviso aberto, avisa na hora
  if (wait > 0 && !useIdleCall.getState().warning) {
    // no fim do minuto conta de novo: o servidor nunca acha que a pessoa parou antes da hora
    trailing ??= setTimeout(send, wait);
    return;
  }
  send();
}
function send() {
  if (trailing) clearTimeout(trailing);
  trailing = null;
  if (!on || useVoice.getState().status !== 'connected') return;
  lastReport = performance.now();
  getSocket()?.emit('voice:activity');
}

/** medição do próprio microfone (a mesma do indicador de fala; mudo nunca chega aqui como som) */
export function idleSpeech(speaking: boolean, now: number, rms: number) {
  if (on && speech.feed(speaking, now, 20 * Math.log10(Math.max(rms, 1e-5)))) activity();
}

export function setIdleGuard(active: boolean) {
  on = active;
  if (on) return;
  if (trailing) clearTimeout(trailing);
  trailing = null;
  closeWarning();
}

/** saiu da call (ou caiu a conexão): nada de aviso pendurado na tela */
export function closeWarning(id?: number) {
  const { warning } = useIdleCall.getState();
  if (id !== undefined && warning && warning.id !== id) return;
  if (nudge) clearInterval(nudge);
  nudge = null;
  notification?.close();
  notification = null;
  if (warning) useIdleCall.setState({ warning: null });
}

function tellSeen(id: number, how: IdleSeen) {
  getSocket()
    ?.timeout(10_000)
    .emit('voice:idle-seen', { id, how }, (err: unknown, r?: { ms: number | null }) => {
      const { warning } = useIdleCall.getState();
      if (err || warning?.id !== id) return;
      if (typeof r?.ms !== 'number') return closeWarning(id);
      useIdleCall.setState({ warning: { id, endsAt: performance.now() + r.ms } });
    });
}

async function alertOutside(): Promise<boolean> {
  const { notifications } = useVoice.getState().settings;
  let shown = false;
  if (notifications && notificationsSupported() && Notification.permission === 'granted') {
    try {
      // (no Android o navegador não deixa criar notificação assim e lança erro: fica o som)
      notification?.close();
      notification = new Notification('Ainda está por aí?', {
        body: 'Só tem você na call há um tempo. Abra o Resenha para continuar nela.',
        icon: '/icon.svg',
        tag: 'resenha-idle-call',
      });
      notification.onclick = () => window.focus();
      shown = true;
    } catch {
      /* sem suporte */
    }
  }
  return (await alertSound()) || shown;
}

async function onWarning(w: IdleWarning) {
  if (useVoice.getState().status !== 'connected') return;
  closeWarning();
  useIdleCall.setState({ warning: { id: w.id, endsAt: performance.now() + w.ms } });
  if (inFront()) {
    void alertSound();
    // só conta como "na tela" depois que o navegador desenhou de verdade
    const drawn = await new Promise<boolean>((resolve) => {
      setTimeout(() => resolve(false), 2000);
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
    });
    if (useIdleCall.getState().warning?.id !== w.id) return;
    if (drawn && inFront()) return tellSeen(w.id, 'visible');
  }
  const heard = await alertOutside();
  if (useIdleCall.getState().warning?.id !== w.id) return;
  tellSeen(w.id, inFront() ? 'visible' : heard ? 'alerted' : 'none');
  if (heard) nudge = setInterval(() => !inFront() && void alertSound(), 60_000);
}

export function keepCall() {
  const { warning } = useIdleCall.getState();
  if (!warning) return;
  getSocket()?.emit('voice:idle-keep', { id: warning.id });
  closeWarning();
}

export function bindIdleCall(socket: Socket) {
  socket.on('voice:idle-mode', (m: { on: boolean }) => setIdleGuard(m.on));
  socket.on('voice:idle-warning', (w: IdleWarning) => void onWarning(w));
  socket.on('voice:idle-cancel', ({ id }: { id: number }) => closeWarning(id));
  socket.on('disconnect', () => closeWarning());
}

if (typeof document !== 'undefined') {
  // o que é feito dentro do próprio aviso não conta aqui: os botões dele respondem ao servidor
  const onInput = (e: Event) => {
    if (e.isTrusted && !(e.target instanceof Element && e.target.closest('.idle-call'))) activity();
  };
  for (const type of ['pointerdown', 'keydown', 'wheel'] as const) document.addEventListener(type, onInput, { capture: true, passive: true });
  // voltou para a janela com o aviso aberto: o servidor garante os 2 minutos na tela
  const back = () => {
    const { warning } = useIdleCall.getState();
    if (warning && inFront()) tellSeen(warning.id, 'visible');
  };
  document.addEventListener('visibilitychange', back);
  window.addEventListener('focus', back);
}
