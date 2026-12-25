import { createRequire } from 'node:module'
import { createECDH } from 'node:crypto'
import prisma from '../lib/prisma.js'

// web-push is CommonJS; load it through require so it works from an ES module.
const require = createRequire(import.meta.url)
const webpush = require('web-push')

// Prefer configured keys, but retain an existing persisted pair after upgrade
// so already subscribed devices do not need to re-register.
let keysPromise = null
let ready = false

const loadKeys = async () => {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim()
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim()
  if (publicKey && privateKey) return { publicKey, privateKey }
  if (publicKey || privateKey) throw new Error('Set both VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY, or neither to keep the existing stored pair.')

  const rows = await prisma.setting.findMany({
    where: { key: { in: ['vapid_public_key', 'vapid_private_key'] } },
  })
  const stored = Object.fromEntries(rows.map((r) => [r.key, r.value]))
  if (stored.vapid_public_key && stored.vapid_private_key) {
    return { publicKey: stored.vapid_public_key, privateKey: stored.vapid_private_key }
  }
  throw new Error('Web push is not configured. Set VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY to a matching pair.')
}

const verifyKeyPair = ({ publicKey, privateKey }) => {
  try {
    const ecdh = createECDH('prime256v1')
    ecdh.setPrivateKey(Buffer.from(privateKey, 'base64url'))
    if (ecdh.getPublicKey().equals(Buffer.from(publicKey, 'base64url'))) return
  } catch { /* Report a single configuration error, without key material. */ }
  throw new Error('The configured VAPID public and private keys do not match.')
}

export const initPush = async () => {
  if (ready) return true
  if (!keysPromise) {
    keysPromise = loadKeys()
      .then((keys) => {
        const origin = process.env.CLIENT_ORIGIN?.split(',')[0]?.trim() || ''
        const subject =
          process.env.VAPID_SUBJECT ||
          (origin.startsWith('https://') ? origin : 'mailto:hello@pixora.app')
        verifyKeyPair(keys)
        webpush.setVapidDetails(subject, keys.publicKey, keys.privateKey)
        ready = true
        return keys
      })
      .catch((err) => {
        keysPromise = null
        throw err
      })
  }
  await keysPromise
  return ready
}

export const getPublicKey = async () => {
  await initPush()
  const keys = await keysPromise
  return keys.publicKey
}

export const isPushEndpoint = (endpoint) => {
  try {
    if (typeof endpoint !== 'string' || endpoint.length > 2048) return false
    const url = new URL(endpoint)
    const host = url.hostname
    const supportedHost = host === 'fcm.googleapis.com' || host === 'android.googleapis.com' ||
      host === 'updates.push.services.mozilla.com' || host.endsWith('.push.apple.com') ||
      host.endsWith('.notify.windows.com')
    return supportedHost && url.protocol === 'https:' && !url.username && !url.password && !url.port
  } catch { return false }
}

export const pushEnabled = () => ready

/**
 * Send a notification to every browser a user has subscribed on.
 * @param {string} userId
 * @param {{title:string, body:string, url?:string, tag?:string}} payload
 */
export const sendPushToUser = async (userId, payload) => {
  try {
    if (!ready) await initPush()
  } catch (err) {
    console.error('[PUSH] not initialised:', err.message)
    return { sent: 0, removed: 0 }
  }

  const subscriptions = await prisma.pushSubscription.findMany({ where: { userId } })
  let sent = 0
  let removed = 0

  await Promise.all(
    subscriptions.map(async (sub) => {
      if (!isPushEndpoint(sub.endpoint)) return
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          JSON.stringify(payload),
          { TTL: 60 * 60, timeout: 8000 }
        )
        sent += 1
        await prisma.pushSubscription
          .updateMany({ where: { id: sub.id, userId, p256dh: sub.p256dh, auth: sub.auth }, data: { lastUsedAt: new Date() } })
          .catch(() => {})
      } catch (err) {
        // 404 / 410 mean the browser dropped the subscription for good.
        if (err?.statusCode === 404 || err?.statusCode === 410) {
          // A stale send must not delete keys refreshed by another request.
          const result = await prisma.pushSubscription.deleteMany({
            where: { id: sub.id, userId, p256dh: sub.p256dh, auth: sub.auth },
          }).catch(() => ({ count: 0 }))
          removed += result.count
        } else {
          console.error('[PUSH] send failed:', err?.statusCode || err?.message)
        }
      }
    })
  )

  return { sent, removed }
}
