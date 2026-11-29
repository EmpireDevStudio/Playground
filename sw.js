/* A.I Dev Studio v11.0.0 — Service Worker (Offline Shell, Persistent Notifications & Self-Updater) */
const CACHE_NAME = 'ai-dev-studio-v11.0.0';
const SHELL_ASSETS = [
  './',
  './index.html',
  './style.css',
  './script.js',
  './manifest.json'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.status === 200) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, clone)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then((cached) => cached || caches.match('./index.html')))
  );
});

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
  if (data.type === 'PROGRESS_NOTIFICATION') {
    const title = data.title || 'A.I Dev Studio';
    const body = data.body || 'Pipeline running in background';
    const tag = data.tag || 'ai-dev-studio-progress';
    event.waitUntil(
      self.registration.showNotification(title, {
        body,
        tag,
        renotify: !!data.renotify,
        silent: !!data.silent,
        requireInteraction: !!data.requireInteraction,
        data: { screen: data.screen || 'projects' }
      }).catch(() => {})
    );
  }
  if (data.type === 'CLEAR_NOTIFICATIONS') {
    event.waitUntil(
      self.registration.getNotifications({ tag: data.tag || 'ai-dev-studio-progress' })
        .then((list) => list.forEach((n) => n.close()))
        .catch(() => {})
    );
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.focus();
          client.postMessage({ type: 'FOCUS_SCREEN', screen: (event.notification.data && event.notification.data.screen) || 'projects' });
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow('./index.html');
      }
    })
  );
});

self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'ai-dev-studio-heartbeat') {
    event.waitUntil(
      self.clients.matchAll({ type: 'window' }).then((clients) => {
        clients.forEach((c) => c.postMessage({ type: 'SW_HEARTBEAT', ts: Date.now() }));
      })
    );
  }
});
