// Service Worker v8 — VistaSatPRO
// Estrategia limpia compatible con Next.js App Router (sin interceptar RSC, /api/ ni URLs firmadas)

const STATIC_CACHE = 'vistasat-static-v8';
const MEDIA_CACHE = 'vistasat-media-v8';
const OFFLINE_URL = '/offline.html';

const STATIC_ASSETS = [
  '/offline.html',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/badge-72.png?v=2',
];

// ─── INSTALL ─────────────────────────────────────────────────────────────────
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(STATIC_ASSETS))
      .then(() => self.skipWaiting())
  );
});

// ─── ACTIVATE ────────────────────────────────────────────────────────────────
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) =>
        Promise.all(
          cacheNames
            .filter(
              (name) =>
                name.startsWith('vistasat-') &&
                name !== STATIC_CACHE &&
                name !== MEDIA_CACHE
            )
            .map((name) => caches.delete(name))
        )
      )
      .then(() => self.clients.claim())
      .then(() =>
        self.clients.matchAll({ type: 'window' }).then((clients) => {
          clients.forEach((client) => {
            client.postMessage({ type: 'SW_ACTIVATED' });
          });
        })
      )
  );
});

// ─── MESSAGES (Limpieza de caché al cerrar sesión + Badge PWA) ────────────────
self.addEventListener('message', (event) => {
  if (event.data?.type === 'CLEAR_USER_CACHES') {
    event.waitUntil(caches.delete(MEDIA_CACHE));
  } else if (event.data?.type === 'BADGE_UPDATE') {
    const count = Number(event.data?.count || 0);
    if (self.navigator && typeof self.navigator.setAppBadge === 'function') {
      if (count > 0) {
        event.waitUntil(self.navigator.setAppBadge(count).catch(() => undefined));
      } else if (typeof self.navigator.clearAppBadge === 'function') {
        event.waitUntil(self.navigator.clearAppBadge().catch(() => undefined));
      }
    }
  }
});

// ─── FETCH ───────────────────────────────────────────────────────────────────
self.addEventListener('fetch', (event) => {
  const { request } = event;

  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (!url.protocol.startsWith('http')) return;

  // Nunca interceptar APIs, RSC/prefetch ni URLs firmadas privadas de Storage
  if (
    url.pathname.startsWith('/api/') ||
    url.searchParams.has('_rsc') ||
    request.headers.get('RSC') === '1' ||
    request.headers.get('Next-Router-Prefetch') === '1' ||
    url.pathname.includes('/storage/v1/object/sign/')
  ) {
    return;
  }

  // Assets estáticos inmutables de Next.js → CacheFirst
  if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(cacheFirst(request, STATIC_CACHE));
    return;
  }

  // Iconos, screenshots y manifest → CacheFirst
  if (
    url.pathname.startsWith('/icons/') ||
    url.pathname.startsWith('/screenshots/') ||
    url.pathname === '/manifest.webmanifest'
  ) {
    event.respondWith(cacheFirst(request, STATIC_CACHE));
    return;
  }

  // Navegaciones HTML → NetworkFirst con fallback a /offline.html si no hay red
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(async () => {
        const offline = await caches.match(OFFLINE_URL);
        return (
          offline ||
          new Response('Sin conexión', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          })
        );
      })
    );
  }
});

// ─── PUSH NOTIFICATIONS ──────────────────────────────────────────────────────
self.addEventListener('push', (event) => {
  if (!event.data) return;

  let data;
  try {
    data = event.data.json();
  } catch {
    data = {
      title: 'VistaSatPRO',
      body: event.data.text(),
      taskId: null,
      type: 'generic',
    };
  }

  const { title, body, taskId, type, url, isMention, priority } = data;
  const targetUrl =
    typeof url === 'string' && url.startsWith('/')
      ? url
      : taskId
      ? `/tasks/${taskId}`
      : '/dashboard';

  // Tag inteligente anti-ráfagas: consolida ediciones rápidas del mismo parte
  // manteniendo siempre independientes las menciones @ y alertas SLA.
  let notificationTag = `generic-${Date.now()}`;
  if (isMention) {
    notificationTag = `mention-${taskId || 'msg'}-${Date.now()}`;
  } else if (type === 'sla_alert') {
    notificationTag = taskId ? `sla-${taskId}` : `sla-summary-${Date.now()}`;
  } else if (type === 'daily_digest') {
    notificationTag = 'daily-digest';
  } else if (type === 'consumable_shipped') {
    notificationTag = `consumable-${data.equipmentId || Date.now()}`;
  } else if (taskId && type === 'comment_added') {
    notificationTag = `task-chat-${taskId}`;
  } else if (
    taskId &&
    (type === 'task_updated' || type === 'status_changed' || type === 'priority_changed')
  ) {
    notificationTag = `task-update-${taskId}`;
  } else if (taskId) {
    notificationTag = `task-${taskId}-${Date.now()}`;
  }

  const primaryAction = taskId
    ? [{ action: 'open', title: 'Ver parte' }]
    : type === 'consumable_shipped'
    ? [{ action: 'open', title: 'Ver equipo' }]
    : type === 'daily_digest'
    ? [{ action: 'open', title: 'Ver agenda' }]
    : [];

  const options = {
    body: body || 'Tienes una actualización en un parte de trabajo.',
    icon: '/icons/icon-192.png',
    badge: '/icons/badge-72.png?v=2',
    tag: notificationTag,
    renotify: true,
    requireInteraction: type === 'sla_alert' || Boolean(isMention) || priority === 'urgent',
    data: {
      taskId,
      url: targetUrl,
      type,
      isMention: Boolean(isMention),
    },
    actions: [...primaryAction, { action: 'dismiss', title: 'Descartar' }],
    vibrate: [200, 100, 200],
  };

  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title || 'VistaSatPRO', options),
      self.clients
        .matchAll({ type: 'window', includeUncontrolled: true })
        .then((clients) => {
          clients.forEach((client) => {
            client.postMessage({
              type: 'PUSH_RECEIVED',
              taskId: taskId || null,
              title: title || 'VistaSatPRO',
              body: options.body,
            });
          });
        })
        .catch(() => undefined),
    ])
  );
});

// ─── NOTIFICATION CLICK ───────────────────────────────────────────────────────
self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  if (event.action === 'dismiss') {
    return;
  }

  const { url } = event.notification.data || {};
  const targetUrl = url || '/dashboard';

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if ('focus' in client) {
            client.focus();
            client.navigate(targetUrl);
            return;
          }
        }
        return self.clients.openWindow(targetUrl);
      })
  );
});

// ─── BACKGROUND SYNC ─────────────────────────────────────────────────────────
self.addEventListener('sync', (event) => {
  if (event.tag === 'sync-pending-actions') {
    event.waitUntil(
      self.clients
        .matchAll({ type: 'window', includeUncontrolled: true })
        .then((clients) => {
          clients.forEach((client) => {
            client.postMessage({ type: 'SYNC_OFFLINE_QUEUE' });
          });
        })
        .catch(() => undefined)
    );
  }
});

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  if (response.ok && !response.redirected) {
    cache.put(request, response.clone());
  }
  return response;
}
