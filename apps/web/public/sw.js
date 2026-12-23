// Minimal service worker: PWA installability, push notifications and one static
// offline page. App pages stay online-only and are never stored: a shared shell
// cache can leak one user's dashboard to the next user of the device and can
// resurrect a signed-in page after logout.

// Raise the version when offline.html changes.
const OFFLINE_CACHE = 'safeops-offline-v1'
const OFFLINE_URL = '/offline.html'

// A failed download must not block installation: push does not depend on this page.
const storeOfflinePage = () =>
  caches
    .open(OFFLINE_CACHE)
    .then((cache) => cache.add(new Request(OFFLINE_URL, { cache: 'reload' })))
    .catch(() => {})

self.addEventListener('install', (event) => {
  event.waitUntil(storeOfflinePage())
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  // Remove every other cache: the retired v1 shell cache and older offline pages.
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== OFFLINE_CACHE).map((key) => caches.delete(key))),
      ),
  )
  self.clients.claim()
})

// Page loads still go to the network and are never stored. The worker answers only when the
// network fails, with the static offline page.
self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return
  event.respondWith(
    fetch(event.request).catch(() =>
      caches.match(OFFLINE_URL).then((page) => page ?? Response.error()),
    ),
  )
  // A download that failed at install is tried again on a later page load.
  event.waitUntil(caches.match(OFFLINE_URL).then((page) => page ?? storeOfflinePage()))
})

self.addEventListener('push', (event) => {
  if (!event.data) return
  const data = event.data.json()
  event.waitUntil(
    self.registration.showNotification(data.title ?? 'SafeOps', {
      body: data.body,
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-72.png',
      data: { url: data.linkPath ?? '/' },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(self.clients.openWindow(event.notification.data?.url ?? '/'))
})
