import prisma from './prisma.js'
import { sendPushToUser } from '../utils/push.js'

export const MAX_TEXT_LENGTH = 2000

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

const isAllowedImageUrl = (value) =>
  typeof value === 'string' &&
  (value.startsWith('https://') || value.startsWith('http://') || value.startsWith('/uploads/'))

/**
 * Validate a message payload. Returns { text, imageUrl } or { error }.
 */
export const normalizeMessageInput = ({ text, imageUrl } = {}) => {
  const cleanText = typeof text === 'string' ? text.trim() : ''
  const cleanImage = typeof imageUrl === 'string' ? imageUrl.trim() : ''

  if (!cleanText && !cleanImage) return { error: 'Message cannot be empty' }
  if (cleanText.length > MAX_TEXT_LENGTH) {
    return { error: `Message is too long (max ${MAX_TEXT_LENGTH} characters)` }
  }
  if (cleanImage && !isAllowedImageUrl(cleanImage)) {
    return { error: 'Invalid image URL' }
  }

  return { text: cleanText || null, imageUrl: cleanImage || null }
}

export const createMessage = ({ senderId, receiverId, text, imageUrl }) =>
  prisma.message.create({
    data: { senderId, receiverId, text, imageUrl },
    select: MESSAGE_SELECT,
  })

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
