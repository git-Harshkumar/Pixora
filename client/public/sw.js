/* Pixora service worker: show a notification and deep-link into its thread. */
self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()))
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

const targetFor = (value) => {
  try {
    const url = new URL(typeof value === 'string' ? value : '', self.location.origin)
    if (url.origin === self.location.origin && /^\/messages(?:\/[\w-]{1,64})?$/.test(url.pathname)) {
      return new URL(url.pathname, self.location.origin)
    }
  } catch {
    // Ignore malformed notification data.
  }
  return new URL('/messages', self.location.origin)
}

self.addEventListener('push', (event) => {
  let payload
  try { payload = event.data?.json() }
  catch { /* Keep notification visible even if a payload cannot be read. */ }

  const title = typeof payload?.title === 'string' && payload.title ? payload.title : 'Pixora'
  const tag = typeof payload?.tag === 'string' && payload.tag ? payload.tag : undefined
  event.waitUntil(self.registration.showNotification(title, {
    body: typeof payload?.body === 'string' && payload.body ? payload.body : 'You have a new message',
    icon: '/pixora-192.png',
    tag,
    renotify: Boolean(tag),
    data: { url: targetFor(payload?.url).pathname },
  }))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = targetFor(event.notification.data?.url)
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const client of windows) {
      const url = new URL(client.url)
      if (url.origin === target.origin && url.pathname === target.pathname) {
        try { return await client.focus() }
        catch { break }
      }
    }
    return self.clients.openWindow(target.href)
  })())
})

self.addEventListener('pushsubscriptionchange', (event) => {
  // An open signed-in app can authenticate and resync immediately. On browsers
  // that do not fire this event, the next app open or focus rechecks instead.
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window' })
    for (const client of windows) client.postMessage({ type: 'pixora:push-subscription-changed' })
  })())
})
