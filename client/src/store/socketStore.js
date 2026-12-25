import { create } from 'zustand'
import { io } from 'socket.io-client'
import api from '../lib/api'

const SOCKET_URL =
  import.meta.env.VITE_SOCKET_URL ||
  import.meta.env.VITE_API_URL ||
  'http://localhost:5000'

const ACK_TIMEOUT_MS = 12000

export const useSocketStore = create((set, get) => ({
  socket: null,
  connected: false,

  connect: (token) => {
    const existing = get().socket
    if (existing) {
      if (existing.auth?.token === token) {
        if (!existing.connected) existing.connect()
        return existing
      }
      existing.disconnect()
    }

    const socket = io(SOCKET_URL, {
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 500,
      reconnectionDelayMax: 5000,
    })

    socket.on('connect', () => {
      console.log('[Socket] Connected:', socket.id)
      set({ connected: true })
    })

    socket.on('disconnect', (reason) => {
      console.log('[Socket] Disconnected:', reason)
      set({ connected: false })
    })

    socket.on('connect_error', (err) => {
      console.error('[Socket] Error:', err.message)
    })

    set({ socket })
    return socket
  },

  disconnect: () => {
    get().socket?.disconnect()
    set({ socket: null, connected: false })
  },

  /**
   * Send a message. Uses the socket (with an ack) while connected and falls back
   * to HTTP when there is no live connection, so a send is never silently lost.
   */
  sendMessage: async ({ receiverId, text, imageUrl, tempId }) => {
    const socket = get().socket

    if (socket?.connected) {
      try {
        const response = await new Promise((resolve, reject) => {
          socket.timeout(ACK_TIMEOUT_MS).emit(
            'message:send',
            { receiverId, text, imageUrl, tempId },
            (err, res) => {
              if (err) return reject(new Error('Message timed out'))
              if (!res?.ok) return reject(new Error(res?.error || 'Could not send message'))
              resolve(res)
            }
          )
        })
        return response.message
      } catch (err) {
        // The socket is up but the send failed: surface it instead of retrying
        // over HTTP, which could duplicate a message the server already stored.
        throw err
      }
    }

    const { data } = await api.post('/messages', { receiverId, text, imageUrl })
    return data.data.message
  },

  startTyping: (receiverId) => {
    get().socket?.emit('typing:start', { receiverId })
  },

  stopTyping: (receiverId) => {
    get().socket?.emit('typing:stop', { receiverId })
  },
}))
