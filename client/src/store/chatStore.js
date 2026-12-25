import { create } from 'zustand'
import api from '../lib/api'
import { useAuthStore } from './authStore'
import { useSocketStore } from './socketStore'

const THREAD_PAGE = 30

const newTempId = () =>
  `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

const byCreatedAt = (a, b) => {
  const diff = new Date(a.createdAt) - new Date(b.createdAt)
  if (diff !== 0) return diff
  return a.id < b.id ? -1 : 1
}

const sortMessages = (list) => [...list].sort(byCreatedAt)

/** Move a conversation to the top with an updated last message. */
const upsertConversation = (conversations, partner, lastMessage, extra = {}) => {
  const existing = conversations.find((c) => c.user.id === partner.id)
  const rest = conversations.filter((c) => c.user.id !== partner.id)
  const next = {
    user: existing?.user || partner,
    lastMessage,
    unreadCount: 0,
    requestState: existing?.requestState ?? null,
    ...existing,
    ...extra,
  }
  next.user = existing?.user || partner
  next.lastMessage = lastMessage
  return [next, ...rest]
}

export const useChatStore = create((set, get) => ({
  conversations: [],
  conversationsLoaded: false,
  messages: {},
  hasMore: {},
  activeUserId: null,
  typing: {},
  loadingThread: false,
  loadingMore: false,

  setActiveThread: (userId) => set({ activeUserId: userId }),

  fetchConversations: async () => {
    try {
      const { data } = await api.get('/messages')
      set({ conversations: data.data.conversations, conversationsLoaded: true })
    } catch (err) {
      console.error('fetchConversations error', err)
      set({ conversationsLoaded: true })
    }
  },

  fetchMessages: async (userId) => {
    if (!userId) return
    set({ loadingThread: true })
    try {
      const { data } = await api.get(`/messages/${userId}`, {
        params: { limit: THREAD_PAGE },
      })
      set((state) => ({
        messages: { ...state.messages, [userId]: sortMessages(data.data.messages) },
        hasMore: { ...state.hasMore, [userId]: data.data.hasMore },
        loadingThread: false,
        conversations: state.conversations.map((c) =>
          c.user.id === userId ? { ...c, unreadCount: 0 } : c
        ),
      }))
    } catch (err) {
      console.error('fetchMessages error', err)
      set({ loadingThread: false })
    }
  },

  loadOlderMessages: async (userId, limit = THREAD_PAGE) => {
    const state = get()
    const token = useAuthStore.getState().token
    const list = state.messages[userId] || []
    if (!list.length || !state.hasMore[userId] || state.loadingMore) return

    set({ loadingMore: true })
    try {
      const { data } = await api.get(`/messages/${userId}`, {
        params: { before: list[0].id, limit },
      })
      if (useAuthStore.getState().token !== token || !(get().messages[userId] || []).some((m) => m.id === list[0].id)) {
        if (useAuthStore.getState().token === token) set({ loadingMore: false })
        return false
      }
      set((s) => ({
        messages: {
          ...s.messages,
          [userId]: sortMessages([...new Map([...data.data.messages, ...(s.messages[userId] || [])].map((message) => [message.id, message])).values()]),
        },
        hasMore: { ...s.hasMore, [userId]: data.data.hasMore },
        loadingMore: false,
      }))
      return data.data.messages.length > 0
    } catch (err) {
      console.error('loadOlderMessages error', err)
      set({ loadingMore: false })
    }
  },

  /** Tell the server the thread has been seen (gives the sender a read receipt). */
  markThreadRead: async (userId) => {
    try {
      await api.post(`/messages/${userId}/read`)
      set((state) => ({
        conversations: state.conversations.map((c) =>
          c.user.id === userId ? { ...c, unreadCount: 0 } : c
        ),
      }))
    } catch (err) {
      console.error('markThreadRead error', err)
    }
  },

  /** A message arrived over the socket (from either side). */
  receiveMessage: (message) => {
    const me = useAuthStore.getState().user?.id
    const partner = message.sender.id === me ? message.receiver : message.sender
    const isMine = message.sender.id === me
    const isOpen = get().activeUserId === partner.id

    set((state) => {
      const existing = state.messages[partner.id] || (isOpen ? [] : null)
      let messages = state.messages
      if (existing && !existing.some((m) => m.id === message.id)) {
        messages = {
          ...state.messages,
          [partner.id]: sortMessages([...existing, message]),
        }
      }

      const conversation = state.conversations.find((c) => c.user.id === partner.id)
      const unread = isMine || isOpen ? 0 : (conversation?.unreadCount || 0) + 1

      return {
        messages,
        conversations: upsertConversation(state.conversations, partner, message, {
          unreadCount: unread,
        }),
      }
    })
  },

  /** The server confirmed a message we sent (replaces the optimistic copy). */
  confirmSent: (message, tempId) => {
    if (useAuthStore.getState().user?.id !== message.sender.id) return
    const partner = message.receiver
    set((state) => {
      const list = state.messages[partner.id] || []
      const temp = list.find((m) => m.id === tempId)
      const withoutTemp = list.filter((m) => m.id !== message.id && m.id !== tempId)

      // Keep showing the local copy of a photo we just sent, so the sender does
      // not download their own upload again on a slow connection.
      const merged =
        temp?.localImageUrl && message.imageUrl
          ? { ...message, pending: false, localImageUrl: temp.localImageUrl }
          : { ...message, pending: false }

      return {
        messages: {
          ...state.messages,
          [partner.id]: sortMessages([...withoutTemp, merged]),
        },
        conversations: upsertConversation(state.conversations, partner, message),
      }
    })
  },

  /** The other side opened the thread: flip our sent messages to read. */
  markReadByPartner: ({ by, messageIds, readAt }) => {
    set((state) => {
      const list = state.messages[by]
      if (!list) return {}
      const ids = new Set(messageIds || [])
      return {
        messages: {
          ...state.messages,
          [by]: list.map((m) =>
            ids.has(m.id) ? { ...m, read: true, readAt: readAt || m.readAt } : m
          ),
        },
      }
    })
  },

  /** Clear the conversation for both people (server-side delete). */
  clearConversation: async (partnerId) => {
    const { data } = await api.delete(`/messages/${partnerId}`)
    get().forgetConversation(partnerId)
    return data?.data || {}
  },

  /** Drop a conversation and its thread from this client (used on both sides). */
  forgetConversation: (partnerId) => {
    set((state) => {
      const messages = { ...state.messages }
      delete messages[partnerId]
      return {
        messages,
        hasMore: { ...state.hasMore, [partnerId]: false },
        conversations: state.conversations.filter((c) => c.user.id !== partnerId),
      }
    })
  },

  /** The other side cleared the conversation. */
  handleCleared: ({ participants = [], by } = {}) => {
    const me = useAuthStore.getState().user?.id
    const other = participants.find((id) => id !== me) || by
    if (other && other !== me) get().forgetConversation(other)
  },

  setTyping: ({ senderId, typing }) => {
    set((state) => ({ typing: { ...state.typing, [senderId]: Boolean(typing) } }))
  },

  _patchOptimistic: (partnerId, tempId, patch) => {
    set((state) => {
      const list = (state.messages[partnerId] || []).map((m) =>
        m.id === tempId ? { ...m, ...patch } : m
      )

      // A failed message never reached the server, so it must not stay in the
      // conversation preview as if it had been sent.
      let conversations = state.conversations
      if (patch.failed) {
        const me = useAuthStore.getState().user?.id
        const lastSent = [...list].reverse().find((m) => !m.failed && !m.pending)
        if (lastSent) {
          const partner = lastSent.sender.id === me ? lastSent.receiver : lastSent.sender
          if (partner?.id) {
            conversations = upsertConversation(state.conversations, partner, lastSent)
          }
        }
      }

      return { messages: { ...state.messages, [partnerId]: list }, conversations }
    })
  },

  _appendOptimistic: (partnerId, message) => {
    set((state) => ({
      messages: {
        ...state.messages,
        [partnerId]: sortMessages([...(state.messages[partnerId] || []), message]),
      },
      conversations: upsertConversation(state.conversations, message.receiver, message, {
        unreadCount: 0,
      }),
    }))
  },

  /** Send a text message optimistically, with retry on failure. */
  sendMessage: async (partnerId, { text, imageUrl, replyTo } = {}) => {
    const me = useAuthStore.getState().user
    if (!me?.id || !partnerId) return null

    const tempId = newTempId()
    get()._appendOptimistic(partnerId, {
      id: tempId,
      text: text || null,
      imageUrl: imageUrl || null,
      createdAt: new Date().toISOString(),
      read: false,
      readAt: null,
      pending: true,
      sender: { id: me.id, username: me.username, avatar: me.avatar },
      receiver: { id: partnerId },
      isReply: Boolean(replyTo),
      replyTo,
      _payload: { text, imageUrl, replyToId: replyTo?.id },
    })

    try {
      const message = await useSocketStore.getState().sendMessage({
        receiverId: partnerId,
        text,
        imageUrl,
        replyToId: replyTo?.id,
        tempId,
      })
      get().confirmSent(message, tempId)
      return message
    } catch (err) {
      get()._patchOptimistic(partnerId, tempId, {
        pending: false,
        failed: true,
        error: err.message || 'Could not send',
      })
      return null
    }
  },

  /** Upload an image and send it as a message, with progress and retry. */
  sendImage: async (partnerId, file, replyTo) => {
    const me = useAuthStore.getState().user
    if (!me?.id || !partnerId || !file) return null

    const tempId = newTempId()
    const localUrl = URL.createObjectURL(file)

    get()._appendOptimistic(partnerId, {
      id: tempId,
      text: null,
      imageUrl: localUrl,
      localImageUrl: localUrl,
      createdAt: new Date().toISOString(),
      read: false,
      readAt: null,
      pending: true,
      uploading: true,
      progress: 0,
      sender: { id: me.id, username: me.username, avatar: me.avatar },
      receiver: { id: partnerId },
      isReply: Boolean(replyTo),
      replyTo,
      _payload: { file, replyToId: replyTo?.id },
    })

    return get()._uploadAndSend(partnerId, tempId, file, replyTo?.id)
  },

  retryMessage: async (partnerId, tempId) => {
    const message = (get().messages[partnerId] || []).find((m) => m.id === tempId)
    if (!message?._payload) return

    get()._patchOptimistic(partnerId, tempId, {
      failed: false,
      pending: true,
      error: null,
    })

    if (message._payload.file) {
      return get()._uploadAndSend(partnerId, tempId, message._payload.file, message._payload.replyToId)
    }

    try {
      const sent = await useSocketStore.getState().sendMessage({
        receiverId: partnerId,
        text: message._payload.text,
        imageUrl: message._payload.imageUrl,
        replyToId: message._payload.replyToId,
        tempId,
      })
      get().confirmSent(sent, tempId)
      return sent
    } catch (err) {
      get()._patchOptimistic(partnerId, tempId, {
        pending: false,
        failed: true,
        error: err.message || 'Could not send',
      })
      return null
    }
  },

  _uploadAndSend: async (partnerId, tempId, file, replyToId) => {
    try {
      const form = new FormData()
      form.append('image', file)

      const { data } = await api.post('/messages/upload', form, {
        onUploadProgress: (event) => {
          if (!event.total) return
          const progress = Math.round((event.loaded / event.total) * 100)
          get()._patchOptimistic(partnerId, tempId, { progress })
        },
      })

      get()._patchOptimistic(partnerId, tempId, { uploading: false, progress: 100 })

      const message = await useSocketStore.getState().sendMessage({
        receiverId: partnerId,
        imageUrl: data.data.url,
        replyToId,
        tempId,
      })
      get().confirmSent(message, tempId)
      return message
    } catch (err) {
      get()._patchOptimistic(partnerId, tempId, {
        uploading: false,
        pending: false,
        failed: true,
        error: err.response?.data?.message || err.message || 'Could not send image',
      })
      return null
    }
  },
}))
