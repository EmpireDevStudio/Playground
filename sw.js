/* A.I Dev Studio — Service Worker (Background Notifications & Offline App Shell) */
const CACHE_NAME = 'ai-dev-studio-v10.1.1';
const APP_SHELL = [
  './',
  './index.html',
  './style.css',
  './tailwind.css',
  './script.js',
  './v9-core.js',
  './v9-notes.js',
  './v9-team.js',
  './v9-ui.js',
  './manifest.json',
  './vendor/lucide.min.js',
  './icon-192.png',
  './icon-512.png',
  './notif-badge.png'
];

let swBuildState = {
  mode: 'idle',
  title: 'A.I Dev Studio',
  body: 'Idle',
  stepNum: 0,
  totalSteps: 50,
  updatedAt: 0
};

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Never intercept Gemini API calls
  if (url.hostname.includes('generativelanguage.googleapis.com')) return;

  // Network-first for same-origin app shell files so updates arrive promptly; cache fallback offline
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(req))
    );
  }
});

function showStudioNotification(title, body, opts = {}) {
  if (!self.registration || !self.registration.showNotification) return Promise.resolve();
  return self.registration.showNotification(title || 'A.I Dev Studio', {
    body: body || '',
    tag: opts.tag || 'ai-dev-studio-pipeline',
    renotify: Boolean(opts.renotify),
    silent: opts.silent !== false,
    requireInteraction: Boolean(opts.requireInteraction),
    data: { url: './index.html', mode: swBuildState.mode, stepNum: swBuildState.stepNum }
  }).catch(() => {});
}

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (!data || !data.type) return;

  if (data.type === 'PIPELINE_STATUS') {
    swBuildState = {
      mode: data.mode || 'running',
      title: data.title || 'A.I Dev Studio',
      body: data.body || '',
      stepNum: data.stepNum || 0,
      totalSteps: data.totalSteps || 50,
      updatedAt: Date.now()
    };
    if (data.showNotification) {
      event.waitUntil(showStudioNotification(swBuildState.title, swBuildState.body, data));
    }
  } else if (data.type === 'UPDATE_PROGRESS_NOTIFICATION') {
    const p = data.payload || {};
    swBuildState = {
      mode: p.mode || 'running',
      title: p.title || 'A.I Dev Studio',
      body: p.body || '',
      stepNum: p.stepNum || 0,
      totalSteps: p.totalSteps || 50,
      updatedAt: Date.now()
    };
    event.waitUntil(showStudioNotification(swBuildState.title, swBuildState.body, {
      tag: p.tag || 'ai-dev-studio-pipeline',
      renotify: Boolean(p.renotify),
      silent: p.silent !== false,
      requireInteraction: Boolean(p.requireInteraction)
    }));
  } else if (data.type === 'SHOW_ALERT_NOTIFICATION') {
    event.waitUntil(showStudioNotification(data.title || 'A.I Dev Studio Alert', data.body || '', {
      tag: data.tag || 'ai-dev-studio-alert',
      renotify: true,
      silent: false,
      requireInteraction: true
    }));
  } else if (data.type === 'CLEAR_NOTIFICATIONS' || data.type === 'CLEAR_PROGRESS_NOTIFICATION') {
    swBuildState.mode = 'idle';
    if (self.registration && self.registration.getNotifications) {
      event.waitUntil(
        self.registration.getNotifications({ tag: 'ai-dev-studio-pipeline' })
          .then((list) => list.forEach((n) => n.close()))
          .catch(() => {})
      );
    }
  } else if (data.type === 'HEARTBEAT_PING' || data.type === 'KEEPALIVE_PING') {
    if (event.source && event.source.postMessage) {
      event.source.postMessage({ type: 'HEARTBEAT_PONG', ts: Date.now(), state: swBuildState });
    }
  } else if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetAction = event.action || 'focus';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.focus();
          client.postMessage({ type: 'NOTIFICATION_CLICK', action: targetAction });
          client.postMessage({ type: 'SW_ACTION', action: targetAction });
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow('./index.html');
      }
    })
  );
});

// Periodic background sync (where supported by Chrome Android / Edge)
self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'wbs-build-keepalive' || event.tag === 'ai-dev-studio-keepalive') {
    event.waitUntil(
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
        clients.forEach((c) => c.postMessage({ type: 'SW_WAKE_CHECK', ts: Date.now() }));
      })
    );
  }
});