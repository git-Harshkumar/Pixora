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
export const normalizeMessageInput = ({ text, imageUrl } = {}) => {
  const cleanText = typeof text === 'string' ? text.trim() : ''
  const cleanImage = typeof imageUrl === 'string' ? imageUrl.trim() : ''

  if (!cleanText && !cleanImage) return { error: 'Message cannot be empty' }
  if (cleanText.length > MAX_TEXT_LENGTH) {
    return { error: `Message is too long (max ${MAX_TEXT_LENGTH} characters)` }
  }

  const imageId = cleanImage ? imageIdFromUrl(cleanImage) : null
  if (cleanImage && !imageId) return { error: 'Image must be uploaded first' }

  return { text: cleanText || null, imageUrl: cleanImage || null, imageId }
}

/**
 * Store a message, linking an uploaded photo when one is given.
 *
 * Sending the same photo twice (a retry after a lost acknowledgement) returns
 * the message that already holds it instead of failing or duplicating.
 */
export const createMessage = async ({ senderId, receiverId, text, imageUrl, imageId }) => {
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
      if (existing) return existing
      throw badRequest('That image was already sent')
    }
  }

  const message = await prisma.message.create({
    data: { senderId, receiverId, text, imageUrl },
    select: MESSAGE_SELECT,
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

  return message
}

export const userRoomSize = (io, userId) =>
  io?.sockets?.adapter?.rooms?.get(userId)?.size || 0

/**
 * Push a freshly stored message to both sides and notify an offline receiver.
 */
export const deliverMessage = async (io, message) => {
  io?.to(message.receiver.id).emit('message:receive', { message })
  io?.to(message.sender.id).emit('message:sent', { message })

  const receiverOnline = userRoomSize(io, message.receiver.id) > 0
  if (!receiverOnline) {
    await sendPushToUser(message.receiver.id, {
      title: message.sender.username,
      body: message.text ? message.text : 'Sent you a photo',
      url: `/messages/${message.sender.id}`,
      tag: `dm-${message.sender.id}`,
    })
  }

  return { receiverOnline }
}
