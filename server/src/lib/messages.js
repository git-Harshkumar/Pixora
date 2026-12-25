import prisma from './prisma.js'
import { sendPushToUser } from '../utils/push.js'

export const MAX_TEXT_LENGTH = 2000

/** Photo bytes are kept in the database, so a redeploy cannot lose them. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024
export const IMAGE_URL_PREFIX = '/api/messages/images/'
export const IMAGE_URL_RE = /^\/api\/messages\/images\/([0-9a-fA-F-]{36})$/

export const MESSAGE_SELECT = {
  id: true,
  text: true,
  imageUrl: true,
  createdAt: true,
  read: true,
  readAt: true,
  isReply: true,
  replyTo: { select: { id: true, text: true, imageUrl: true, sender: { select: { username: true } } } },
  sender: { select: { id: true, username: true, avatar: true } },
  receiver: { select: { id: true, username: true, avatar: true } },
}

export const imageUrlFor = (imageId) => `${IMAGE_URL_PREFIX}${imageId}`

/** The image row id behind one of our image URLs, or null for anything else. */
export const imageIdFromUrl = (url) => {
  const match = IMAGE_URL_RE.exec(typeof url === 'string' ? url.trim() : '')
  return match ? match[1] : null
}

const badRequest = (message) => {
  const err = new Error(message)
  err.status = 400
  return err
}

/**
 * Validate a message payload. Returns { text, imageUrl, imageId } or { error }.
 *
 * A photo has to be uploaded first: the client sends the URL the upload
 * endpoint handed back, and the server checks that this sender owns it.
 */
export const normalizeMessageInput = ({ text, imageUrl, replyToId } = {}) => {
  const cleanText = typeof text === 'string' ? text.trim() : ''
  const cleanImage = typeof imageUrl === 'string' ? imageUrl.trim() : ''

  if (!cleanText && !cleanImage) return { error: 'Message cannot be empty' }
  if (cleanText.length > MAX_TEXT_LENGTH) {
    return { error: `Message is too long (max ${MAX_TEXT_LENGTH} characters)` }
  }

  const imageId = cleanImage ? imageIdFromUrl(cleanImage) : null
  if (cleanImage && !imageId) return { error: 'Image must be uploaded first' }

  if (replyToId != null && (typeof replyToId !== 'string' || !/^[\w-]{1,64}$/.test(replyToId))) {
    return { error: 'That message is no longer available to reply to.' }
  }
  return { text: cleanText || null, imageUrl: cleanImage || null, imageId, replyToId: replyToId ?? null }
}

/**
 * Store a message, linking an uploaded photo when one is given.
 *
 * Sending the same photo twice (a retry after a lost acknowledgement) returns
 * the message that already holds it instead of failing or duplicating.
 */
export const createMessage = async ({ senderId, receiverId, text, imageUrl, imageId, replyToId }) => {
  const replyUnavailable = () => badRequest('That message is no longer available to reply to.')
  if (replyToId) {
    const parent = await prisma.message.findFirst({
      where: { id: replyToId, OR: [{ senderId, receiverId }, { senderId: receiverId, receiverId: senderId }] },
      select: { id: true },
    })
    if (!parent) throw replyUnavailable()
  }
  let image = null

  if (imageId) {
    image = await prisma.image.findFirst({
      where: { id: imageId, uploaderId: senderId },
      select: { id: true, messageId: true },
    })
    if (!image) throw badRequest('That image is not yours to send. Upload it again.')

    if (image.messageId) {
      const existing = await prisma.message.findFirst({
        where: { id: image.messageId, senderId, receiverId },
        select: MESSAGE_SELECT,
      })
      if (existing) return withReplyPreview(existing)
      throw badRequest('That image was already sent')
    }
  }

  const message = await prisma.message.create({
    data: { senderId, receiverId, text, imageUrl, replyToId, isReply: Boolean(replyToId) },
    select: MESSAGE_SELECT,
  }).catch((err) => {
    if (replyToId && err.code === 'P2003' && String(err.meta?.field_name).includes('replyToId')) throw replyUnavailable()
    throw err
  })

  if (image) {
    try {
      await prisma.image.update({ where: { id: image.id }, data: { messageId: message.id } })
    } catch (err) {
      // The photo went to another message in the meantime: undo this one.
      await prisma.message.delete({ where: { id: message.id } }).catch(() => {})
      throw badRequest('That image was already sent')
    }
  }

  return withReplyPreview(message)
}

export const withReplyPreview = (message) => {
  const parent = message.replyTo
  if (!parent) return message
  const chars = [...(parent.text || '').trim().replace(/\s+/gu, ' ')]
  return {
    ...message,
    replyTo: {
      id: parent.id,
      sender: { username: parent.sender.username },
      text: chars.length ? `${chars.slice(0, 96).join('')}${chars.length > 96 ? '…' : ''}` : null,
      hasImage: Boolean(parent.imageUrl),
    },
  }
}

// Do not suppress phone notifications just because a tab is connected on a
// different page. Only an active, focused view of this sender's thread counts.
const viewingThread = (io, recipientId, senderId) => {
  const room = io?.sockets?.adapter?.rooms?.get(recipientId)
  return !!room && [...room].some((id) => io.sockets.sockets.get(id)?.data.viewingThread === senderId)
}

export const deliverMessage = (io, message) => {
  io?.to(message.receiver.id).emit('message:receive', { message })
  io?.to(message.sender.id).emit('message:sent', { message })

  if (!viewingThread(io, message.receiver.id, message.sender.id)) {
    const preview = [...(message.text || 'Sent you a photo')].slice(0, 160).join('')
    // Push provider outages do not delay a saved message's socket / HTTP ACK.
    void sendPushToUser(message.receiver.id, {
      title: message.sender.username,
      body: preview,
      url: `/messages/${message.sender.id}`,
      tag: `dm-${message.sender.id}`,
    }).catch((err) => console.error('[PUSH delivery]', err.message))
  }
}
