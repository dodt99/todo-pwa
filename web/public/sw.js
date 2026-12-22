// Service worker: offline app shell + Web Push.
const CACHE = 'todo-v3';
const API = new URL(location.href).searchParams.get('api') || location.origin;
// Written by src/push.js: the subscription the server has for this device.
const PUSH_STATE = 'todo-push';
const PUSH_STATE_URL = '/push-state';
const SHELL = ['/', '/manifest.webmanifest', '/icons/logo-ink-192.png', '/icons/badge-96.png', '/icons/logo-ink.svg'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== PUSH_STATE).map((k) => caches.delete(k)))),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;

  if (req.mode === 'navigate') {
    // Network first so new deploys show up; fall back to the cached shell offline.
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('/', copy));
          return res;
        })
        .catch(() => caches.match('/')),
    );
    return;
  }

  // Hashed build output and icons never change under the same URL: cache first.
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/')) {
    e.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(CACHE).then((c) => c.put(req, copy));
            }
            return res;
          }),
      ),
    );
    return;
  }

  // Everything else (manifest, dev-server modules…): network, falling back to cache offline.
  e.respondWith(fetch(req).catch(() => caches.match(req)));
});

self.addEventListener('push', (e) => {
  let data = {};
  try {
    data = e.data ? e.data.json() : {};
  } catch {
    data = { title: 'Todo', body: e.data && e.data.text() };
  }
  const options = {
    body: data.body || '',
    tag: data.tag,
    renotify: !!data.tag,
    icon: '/icons/logo-ink-192.png',
    badge: '/icons/badge-96.png', // Android keeps only its shape
    data: { url: data.url || '/', token: data.token },
  };
  // Buttons on the notification (Android/desktop; iOS ignores them).
  if (data.token) {
    options.actions = [
      { action: 'done', title: data.recurring ? '✓ Xong lần này' : '✓ Xong' },
      { action: 'snooze', title: '⏰ 10 phút nữa' },
    ];
  }
  e.waitUntil(self.registration.showNotification(data.title || 'Todo', options));
});

// The browser replaced or dropped this device's subscription. Tell the server right away, because
// reminders to the old one are lost until the app is next opened. Firefox does not say what the old
// one was, hence the saved copy.
async function renewSubscription(fresh) {
  const cache = await caches.open(PUSH_STATE);
  const state = await cache.match(PUSH_STATE_URL).then((r) => r && r.json());
  if (!state) return; // notifications are off on this device
  let sub = fresh || (await self.registration.pushManager.getSubscription());
  if (!sub) {
    const { publicKey } = await fetch(`${API}/api/push/key`).then((r) => r.json());
    sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
  }
  const subscription = sub.toJSON();
  const res = await fetch(`${API}/api/push/renew`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ old: { endpoint: state.endpoint, auth: state.auth }, subscription }),
  });
  if (!res.ok) return; // e.g. signed out from another device
  const next = { userId: state.userId, endpoint: subscription.endpoint, auth: subscription.keys.auth };
  await cache.put(PUSH_STATE_URL, new Response(JSON.stringify(next)));
}

self.addEventListener('pushsubscriptionchange', (e) => {
  // Anything that fails here is repaired by the app the next time it opens.
  e.waitUntil(renewSubscription(e.newSubscription).catch(() => {}));
});

async function runAction(action, token) {
  try {
    const res = await fetch(`${API}/api/notify-action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, token }),
    });
    if (!res.ok) throw new Error(String(res.status));
    // Refresh open app windows.
    const list = await self.clients.matchAll({ type: 'window' });
    for (const c of list) c.postMessage({ type: 'tasks-changed' });
  } catch {
    await self.registration.showNotification('Todo', {
      body: 'Không thực hiện được, hãy mở app để thử lại.',
      icon: '/icons/logo-ink-192.png',
      tag: 'action-error',
    });
  }
}

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const { url = '/', token } = e.notification.data || {};
  if ((e.action === 'done' || e.action === 'snooze') && token) {
    e.waitUntil(runAction(e.action, token));
    return;
  }
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) if ('focus' in c) return c.focus();
      return self.clients.openWindow(url);
    }),
  );
});
