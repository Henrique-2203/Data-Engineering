import { create } from 'zustand';
import type { Socket } from 'socket.io-client';
import type { NotificationItem, NotificationSocketEvent } from '../../../shared/notifications';
import { ApiError } from '../lib/api';
import { notificationsApi } from '../lib/notificationsApi';
import { openModal, useApp } from './app';
import { opsChangedSoon } from './founderOps';

/**
 * Notificações administrativas no cliente. REGRAS (docs/NOTIFICATION-ENGINE.md §6.3):
 *  - a API é a fonte da verdade; o Socket.IO só avisa "tem novidade" (eventos duplicados/fora de ordem são normais);
 *  - tudo é deduplicado por `id`; leitura nunca "desfaz" (lido continua lido);
 *  - recuperação com `after` segue `nextAfter` até `hasMore=false` e só então adota o `resumeCursor` da ÚLTIMA página;
 *  - os cursores de retomada (resumeCursor/readCursor) NÃO andam por causa de filtros visuais nem da paginação histórica;
 *  - o `unread` dos eventos e das páginas é só informativo: o contador do sino vem de GET /unread-count (escopo admin);
 *  - nada é gravado em disco: trocar de conta/sair zera tudo e descarta respostas atrasadas (geração).
 * O que NÃO é feito: polling. A sincronização acontece ao abrir, ao (re)conectar, ao voltar para a aba depois de um tempo e
 * (debounce) quando o servidor avisa que chegou algo.
 */
export type EngineState = 'unknown' | 'loading' | 'off' | 'denied' | 'error' | 'ready';
export type StoredNotification = NotificationItem & { partial?: boolean };

interface NState {
  gen: number;
  engine: EngineState;
  error: string | null;
  byId: Record<string, StoredNotification>;
  /** não lidas ADMINISTRATIVAS (null = ainda não se sabe; nunca mostrar 0 nesse caso) */
  unreadAdmin: number | null;
  resumeCursor: string | null;
  readCursor: string | null;
  syncing: boolean;
  lastSyncAt: number | null;
  syncError: string | null;
}

const EMPTY: Omit<NState, 'gen'> = { engine: 'unknown', error: null, byId: {}, unreadAdmin: null, resumeCursor: null, readCursor: null, syncing: false, lastSyncAt: null, syncError: null };
export const useNotifications = create<NState>(() => ({ gen: 0, ...EMPTY }));
const set = useNotifications.setState;
const get = useNotifications.getState;

const MAX_ITEMS = 1200;
const KEEP_ITEMS = 1000;

const keyOf = (n: { createdAt: string; id: string }) => `${n.createdAt}|${n.id}`;
/** mais novo primeiro (mesma ordem do servidor: created_at desc, id desc) */
export const byNewest = (a: { createdAt: string; id: string }, b: { createdAt: string; id: string }) => (keyOf(a) < keyOf(b) ? 1 : keyOf(a) > keyOf(b) ? -1 : 0);

/** Junta itens ao estado, deduplicando por id. Versão do servidor vale mais que a parcial do evento; lido nunca volta a não lido. */
export function ingest(items: NotificationItem[], gen = get().gen) {
  if (!items.length || gen !== get().gen) return;
  const byId = { ...get().byId };
  for (const it of items) {
    const old = byId[it.id];
    byId[it.id] = old && !old.partial && old.read && !it.read ? { ...it, read: true, readAt: old.readAt } : it;
  }
  const ids = Object.keys(byId);
  if (ids.length > MAX_ITEMS) {
    const keep = new Set(Object.values(byId).sort(byNewest).slice(0, KEEP_ITEMS).map((n) => n.id));
    for (const id of ids) if (!keep.has(id)) delete byId[id];
  }
  set({ byId });
}

export function applyRead(ids: string[], readAt: string | null = null) {
  const byId = get().byId;
  let changed = false;
  const next = { ...byId };
  for (const id of ids) {
    const n = next[id];
    if (n && !n.read) {
      next[id] = { ...n, read: true, readAt: readAt ?? new Date().toISOString() };
      changed = true;
    }
  }
  if (changed) set({ byId: next });
}

/** Erros que dizem algo sobre o motor/permissão (e não sobre a rede). */
function classify(err: unknown): EngineState | null {
  if (err instanceof ApiError) {
    if (err.status === 404) return 'off';
    if (err.status === 403) return 'denied';
  }
  return null;
}
const message = (err: unknown) => (err instanceof ApiError && err.status === 0 ? 'Sem conexão com o servidor.' : err instanceof Error ? err.message : 'Falha ao consultar as notificações.');

/** Troca de conta, logout ou revogação: apaga tudo e invalida respostas em andamento. */
export function resetNotifications() {
  clearTimeout(syncTimer);
  clearTimeout(unreadTimer);
  syncAgain = false;
  set({ gen: get().gen + 1, ...EMPTY });
}

let unreadSeq = 0;
/** Contador do sino = GET /unread-count (escopo admin). Só vale a resposta mais recente. */
export async function refreshUnread() {
  const gen = get().gen;
  const seq = ++unreadSeq;
  try {
    const r = await notificationsApi.unreadCount();
    if (gen !== get().gen || seq !== unreadSeq) return;
    set({ unreadAdmin: r.byScope.admin });
  } catch (err) {
    if (gen !== get().gen) return;
    const c = classify(err);
    if (c) set({ engine: c, unreadAdmin: null });
  }
}

let unreadTimer: ReturnType<typeof setTimeout> | undefined;
const refreshUnreadSoon = () => {
  clearTimeout(unreadTimer);
  unreadTimer = setTimeout(() => void refreshUnread(), 400);
};

/** Primeira carga: status do motor, contador real e a página mais nova (guarda os cursores de retomada pela PRIMEIRA vez). */
export async function initNotifications() {
  const app = useApp.getState();
  if (!app.me || !app.isPlatformAdmin) return resetNotifications();
  const gen = get().gen;
  if (get().engine === 'loading') return;
  set({ engine: 'loading', error: null });
  try {
    const st = await notificationsApi.status();
    if (gen !== get().gen) return;
    if (!st.enabled) return set({ engine: 'off' });
    if (!st.staff) return set({ engine: 'denied' });
    const [page] = await Promise.all([notificationsApi.list({ scope: 'admin', limit: 20 }), refreshUnread()]);
    if (gen !== get().gen) return;
    ingest(page.items, gen);
    // cursores de retomada: só aqui, na primeira página (as seguintes não podem adotá-los)
    set((s) => ({ engine: 'ready', resumeCursor: s.resumeCursor ?? page.resumeCursor, readCursor: s.readCursor ?? page.readCursor, lastSyncAt: Date.now(), syncError: null }));
  } catch (err) {
    if (gen !== get().gen) return;
    set({ engine: classify(err) ?? 'error', error: message(err) });
  }
}

let syncAgain = false;
let syncTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Recuperação (§6.3): páginas em ordem crescente a partir do resumeCursor, até hasMore=false; só na última página adota o novo
 * resumeCursor. Depois aplica mudanças de leitura (outro aparelho) e confere o contador. Uma execução por vez (pedidos novos
 * durante a execução viram UMA repetição no fim).
 */
export async function syncNotifications() {
  const s0 = get();
  if (s0.engine === 'off' || s0.engine === 'denied' || !useApp.getState().isPlatformAdmin) return;
  if (s0.engine !== 'ready' || !s0.resumeCursor) return void (await initNotifications());
  if (s0.syncing) {
    syncAgain = true;
    return;
  }
  const gen = s0.gen;
  set({ syncing: true });
  try {
    // permissão revogada no meio do uso: o servidor já nega tudo; aqui a interface passa a dizer isso
    const st = await notificationsApi.status();
    if (gen !== get().gen) return;
    if (!st.enabled || !st.staff) return set({ engine: st.enabled ? 'denied' : 'off', unreadAdmin: null, byId: {}, resumeCursor: null, readCursor: null });
    let cursor = s0.resumeCursor;
    let nextResume: string | null = null;
    for (let guard = 0; guard < 100; guard++) {
      const page = await notificationsApi.recover(cursor, 'admin');
      if (gen !== get().gen) return;
      ingest(page.items, gen);
      if (!page.hasMore) {
        nextResume = page.resumeCursor;
        break;
      }
      if (!page.nextAfter) break;
      cursor = page.nextAfter;
    }
    if (nextResume) set({ resumeCursor: nextResume });
    // leitura em outro aparelho
    let since = get().readCursor;
    if (since) {
      let nextRead: string | null = null;
      for (let guard = 0; guard < 100; guard++) {
        const rp = await notificationsApi.readChanges(since);
        if (gen !== get().gen) return;
        applyRead(rp.items.map((x) => x.id), null);
        for (const x of rp.items) {
          const n = get().byId[x.id];
          if (n && n.read && !n.readAt) set({ byId: { ...get().byId, [x.id]: { ...n, readAt: x.readAt } } });
        }
        if (!rp.hasMore) {
          nextRead = rp.readCursor;
          break;
        }
        since = rp.next;
      }
      if (nextRead) set({ readCursor: nextRead });
    }
    await refreshUnread();
    if (gen === get().gen) set({ lastSyncAt: Date.now(), syncError: null });
  } catch (err) {
    if (gen !== get().gen) return;
    const c = classify(err);
    if (c) set({ engine: c, unreadAdmin: null });
    else set({ syncError: message(err) });
  } finally {
    if (gen === get().gen) {
      set({ syncing: false });
      if (syncAgain) {
        syncAgain = false;
        void syncNotifications();
      }
    }
  }
}

/** vários eventos seguidos (rajada) viram UMA recuperação */
const syncSoon = () => {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => void syncNotifications(), 350);
};

/** Marca como lidas (só depois que o servidor confirma) e confere o contador real. */
export async function markRead(ids: string[]) {
  const unread = ids.filter((id) => get().byId[id] && !get().byId[id].read);
  if (!unread.length) return true;
  const gen = get().gen;
  await notificationsApi.markRead(unread.slice(0, 100));
  if (gen !== get().gen) return false;
  applyRead(unread.slice(0, 100));
  void refreshUnread();
  return true;
}

/** "Marcar tudo": só o escopo administrativo. */
export async function markAllAdminRead() {
  const gen = get().gen;
  await notificationsApi.markAllAdminRead();
  if (gen !== get().gen) return;
  applyRead(Object.values(get().byId).filter((n) => n.scope === 'admin' && !n.read).map((n) => n.id));
  void refreshUnread();
}

/** Liga os eventos do Socket.IO desta conexão (o socket antigo perde os ouvintes em disconnectSocket: não acumula). */
export function bindNotificationSocket(s: Socket) {
  s.on('notification:new', (ev: NotificationSocketEvent) => {
    if (!useApp.getState().isPlatformAdmin || !ev || ev.scope !== 'admin' || typeof ev.id !== 'string') return;
    // o evento é só um aviso (sem entityId nem estado de leitura): guarda a versão parcial e deixa a API completar
    if (!get().byId[ev.id]) {
      const partial: StoredNotification = { id: ev.id, scope: ev.scope, category: ev.category, priority: ev.priority, title: ev.title, body: ev.body, target: ev.target, entityId: null, groupKey: null, read: false, createdAt: ev.createdAt, readAt: null, expiresAt: null, partial: true };
      ingest([partial]);
    }
    syncSoon();
  });
  // a central de operações mudou (ação de outro aparelho, nova ocorrência, recuperação): recarrega só se o Founder Center estiver aberto
  s.on('ops:changed', () => {
    if (useApp.getState().isPlatformAdmin) opsChangedSoon();
  });
  s.on('notification:read', (ev: { ids?: string[] }) => {
    if (!useApp.getState().isPlatformAdmin) return;
    if (Array.isArray(ev?.ids)) applyRead(ev.ids.filter((x) => typeof x === 'string'));
    refreshUnreadSoon();
  });
}

const NID = /^[\w-]{1,64}$/;
export const isNotificationId = (v: unknown): v is string => typeof v === 'string' && NID.test(v);

/**
 * Toque numa notificação (service worker ou /app?n=ID): abre o Founder Center já no detalhe. Só para a equipe; para os demais
 * não acontece nada (nem mensagem). O detalhe é consultado no servidor, que autoriza (outra conta/expirada = resposta segura).
 */
export function openNotificationById(id: unknown) {
  if (!isNotificationId(id) || !useApp.getState().isPlatformAdmin) return;
  openModal({ kind: 'founder', tab: 'alerts', notificationId: id });
}

/** (Re)conectou: recupera o que o Socket.IO não entregou. */
export function onNotificationSocketReady() {
  if (!useApp.getState().isPlatformAdmin) return;
  if (get().engine === 'unknown' || get().engine === 'error') void initNotifications();
  else void syncNotifications();
}

/** Voltar para a aba depois de um tempo: confere (sem timer de fundo). */
let hiddenAt = 0;
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt > 60_000 && get().engine === 'ready') void syncNotifications();
  });
}

// trocar de conta/sair/perder o privilégio apaga tudo (nada de notificação administrativa sobrando na memória)
let lastUser: string | null = null;
let lastAdmin = false;
useApp.subscribe((s) => {
  const user = s.me?.id ?? null;
  if (user !== lastUser || s.isPlatformAdmin !== lastAdmin) {
    const hadState = lastUser !== null;
    lastUser = user;
    lastAdmin = s.isPlatformAdmin;
    if (hadState || !s.isPlatformAdmin) resetNotifications();
    if (user && s.isPlatformAdmin) void initNotifications();
  }
});
