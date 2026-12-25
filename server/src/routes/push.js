import express from 'express'
import prisma from '../lib/prisma.js'
import { authenticate } from '../middleware/auth.js'
import { successResponse, errorResponse } from '../utils/response.js'
import { getPublicKey, initPush, isPushEndpoint, pushEnabled } from '../utils/push.js'

const router = express.Router()

const validKeys = ({ p256dh, auth } = {}) => typeof p256dh === 'string' && typeof auth === 'string' &&
  /^[\w-]{87}$/.test(p256dh) && Buffer.from(p256dh, 'base64url')[0] === 4 && /^[\w-]{22}$/.test(auth)

const checkSetup = async (res) => {
  try { await initPush(); return true }
  catch (err) {
    console.error('[PUSH configuration]', err.message)
    errorResponse(res, 'Notifications are not configured on the server.', 503)
    return false
  }
}

// ─── GET /api/push/public-key ─────────────────────────────────────────────────
router.get('/public-key', authenticate, async (req, res) => {
  try {
    const publicKey = await getPublicKey()
    return successResponse(res, { publicKey, enabled: pushEnabled() })
  } catch (err) {
    console.error('[PUSH PUBLIC KEY]', err)
    return errorResponse(res, 'Notifications are not configured on the server.', 503)
  }
})

// Ask whether this browser endpoint was actually saved for this signed-in user.
router.post('/status', authenticate, async (req, res) => {
  try {
    const { endpoint } = req.body || {}
    if (!isPushEndpoint(endpoint)) return errorResponse(res, 'Invalid push endpoint.', 400)
    if (!(await checkSetup(res))) return
    const existing = await prisma.pushSubscription.findFirst({
      where: { endpoint, userId: req.user.id }, select: { id: true },
    })
    return successResponse(res, { subscribed: Boolean(existing), publicKey: await getPublicKey() })
  } catch (err) {
    console.error('[PUSH STATUS]', err.message)
    return errorResponse(res, 'Could not verify notifications.', 500)
  }
})

router.post('/subscribe', authenticate, async (req, res) => {
  try {
    const { endpoint, keys, previousEndpoint } = req.body || {}
    if (!isPushEndpoint(endpoint) || !validKeys(keys || {})) {
      return errorResponse(res, 'A supported push endpoint and valid subscription keys are required.', 400)
    }
    if (!(await checkSetup(res))) return

    const userId = req.user.id
    const userAgent = (req.headers['user-agent'] || '').slice(0, 400)
    const browser = { userId, p256dh: keys.p256dh, auth: keys.auth, userAgent }
    const writes = [prisma.pushSubscription.upsert({
      where: { endpoint },
      update: browser,
      create: { endpoint, ...browser },
    })]
    if (previousEndpoint !== endpoint && isPushEndpoint(previousEndpoint)) {
      writes.push(prisma.pushSubscription.deleteMany({ where: { endpoint: previousEndpoint, userId } }))
    }
    await prisma.$transaction(writes)
    return successResponse(res, { subscribed: true }, 'Subscribed', 201)
  } catch (err) {
    console.error('[PUSH SUBSCRIBE]', err.message)
    return errorResponse(res, 'Could not save subscription', 500)
  }
})

// ─── POST /api/push/unsubscribe ───────────────────────────────────────────────
router.post('/unsubscribe', authenticate, async (req, res) => {
  try {
    const { endpoint } = req.body || {}
    if (!endpoint) return errorResponse(res, 'endpoint is required', 400)

    await prisma.pushSubscription.deleteMany({
      where: { endpoint, userId: req.user.id },
    })

    return successResponse(res, { subscribed: false }, 'Unsubscribed')
  } catch (err) {
    console.error('[PUSH UNSUBSCRIBE]', err)
    return errorResponse(res, 'Could not remove subscription', 500)
  }
})

export default router
