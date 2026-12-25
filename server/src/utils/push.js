import { createRequire } from 'module'
import prisma from '../lib/prisma.js'

// web-push is CommonJS; load it through require so it works from an ES module.
const require = createRequire(import.meta.url)
const webpush = require('web-push')

// VAPID keys come from the environment when they are set. Otherwise one pair is
// generated on first boot and kept in the Setting table so subscriptions stay
// valid across restarts.
let keysPromise = null
let ready = false

const loadKeys = async () => {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    return {
      publicKey: process.env.VAPID_PUBLIC_KEY,
      privateKey: process.env.VAPID_PRIVATE_KEY,
    }
  }

  const rows = await prisma.setting.findMany({
    where: { key: { in: ['vapid_public_key', 'vapid_private_key'] } },
  })
  const stored = Object.fromEntries(rows.map((r) => [r.key, r.value]))

  if (stored.vapid_public_key && stored.vapid_private_key) {
    return { publicKey: stored.vapid_public_key, privateKey: stored.vapid_private_key }
  }

  const generated = webpush.generateVAPIDKeys()
  await prisma.setting.upsert({
    where: { key: 'vapid_public_key' },
    update: {},
    create: { key: 'vapid_public_key', value: generated.publicKey },
  })
  await prisma.setting.upsert({
    where: { key: 'vapid_private_key' },
    update: {},
    create: { key: 'vapid_private_key', value: generated.privateKey },
  })
  return generated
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
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          JSON.stringify(payload),
          { TTL: 60 * 60 * 24 }
        )
        sent += 1
        await prisma.pushSubscription
          .update({ where: { id: sub.id }, data: { lastUsedAt: new Date() } })
          .catch(() => {})
      } catch (err) {
        // 404 / 410 mean the browser dropped the subscription for good.
        if (err?.statusCode === 404 || err?.statusCode === 410) {
          removed += 1
          await prisma.pushSubscription.delete({ where: { id: sub.id } }).catch(() => {})
        } else {
          console.error('[PUSH] send failed:', err?.statusCode || err?.message)
        }
      }
    })
  )

  return { sent, removed }
}
