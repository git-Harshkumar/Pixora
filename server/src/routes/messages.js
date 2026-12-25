import express from 'express'
import prisma from '../lib/prisma.js'
import { authenticate } from '../middleware/auth.js'
import { successResponse, errorResponse } from '../utils/response.js'
import upload from '../middleware/upload.js'
import {
  MESSAGE_SELECT,
  createMessage,
  deliverMessage,
  imageUrlFor,
  normalizeMessageInput,
  withReplyPreview,
} from '../lib/messages.js'
import { presenceOf } from '../lib/presence.js'

const router = express.Router()

const THREAD_PAGE_SIZE = 30

// Multer errors (wrong type, too large) are client mistakes, not server faults.
const uploadSingle = (field) => (req, res, next) =>
  upload.single(field)(req, res, (err) => {
    if (!err) return next()
    const message =
      err.code === 'LIMIT_FILE_SIZE'
        ? 'Image is too large (max 10 MB)'
        : err.message || 'Could not read the image'
    return errorResponse(res, message, 400)
  })

// An upload that never became a message is dead weight in the database. Clear
// those out once in a while (at most every ten minutes per process).
let lastSweepAt = 0
const sweepAbandonedUploads = () => {
  const now = Date.now()
  if (now - lastSweepAt < 10 * 60 * 1000) return
  lastSweepAt = now
  prisma.image
    .deleteMany({ where: { messageId: null, createdAt: { lt: new Date(now - 24 * 60 * 60 * 1000) } } })
    .catch((err) => console.error('[MESSAGES SWEEP]', err.message))
}

const threadWhere = (a, b) => ({
  OR: [
    { senderId: a, receiverId: b },
    { senderId: b, receiverId: a },
  ],
})

/**
 * Relationship between viewer and target:
 * 'following' | 'requested' | 'none', plus whether the target follows back.
 */
const relationshipFor = async (viewerId, targetId) => {
  if (!viewerId || viewerId === targetId) {
    return { followState: 'none', followsYou: false }
  }

  const [follow, request, reverse] = await Promise.all([
    prisma.follow.findUnique({
      where: { followerId_followingId: { followerId: viewerId, followingId: targetId } },
      select: { followerId: true },
    }),
    prisma.followRequest.findUnique({
      where: { requesterId_targetId: { requesterId: viewerId, targetId } },
      select: { id: true },
    }),
    prisma.follow.findUnique({
      where: { followerId_followingId: { followerId: targetId, followingId: viewerId } },
      select: { followerId: true },
    }),
  ])

  return {
    followState: follow ? 'following' : request ? 'requested' : 'none',
    followsYou: Boolean(reverse),
  }
}

// ─── POST /api/messages/upload ────────────────────────────────────────────────
// Store a photo for a message. The bytes go into the database (an Image row),
// not onto the server's disk, so the photo still exists after a redeploy. The
// returned URL is what the message carries; the row is linked to the message
// when that message is sent.
router.post('/upload', authenticate, uploadSingle('image'), async (req, res) => {
  try {
    if (!req.file) return errorResponse(res, 'Image is required', 400)

    const image = await prisma.image.create({
      data: {
        data: req.file.buffer,
        mimeType: req.file.mimetype,
        byteSize: req.file.size,
        uploaderId: req.user.id,
      },
      select: { id: true, mimeType: true, byteSize: true },
    })

    sweepAbandonedUploads()

    return successResponse(
      res,
      { url: imageUrlFor(image.id), id: image.id, mimeType: image.mimeType, byteSize: image.byteSize },
      'Image uploaded',
      201
    )
  } catch (err) {
    console.error('[MESSAGES UPLOAD]', err)
    return errorResponse(res, 'Could not upload image', 500)
  }
})

// ─── GET /api/messages/images/:imageId ────────────────────────────────────────
// The photo itself, straight out of the database. Ids are random UUIDs and the
// bytes never change, so it can be cached forever.
router.get('/images/:imageId', async (req, res) => {
  try {
    const etag = `"img-${req.params.imageId}"`
    if (req.headers['if-none-match'] === etag) return res.status(304).end()

    const image = await prisma.image.findUnique({
      where: { id: req.params.imageId },
      select: { data: true, mimeType: true, byteSize: true },
    })
    if (!image) return errorResponse(res, 'Image not found', 404)

    res.set({
      'Content-Type': image.mimeType,
      'Content-Length': String(image.byteSize),
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
      ETag: etag,
    })
    return res.send(Buffer.from(image.data))
  } catch (err) {
    console.error('[MESSAGES IMAGE]', err)
    return errorResponse(res, 'Could not load image', 500)
  }
})

// ─── GET /api/messages/:userId ────────────────────────────────────────────────
// One page of the thread, newest page first. ?before=<messageId>&limit=30
router.get('/:userId', authenticate, async (req, res) => {
  try {
    const currentUserId = req.user.id
    const otherUserId = req.params.userId

    if (otherUserId === currentUserId) {
      return errorResponse(res, 'You cannot open a conversation with yourself', 400)
    }

    const otherUser = await prisma.user.findUnique({
      where: { id: otherUserId },
      select: { id: true, username: true, avatar: true, bio: true },
    })
    if (!otherUser) return errorResponse(res, 'User not found', 404)

    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || THREAD_PAGE_SIZE, 1), 100)
    const before = typeof req.query.before === 'string' ? req.query.before : null

    let cursor = null
    if (before) {
      const anchor = await prisma.message.findUnique({ where: { id: before } })
      // If the anchor is gone or belongs to another thread, ignore it.
      if (
        anchor &&
        ((anchor.senderId === currentUserId && anchor.receiverId === otherUserId) ||
          (anchor.senderId === otherUserId && anchor.receiverId === currentUserId))
      ) {
        cursor = { id: anchor.id }
      }
    }

    const rows = await prisma.message.findMany({
      where: threadWhere(currentUserId, otherUserId),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(cursor && { cursor, skip: 1 }),
      select: MESSAGE_SELECT,
    })

    const hasMore = rows.length > limit
    const page = hasMore ? rows.slice(0, limit) : rows
    const messages = page.reverse().map(withReplyPreview)

    const relationship = await relationshipFor(currentUserId, otherUserId)

    // Opening the thread (no ?before) marks everything unread as read and tells
    // the sender, so their side can show "Seen".
    let readIds = []
    let readAt = null
    if (!before) {
      const unread = await prisma.message.findMany({
        where: { senderId: otherUserId, receiverId: currentUserId, read: false },
        select: { id: true },
      })
      if (unread.length) {
        readAt = new Date()
        readIds = unread.map((m) => m.id)
        await prisma.message.updateMany({
          where: { id: { in: readIds } },
          data: { read: true, readAt },
        })
        for (const msg of messages) {
          if (readIds.includes(msg.id)) {
            msg.read = true
            msg.readAt = readAt
          }
        }
        req.app.get('io')?.to(otherUserId).emit('messages:read', {
          by: currentUserId,
          messageIds: readIds,
          readAt,
        })
      }
    }

    return successResponse(res, {
      messages,
      otherUser: { ...otherUser, ...relationship, ...presenceOf(otherUserId) },
      hasMore,
      nextCursor: hasMore ? messages[0]?.id ?? null : null,
      markedRead: readIds.length,
    })
  } catch (err) {
    console.error('[MESSAGES GET]', err)
    return errorResponse(res, 'Could not fetch messages', 500)
  }
})

// ─── DELETE /api/messages/:userId ─────────────────────────────────────────────
// Clear a conversation for both people. Every message between the two of them
// is deleted, and the photos that belong to those messages go with them (the
// Image rows cascade from the message). Only a participant can do this; anyone
// else gets the same empty answer, which says nothing about whether a
// conversation exists.
router.delete('/:userId', authenticate, async (req, res) => {
  try {
    const me = req.user.id
    const other = req.params.userId
    if (!other || other === me) return successResponse(res, { deleted: 0 })

    const where = threadWhere(me, other)
    const photos = await prisma.image.count({ where: { message: where } })
    const { count } = await prisma.message.deleteMany({ where })

    const io = req.app.get('io')
    const payload = { by: me, participants: [me, other], deleted: count, photos }
    io?.to(me).emit('messages:cleared', payload)
    io?.to(other).emit('messages:cleared', payload)

    return successResponse(res, { deleted: count, photos }, count ? 'Conversation cleared' : 'Nothing to clear')
  } catch (err) {
    console.error('[MESSAGES CLEAR]', err)
    return errorResponse(res, 'Could not clear the conversation', 500)
  }
})

// ─── POST /api/messages/:userId/read ──────────────────────────────────────────
// Mark the thread as read without fetching it (used while the thread is open).
router.post('/:userId/read', authenticate, async (req, res) => {
  try {
    const currentUserId = req.user.id
    const otherUserId = req.params.userId

    const unread = await prisma.message.findMany({
      where: { senderId: otherUserId, receiverId: currentUserId, read: false },
      select: { id: true },
    })

    if (!unread.length) return successResponse(res, { count: 0, readAt: null })

    const readAt = new Date()
    const messageIds = unread.map((m) => m.id)
    await prisma.message.updateMany({
      where: { id: { in: messageIds } },
      data: { read: true, readAt },
    })

    req.app.get('io')?.to(otherUserId).emit('messages:read', {
      by: currentUserId,
      messageIds,
      readAt,
    })

    return successResponse(res, { count: messageIds.length, readAt, messageIds })
  } catch (err) {
    console.error('[MESSAGES READ]', err)
    return errorResponse(res, 'Could not mark messages as read', 500)
  }
})

// ─── POST /api/messages ───────────────────────────────────────────────────────
// HTTP fallback for sending when the socket is not connected.
router.post('/', authenticate, async (req, res) => {
  try {
    const { receiverId } = req.body || {}
    if (!receiverId) return errorResponse(res, 'receiverId is required', 400)
    if (receiverId === req.user.id) {
      return errorResponse(res, 'You cannot message yourself', 400)
    }

    const receiver = await prisma.user.findUnique({
      where: { id: receiverId },
      select: { id: true },
    })
    if (!receiver) return errorResponse(res, 'User not found', 404)

    const normalized = normalizeMessageInput(req.body)
    if (normalized.error) return errorResponse(res, normalized.error, 400)

    const message = await createMessage({
      senderId: req.user.id,
      receiverId,
      text: normalized.text,
      imageUrl: normalized.imageUrl,
      imageId: normalized.imageId,
      replyToId: normalized.replyToId,
    })

    await deliverMessage(req.app.get('io'), message)

    return successResponse(res, { message }, 'Message sent', 201)
  } catch (err) {
    console.error('[MESSAGES SEND]', err)
    return errorResponse(res, err.message || 'Could not send message', err.status || 500)
  }
})

// ─── GET /api/messages (conversations list) ───────────────────────────────────
router.get('/', authenticate, async (req, res) => {
  try {
    const userId = req.user.id

    // Latest message per conversation partner (Postgres DISTINCT ON).
    const latest = await prisma.$queryRaw`
      SELECT DISTINCT ON (partner) id, text, "imageUrl", "createdAt", read, "senderId", "receiverId", partner
      FROM (
        SELECT m.id, m.text, m."imageUrl", m."createdAt", m.read, m."senderId", m."receiverId",
          CASE WHEN m."senderId" = ${userId} THEN m."receiverId" ELSE m."senderId" END AS partner
        FROM "Message" m
        WHERE m."senderId" = ${userId} OR m."receiverId" = ${userId}
      ) t
      ORDER BY partner, "createdAt" DESC, id DESC
    `

    const unreadRows = await prisma.message.groupBy({
      by: ['senderId'],
      where: { receiverId: userId, read: false },
      _count: { _all: true },
    })
    const unreadBySender = new Map(unreadRows.map((r) => [r.senderId, r._count._all]))

    const partnerIds = latest.map((row) => row.partner).filter((id) => id !== userId)
    const partners = partnerIds.length
      ? await prisma.user.findMany({
          where: { id: { in: partnerIds } },
          select: { id: true, username: true, avatar: true },
        })
      : []
    const partnerById = new Map(partners.map((u) => [u.id, u]))

    const [outgoingRequests, incomingRequests] = await Promise.all([
      prisma.followRequest.findMany({
        where: { requesterId: userId, targetId: { in: partnerIds } },
        select: { targetId: true },
      }),
      prisma.followRequest.findMany({
        where: { targetId: userId, requesterId: { in: partnerIds } },
        select: { requesterId: true },
      }),
    ])
    const outgoingPending = new Set(outgoingRequests.map((r) => r.targetId))
    const incomingPending = new Set(incomingRequests.map((r) => r.requesterId))

    const conversations = latest
      .filter((row) => row.partner && row.partner !== userId && partnerById.has(row.partner))
      .map((row) => {
        const partner = partnerById.get(row.partner)
        return {
          user: { ...partner, ...presenceOf(partner.id) },
          lastMessage: {
            id: row.id,
            text: row.text,
            imageUrl: row.imageUrl,
            createdAt: row.createdAt,
            read: row.read,
            senderId: row.senderId,
            receiverId: row.receiverId,
          },
          unreadCount: unreadBySender.get(row.partner) || 0,
          requestState: outgoingPending.has(row.partner)
            ? 'outgoing'
            : incomingPending.has(row.partner)
            ? 'incoming'
            : null,
        }
      })
      .sort((a, b) => new Date(b.lastMessage.createdAt) - new Date(a.lastMessage.createdAt))

    return successResponse(res, { conversations })
  } catch (err) {
    console.error('[MESSAGES LIST]', err)
    return errorResponse(res, 'Could not fetch conversations', 500)
  }
})

export default router
