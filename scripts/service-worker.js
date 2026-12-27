// The web build fills in the version and URLs from the Expo export.
const prefix = 'rep-counter-'
/* global version, files */

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(version)
      .then((cache) =>
        cache.addAll(files.map((url) => new Request(url, { cache: 'reload' }))),
      ),
  )
})

// Keep automatic updates waiting until the app closes. Only the window
// requesting an immediate update reloads when activation finishes.
self.addEventListener('message', (event) => {
  if (event.data?.type === 'get-version')
    event.source?.postMessage({ type: 'pwa-version', version })
  if (event.data?.type === 'activate-update')
    event.waitUntil(self.skipWaiting())
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(prefix) && key !== version)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return

  if (
    request.mode === 'navigate' &&
    ['/', '/index.html'].includes(url.pathname)
  ) {
    event.respondWith(
      fetch(request, { cache: 'no-cache' }).catch(() =>
        caches.match('/index.html', { cacheName: version }),
      ),
    )
  } else if (files.includes(url.pathname) && !url.search) {
    event.respondWith(
      caches
        .match(request, { cacheName: version })
        .then((hit) => hit || fetch(request)),
    )
  }
})

self.addEventListener('push', (event) => {
  let message
  try {
    message = event.data?.json()
  } catch {
    /* Always display an incoming push. */
  }
  const { title, body, kind } = message || {}
  event.waitUntil(
    self.registration.showNotification(title || 'Rep Counter', {
      body: body || 'Open Rep Counter for your reminder.',
      icon: '/icon-192.png',
      // Alert again even if the earlier supplement notification is still visible.
      renotify: kind === 'supplement',
      tag: 'rep-counter-' + (kind || 'reminder'),
      data: { screen: kind === 'rest' ? 'workout' : 'today' },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const screen =
    event.notification.data?.screen === 'workout' ? 'workout' : 'today'
  event.waitUntil(
    self.clients.matchAll({ type: 'window' }).then(async (windows) => {
      const client = windows.find((w) => new URL(w.url).pathname === '/')
      if (!client) return self.clients.openWindow('/?reminder=' + screen)
      client.postMessage({ type: 'open-reminder', screen })
      return client.focus()
    }),
  )
})
