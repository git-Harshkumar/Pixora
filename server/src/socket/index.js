import { createCallHandler } from './calls.js'
import { verifyToken } from '../utils/jwt.js'
import prisma from '../lib/prisma.js'
import {
  createMessage,
  deliverMessage,
  normalizeMessageInput,
} from '../lib/messages.js'
import { addSocket, presenceOf, removeSocket } from '../lib/presence.js'

/**
 * Everyone who has ever exchanged a message with this user. Presence is only
 * shared with those people (and the user's own other tabs), not broadcast to
 * the whole app.
 */
const conversationPartnersOf = async (userId) => {
  const rows = await prisma.$queryRaw`
    SELECT DISTINCT
      CASE WHEN "senderId" = ${userId} THEN "receiverId" ELSE "senderId" END AS partner
    FROM "Message"
    WHERE "senderId" = ${userId} OR "receiverId" = ${userId}
  `
  return rows.map((row) => row.partner).filter((id) => id && id !== userId)
}

const broadcastPresence = async (io, userId, payload) => {
  try {
    const partners = await conversationPartnersOf(userId)
    for (const partner of partners) io.to(partner).emit('presence:update', payload)
  } catch (err) {
    console.error('[SOCKET presence]', err.message)
  }
  io.to(userId).emit('presence:update', payload)
}

/**
 * Initialise Socket.IO handlers on a given `io` instance.
 * @param {import('socket.io').Server} io
 */
export const initSocket = (io) => {
  const attachCalls = createCallHandler(io, async (senderId, receiverId) => Boolean(
    await prisma.message.findFirst({
      // The recipient must have participated; an unsolicited DM cannot unlock ringing.
      where: { senderId: receiverId, receiverId: senderId },
      select: { id: true },
    })
  ))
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

    // ── presence ───────────────────────────────────────────────────────────────
    // A user is online while at least one socket of theirs is connected. Tell
    // the people they talk to (and their own other tabs) about the change.
    const socketCount = addSocket(userId, socket.id)
    console.log(`[SOCKET] ${username} connected (${socket.id}), sockets=${socketCount}`)

    attachCalls(socket)
    socket.on('chat:view', (payload) => {
      const partnerId = payload?.partnerId
      socket.data.viewingThread = typeof partnerId === 'string' && /^[\w-]{1,64}$/.test(partnerId) && partnerId !== userId
        ? partnerId : null
    })

    conversationPartnersOf(userId)
      .then((partners) => socket.emit('presence:state', Object.fromEntries(partners.map((id) => [id, presenceOf(id)]))))
      .catch((err) => console.error('[SOCKET presence state]', err.message))
    if (socketCount === 1) broadcastPresence(io, userId, { userId, ...presenceOf(userId) })

    // Ask for the current state of a set of users (thread header on open).
    socket.on('presence:query', (ids, ack) => {
      const list = Array.isArray(ids) ? ids.slice(0, 200).filter((id) => typeof id === 'string') : []
      const state = Object.fromEntries(list.map((id) => [id, presenceOf(id)]))
      if (typeof ack === 'function') ack(state)
      else socket.emit('presence:state', state)
    })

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
          imageId: normalized.imageId,
          replyToId: normalized.replyToId,
        })

        await deliverMessage(io, message)

        return respond({ ok: true, message, tempId })
      } catch (err) {
        console.error('[SOCKET message:send]', err)
        return respond({ ok: false, error: err.message || 'Could not send message' })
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
    // Fires on a closed tab, a lost connection, and a crashed browser alike: a
    // dead peer stops answering the ping, and Socket.IO drops it within its
    // ping timeout. Only the last socket of a user means "offline".
    socket.on('disconnect', (reason) => {
      const remaining = removeSocket(userId, socket.id)
      console.log(`[SOCKET] ${username} disconnected (${socket.id}) reason=${reason} sockets=${remaining}`)
      if (remaining === 0) {
        broadcastPresence(io, userId, { userId, ...presenceOf(userId) })
      }
    })
  })
}
