import express from 'express'
import prisma from '../lib/prisma.js'
import { authenticate } from '../middleware/auth.js'
import { successResponse, errorResponse } from '../utils/response.js'
import { getPublicKey, pushEnabled } from '../utils/push.js'

const router = express.Router()

// ─── GET /api/push/public-key ─────────────────────────────────────────────────
router.get('/public-key', authenticate, async (req, res) => {
  try {
    const publicKey = await getPublicKey()
    return successResponse(res, { publicKey, enabled: pushEnabled() })
  } catch (err) {
    console.error('[PUSH PUBLIC KEY]', err)
    return errorResponse(res, 'Push is not available', 500)
  }
})

// ─── POST /api/push/subscribe ─────────────────────────────────────────────────
router.post('/subscribe', authenticate, async (req, res) => {
  try {
    const { endpoint, keys } = req.body || {}
    if (!endpoint || !keys?.p256dh || !keys?.auth) {
      return errorResponse(res, 'endpoint and keys are required', 400)
    }

    const userAgent = (req.headers['user-agent'] || '').slice(0, 400)

    await prisma.pushSubscription.upsert({
      where: { endpoint },
      update: { userId: req.user.id, p256dh: keys.p256dh, auth: keys.auth, userAgent },
      create: {
        endpoint,
        p256dh: keys.p256dh,
        auth: keys.auth,
        userAgent,
        userId: req.user.id,
      },
    })

    return successResponse(res, { subscribed: true }, 'Subscribed', 201)
  } catch (err) {
    console.error('[PUSH SUBSCRIBE]', err)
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
