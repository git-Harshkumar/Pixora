import { verifyToken } from '../utils/jwt.js'
import prisma from '../lib/prisma.js'
import {
  createMessage,
  deliverMessage,
  normalizeMessageInput,
} from '../lib/messages.js'

/**
 * Initialise Socket.IO handlers on a given `io` instance.
 * @param {import('socket.io').Server} io
 */
export const initSocket = (io) => {
  // ── JWT Auth Middleware ──────────────────────────────────────────────────────
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token

      if (!token) {
        return next(new Error('Authentication required'))
      }

      const payload = verifyToken(token)
      const user = await prisma.user.findUnique({
        where: { id: payload.sub },
        select: { id: true, username: true, avatar: true },
      })

      if (!user) return next(new Error('User not found'))

      socket.user = user
      next()
    } catch (err) {
      next(new Error('Invalid or expired token'))
    }
  })

  // ── Connection Handler ───────────────────────────────────────────────────────
  io.on('connection', (socket) => {
    const { id: userId, username } = socket.user

    // Join personal room so others can address this user by ID
    socket.join(userId)
    console.log(`[SOCKET] ${username} connected (${socket.id})`)

    // ── message:send ───────────────────────────────────────────────────────────
    // Ack shape: { ok: true, message, tempId } | { ok: false, error }
    socket.on('message:send', async (payload, ack) => {
      const respond = typeof ack === 'function' ? ack : () => {}

      try {
        const { receiverId, tempId } = payload || {}

        if (!receiverId) return respond({ ok: false, error: 'receiverId is required', tempId })
        if (receiverId === userId) {
          return respond({ ok: false, error: 'You cannot message yourself', tempId })
        }

        const receiver = await prisma.user.findUnique({
          where: { id: receiverId },
          select: { id: true },
        })
        if (!receiver) return respond({ ok: false, error: 'User not found', tempId })

        const normalized = normalizeMessageInput(payload)
        if (normalized.error) return respond({ ok: false, error: normalized.error, tempId })

        const message = await createMessage({
          senderId: userId,
          receiverId,
          text: normalized.text,
          imageUrl: normalized.imageUrl,
        })

        await deliverMessage(io, message)

        return respond({ ok: true, message, tempId })
      } catch (err) {
        console.error('[SOCKET message:send]', err)
        return respond({ ok: false, error: 'Could not send message' })
      }
    })

    // ── typing:start ───────────────────────────────────────────────────────────
    socket.on('typing:start', ({ receiverId } = {}) => {
      if (!receiverId) return
      io.to(receiverId).emit('typing:indicator', {
        senderId: userId,
        username,
        typing: true,
      })
    })

    // ── typing:stop ────────────────────────────────────────────────────────────
    socket.on('typing:stop', ({ receiverId } = {}) => {
      if (!receiverId) return
      io.to(receiverId).emit('typing:indicator', {
        senderId: userId,
        username,
        typing: false,
      })
    })

    // ── disconnect ─────────────────────────────────────────────────────────────
    socket.on('disconnect', () => {
      console.log(`[SOCKET] ${username} disconnected (${socket.id})`)
    })
  })
}
