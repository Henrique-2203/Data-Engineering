// Service worker do Resenha: só cuida das notificações no celular / com o site fechado (web push).
// Não guarda cache de nada: o site continua sempre na versão mais nova.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: 'Resenha', body: event.data ? event.data.text() : '' };
  }
  event.waitUntil(
    (async () => {
      // se o Resenha está aberto e visível nesta conversa, não precisa avisar
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const visible = windows.some((w) => w.visibilityState === 'visible' && w.focused);
      // Notification Engine: P0, P1 e P2 (crítico, urgente, pendência) NÃO são calados só porque há uma janela aberta
      // (poderia ser outra aba/computador da mesma conta); o servidor já decide quando avisar
      const urgent = data.kind === 'engine' && typeof data.priority === 'number' && data.priority <= 2;
      if (visible && data.kind !== 'test' && !urgent) return;
      await self.registration.showNotification(data.title || 'Resenha', {
        body: data.body || '',
        icon: '/icon.svg',
        badge: '/icon.svg',
        tag: data.tag || data.channelId || 'resenha',
        renotify: true,
        // nid: só um id (letras, números, _ e -); nunca uma URL vinda do payload
        data: { channelId: data.channelId || null, guildId: data.guildId || null, nid: typeof data.nid === 'string' && /^[\w-]{1,64}$/.test(data.nid) ? data.nid : null, sid: typeof data.sid === 'string' && /^[\w-]{1,64}$/.test(data.sid) ? data.sid : null },
      });
      // teste pedido pelo dono para ESTA instalação: confirma que o aviso foi mostrado (recibo). Só ids (letras, números, _ e -).
      if (data.kind === 'test' && /^[\w-]{1,64}$/.test(data.did || '') && /^[\w-]{8,64}$/.test(data.rid || '')) {
        await fetch(`/api/devices/${data.did}/received`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rid: data.rid }), credentials: 'same-origin' }).catch(() => {});
      }
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const { channelId, nid, sid } = event.notification.data || {};
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const win = windows.find((w) => new URL(w.url).origin === self.location.origin);
      if (win) {
        await win.focus();
        if (channelId) win.postMessage({ type: 'resenha:open-channel', channelId });
        else if (sid) win.postMessage({ type: 'resenha:open-support', sid });
        else if (nid) win.postMessage({ type: 'resenha:open-notification', nid });
        return;
      }
      await self.clients.openWindow(channelId ? `/app?canal=${encodeURIComponent(channelId)}` : sid ? `/app?suporte=${encodeURIComponent(sid)}` : nid ? `/app?n=${encodeURIComponent(nid)}` : '/app');
    })(),
  );
});
