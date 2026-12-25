import api, { savedToken } from './api'

const urlBase64ToUint8Array = (base64String) => {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = window.atob(base64)
  const output = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i += 1) output[i] = raw.charCodeAt(i)
  return output
}

export const pushSupported = () =>
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  'PushManager' in window &&
  'Notification' in window

export const pushStatus = async () => {
  if (!pushSupported()) return 'unsupported'
  if (Notification.permission === 'denied') return 'denied'
  try {
    const registration = await navigator.serviceWorker.getRegistration()
    const subscription = await registration?.pushManager.getSubscription()
    if (subscription && Notification.permission === 'granted') return 'subscribed'
  } catch {
    // ignore
  }
  return 'default'
}

export const enablePush = async () => {
  if (!pushSupported()) {
    throw new Error('This browser does not support notifications')
  }
  if (!window.isSecureContext) {
    throw new Error('Notifications need HTTPS (or localhost). This page is not a secure context.')
  }

  const token = savedToken()
  const verifySession = () => {
    if (!token || savedToken() !== token) throw new Error('Your session has ended. Sign in to enable notifications.')
  }
  verifySession()
  const permission = await Notification.requestPermission()
  verifySession()
  if (permission !== 'granted') {
    throw new Error(
      permission === 'denied'
        ? 'Notifications are blocked for this site in your browser settings'
        : 'Notification permission was not granted'
    )
  }

  const registration = await navigator.serviceWorker.register('/sw.js')
  await navigator.serviceWorker.ready

  const { data } = await api.get('/push/public-key')
  const publicKey = data?.data?.publicKey
  if (!publicKey) {
    throw new Error('The server has no notification key configured')
  }

  const applicationServerKey = urlBase64ToUint8Array(publicKey)
  // A VAPID public key is one uncompressed P-256 point: 65 bytes starting 0x04.
  // Anything else makes Chrome fail the subscribe with a bare "push service
  // error", so say what is actually wrong instead.
  if (applicationServerKey.length !== 65 || applicationServerKey[0] !== 0x04) {
    throw new Error(
      `The server sent an invalid notification key (${applicationServerKey.length} bytes, expected 65)`
    )
  }

  // A subscription made with a different key cannot be used by this server, and
  // Chrome refuses to make a second one: it fails with "push service error".
  // Drop the stale subscription and make a fresh one.
  let existing = await registration.pushManager.getSubscription()
  if (existing) {
    const current = existing.options?.applicationServerKey
    const sameKey =
      current &&
      current.byteLength === applicationServerKey.length &&
      new Uint8Array(current).every((byte, i) => byte === applicationServerKey[i])
    if (!sameKey) {
      await existing.unsubscribe().catch(() => {})
      existing = null
    }
  }

  let subscription = existing
  verifySession()
  if (!subscription) {
    try {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey,
      })
    } catch (err) {
      throw new Error(
        err?.name === 'AbortError' || /push service/i.test(err?.message || '')
          ? 'The browser could not reach its push service. Check that this browser is allowed to use push notifications (Chrome needs Google push services enabled) and try again.'
          : err?.message || 'Could not subscribe to notifications'
      )
    }
  }

  if (savedToken() !== token) {
    if (!savedToken()) await subscription.unsubscribe().catch(() => {})
    verifySession()
  }
  await api.post('/push/subscribe', subscription.toJSON())
  return 'subscribed'
}

export const disablePush = async (token) => {
  if (!pushSupported()) return 'default'
  const registration = await navigator.serviceWorker.getRegistration()
  const subscription = await registration?.pushManager.getSubscription()
  if (!subscription) return 'default'
  const serverRemoval = api.post('/push/unsubscribe', { endpoint: subscription.endpoint }, {
    timeout: 4000,
    ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
  })
  // Remove both independently, so going offline does not leave this browser
  // subscribed. A revoked endpoint is pruned by the server on next delivery.
  const [server, browser] = await Promise.allSettled([serverRemoval, subscription.unsubscribe()])
  if (server.status === 'rejected' && browser.status === 'rejected') throw browser.reason
  return 'default'
}
