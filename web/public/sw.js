// Service worker: offline app shell + Web Push.
const CACHE = 'todo-v3';
const API = new URL(location.href).searchParams.get('api') || location.origin;
const SHELL = ['/', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon.svg'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))),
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
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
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
      icon: '/icons/icon-192.png',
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
