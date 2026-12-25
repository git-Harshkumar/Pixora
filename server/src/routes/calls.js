import express from 'express'
import { authenticate } from '../middleware/auth.js'
import { successResponse, errorResponse } from '../utils/response.js'
import { RelayUnavailableError, iceConfigFor } from '../utils/ice.js'

const router = express.Router()

// ─── GET /api/calls/ice ──────────────────────────────────────────────────────
// Issued per user and short-lived, so relay credentials can expire. Never
// cached: a stale credential is the same as no relay at all.
router.get('/ice', authenticate, async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store')
    return successResponse(res, await iceConfigFor(req.user.id))
  } catch (err) {
    if (err instanceof RelayUnavailableError) {
      // Log the reason only; the key and any minted credential stay out of logs.
      console.error('[CALL ICE] relay unavailable:', err.message)
      return errorResponse(res, 'The call relay is not available right now.', 503)
    }
    console.error('[CALL ICE]', err.message)
    return errorResponse(res, 'Could not prepare the call.', 500)
  }
})

export default router
