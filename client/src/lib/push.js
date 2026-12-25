import api, { savedToken } from './api'

const PREFERENCE = 'pixora-notifications'
let pendingWrite = Promise.resolve()
const serialize = (finish) => {
  const result = pendingWrite.then(finish)
  pendingWrite = result.catch(() => {})
  return result
}
const preference = () => {
  try { return JSON.parse(localStorage.getItem(PREFERENCE) || 'null') }
  catch { return null }
}
const remember = (userId, endpoint) => localStorage.setItem(PREFERENCE, JSON.stringify({ userId, endpoint }))
const getSubscription = async () => (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()
const requireSession = (token) => {
  if (!token || savedToken() !== token) throw new Error('Your session has ended. Sign in to enable notifications.')
}

export const pushSupported = () =>
  typeof window !== 'undefined' && window.isSecureContext &&
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

export const pushStatus = async (userId) => {
  if (!pushSupported()) return 'unsupported'
  if (Notification.permission === 'denied') return 'denied'
  if (Notification.permission !== 'granted') return 'default'
  const subscription = await getSubscription()
  if (!subscription) return 'default'
  const token = savedToken()
  const { data } = await api.post('/push/status', { endpoint: subscription.endpoint })
  requireSession(token)
  if (!data?.data?.subscribed || !matchesKey(subscription, decodePublicKey(data.data.publicKey))) return 'default'
  remember(userId, subscription.endpoint)
  return 'subscribed'
}

const decodePublicKey = (key) => {
  if (typeof key !== 'string') throw new Error('Notifications are not configured on the server.')
  const padding = '='.repeat((4 - (key.length % 4)) % 4)
  const raw = window.atob((key + padding).replace(/-/g, '+').replace(/_/g, '/'))
  const bytes = Uint8Array.from(raw, (char) => char.charCodeAt(0))
  if (bytes.length !== 65 || bytes[0] !== 4) throw new Error('The server returned an invalid public notification key.')
  return bytes
}

const matchesKey = (subscription, key) => {
  const current = subscription?.options?.applicationServerKey
  return current && current.byteLength === key.length && new Uint8Array(current).every((b, i) => b === key[i])
}

const applicationKey = async () => {
  const { data } = await api.get('/push/public-key')
  if (data?.data?.enabled !== true) throw new Error('Notifications are not configured on the server.')
  return decodePublicKey(data.data.publicKey)
}

export const enablePush = async (userId) => {
  if (!pushSupported()) throw new Error('Notifications need a supported browser and HTTPS (or localhost).')
  const token = savedToken()
  requireSession(token)

  // Permission is requested only here, directly in the button's click handler.
  const permission = await Notification.requestPermission()
  requireSession(token)
  if (permission !== 'granted') {
    throw new Error(permission === 'denied'
      ? 'Notifications are blocked for this site in your browser settings.'
      : 'Notification permission was not granted.')
  }

  return serialize(() => finishEnable(userId, token))
}

const finishEnable = async (userId, token) => {
  requireSession(token)
  const key = await applicationKey()
  const registration = await navigator.serviceWorker.register('/sw.js')
  await navigator.serviceWorker.ready
  requireSession(token)

  const saved = preference()
  const existing = await registration.pushManager.getSubscription()
  const previousEndpoint = saved?.userId === userId ? saved.endpoint : existing?.endpoint
  let subscription = existing
  if (subscription && !matchesKey(subscription, key)) {
    await subscription.unsubscribe()
    subscription = null
  }
  requireSession(token)

  let created = false
  if (!subscription) {
    try {
      subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
      created = true
    } catch (err) {
      throw new Error(err?.name === 'AbortError' || /push service/i.test(err?.message || '')
        ? 'Chrome could not reach its push service. Check your internet connection and Chrome notification settings, then try again.'
        : err?.message || 'Could not subscribe to notifications.')
    }
  }
  try {
    requireSession(token)
    await api.post('/push/subscribe', { ...subscription.toJSON(), previousEndpoint })
    requireSession(token)
    remember(userId, subscription.endpoint)
    return 'subscribed'
  } catch (err) {
    if (created && (!savedToken() || savedToken() === token)) await subscription.unsubscribe().catch(() => {})
    throw err
  }
}

// Sync an endpoint the browser has already rotated, for a device the user
// explicitly opted in. Never create a subscription or prompt from this path.
export const bindPushRefresh = (userId) => {
  if (!pushSupported()) return () => {}
  let refreshing = false
  const refresh = async () => {
    const saved = preference()
    const token = savedToken()
    if (!token || saved?.userId !== userId || Notification.permission !== 'granted' || refreshing) return
    refreshing = true
    try {
      await serialize(async () => {
        const subscription = await getSubscription()
        if (!subscription || subscription.endpoint === saved.endpoint) return
        requireSession(token)
        if (preference()?.endpoint !== saved.endpoint) return
        if (!matchesKey(subscription, await applicationKey())) return
        requireSession(token)
        if (preference()?.endpoint !== saved.endpoint) return
        await api.post('/push/subscribe', { ...subscription.toJSON(), previousEndpoint: saved.endpoint })
        requireSession(token)
        if (preference()?.endpoint === saved.endpoint) {
          remember(userId, subscription.endpoint)
          window.dispatchEvent(new Event('pixora:push-status-changed'))
        }
      })
    } catch (err) {
      console.warn('Could not refresh Pixora notifications:', err.response?.data?.message || err.message)
    } finally {
      refreshing = false
    }
  }
  const onWorkerMessage = (event) => {
    if (event.data?.type === 'pixora:push-subscription-changed') refresh()
  }
  navigator.serviceWorker.addEventListener('message', onWorkerMessage)
  window.addEventListener('focus', refresh)
  refresh()
  return () => {
    navigator.serviceWorker.removeEventListener('message', onWorkerMessage)
    window.removeEventListener('focus', refresh)
  }
}

export const disablePush = async (token = savedToken()) => {
  const previousEndpoint = preference()?.endpoint
  localStorage.removeItem(PREFERENCE)
  return serialize(() => finishDisable(token, previousEndpoint))
}

const finishDisable = async (token, previousEndpoint) => {
  if (!pushSupported()) return 'default'
  const subscription = await getSubscription()
  const endpoints = [...new Set([previousEndpoint, subscription?.endpoint].filter(Boolean))]
  const removeServer = async () => Promise.all(endpoints.map((endpoint) => api.post('/push/unsubscribe', { endpoint }, {
    timeout: 4000,
    ...(token ? { headers: { Authorization: `Bearer ${token}` } } : {}),
  })))
  const [server, browser] = await Promise.allSettled([removeServer(), subscription?.unsubscribe()])
  if (server.status === 'rejected' && browser.status === 'rejected') throw new Error('Could not turn off notifications. Check your connection and try again.')
  if (server.status === 'rejected') throw new Error('This browser unsubscribed, but Pixora could not remove the saved device yet.')
  if (browser.status === 'rejected') throw new Error('Pixora stopped sending notifications to this device, but Chrome could not remove the local subscription.')
  return 'default'
}
