import React, { useEffect, useRef, useState, useCallback } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  Send, ArrowLeft, ImagePlus, Loader2, RotateCcw, ChevronUp, Clock, Trash2,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useChatStore } from '../store/chatStore'
import { useSocketStore } from '../store/socketStore'
import { useAuthStore } from '../store/authStore'
import Avatar from './Avatar'
import PresenceDot from './PresenceDot'
import TypingIndicator from './TypingIndicator'
import ImageLightbox from './ImageLightbox'
import { formatDistanceToNow } from '../utils/time'
import { prepareImage } from '../lib/image'
import { mediaUrl } from '../lib/api'

const MAX_IMAGE_BYTES = 10 * 1024 * 1024

const ChatWindow = ({ userId, otherUser }) => {
  const { user } = useAuthStore()
  const {
    messages, hasMore, typing, loadingThread, loadingMore,
    fetchMessages, loadOlderMessages, markThreadRead, setActiveThread,
    sendMessage, sendImage, retryMessage,
  } = useChatStore()
  const { startTyping, stopTyping, presence, queryPresence, mergePresence } = useSocketStore()
  const { clearConversation } = useChatStore()
  const navigate = useNavigate()

  const [text, setText] = useState('')
  const [isTyping, setIsTyping] = useState(false)
  const [lightbox, setLightbox] = useState(null)
  const [confirmClear, setConfirmClear] = useState(false)
  const [clearing, setClearing] = useState(false)
  const typingTimeoutRef = useRef(null)
  const listRef = useRef(null)
  const bottomRef = useRef(null)
  const fileInputRef = useRef(null)
  const atBottomRef = useRef(true)

  const threadMessages = messages[userId] || []
  const partnerTyping = Boolean(typing[userId])
  const canLoadOlder = Boolean(hasMore[userId])

  // Presence of the other person: from the socket, with the value the thread
  // response carried as the starting point.
  const partnerPresence = presence[userId] || {
    online: Boolean(otherUser?.online),
    lastSeen: otherUser?.lastSeen || null,
  }

  // Load the thread when it opens
  useEffect(() => {
    setActiveThread(userId)
    setText('')
    fetchMessages(userId)
    return () => setActiveThread(null)
  }, [userId])

  // Ask the server who is online right now (the socket also pushes changes).
  useEffect(() => {
    if (!userId) return
    queryPresence([userId]).then((state) => {
      if (state && Object.keys(state).length) mergePresence(state)
    })
  }, [userId])

  // Keep the view pinned to the newest message
  useEffect(() => {
    const list = listRef.current
    if (!list) return
    const distanceFromBottom = list.scrollHeight - list.scrollTop - list.clientHeight
    if (distanceFromBottom < 220) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
    }
  }, [threadMessages.length, partnerTyping])

  useEffect(() => {
    const list = listRef.current
    if (list) list.scrollTop = list.scrollHeight
  }, [userId])

  // Keep the newest message in view. This has to survive three things that
  // change the list's height without adding a message: the on-screen keyboard
  // opening (the viewport shrinks), the composer growing, and a photo finishing
  // its load. The reader is only followed when they were already at the bottom.
  useEffect(() => {
    const list = listRef.current
    if (!list) return undefined

    const isAtBottom = () =>
      list.scrollHeight - list.scrollTop - list.clientHeight < 260

    const onScroll = () => {
      atBottomRef.current = isAtBottom()
    }

    // Scroll after the browser has laid the new size out, not before: on the
    // resize itself scrollHeight/clientHeight are still the old ones.
    const pinAfterLayout = () => {
      if (!atBottomRef.current) return
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          const node = listRef.current
          if (node && atBottomRef.current) node.scrollTop = node.scrollHeight
        })
      })
    }

    const observer = new ResizeObserver(pinAfterLayout)
    observer.observe(list)
    if (list.firstElementChild) observer.observe(list.firstElementChild)

    list.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', pinAfterLayout)
    window.visualViewport?.addEventListener('resize', pinAfterLayout)

    return () => {
      observer.disconnect()
      list.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', pinAfterLayout)
      window.visualViewport?.removeEventListener('resize', pinAfterLayout)
    }
  }, [userId])

  /** A photo just took up space: follow it if the reader is at the bottom. */
  const keepAtBottomAfterLoad = () => {
    if (!atBottomRef.current) return
    const list = listRef.current
    if (list) requestAnimationFrame(() => { list.scrollTop = list.scrollHeight })
  }

  // Mark the thread read while it is open and the tab is visible
  useEffect(() => {
    if (!threadMessages.length) return
    const markRead = () => {
      if (document.visibilityState === 'visible') markThreadRead(userId)
    }
    markRead()
    document.addEventListener('visibilitychange', markRead)
    return () => document.removeEventListener('visibilitychange', markRead)
  }, [userId, threadMessages.length])

  const handleInput = (e) => {
    setText(e.target.value)
    if (!isTyping) {
      setIsTyping(true)
      startTyping(userId)
    }
    clearTimeout(typingTimeoutRef.current)
    typingTimeoutRef.current = setTimeout(() => {
      setIsTyping(false)
      stopTyping(userId)
    }, 1500)
  }

  const handleSend = (e) => {
    e?.preventDefault?.()
    const trimmed = text.trim()
    if (!trimmed) return
    sendMessage(userId, { text: trimmed })
    setText('')
    clearTimeout(typingTimeoutRef.current)
    setIsTyping(false)
    stopTyping(userId)
  }

  const sendFile = useCallback(
    async (file) => {
      if (!file) return
      if (!file.type.startsWith('image/')) {
        toast.error('Only images can be sent')
        return
      }
      if (file.size > MAX_IMAGE_BYTES) {
        toast.error('That image is too large (max 10 MB)')
        return
      }
      const prepared = await prepareImage(file)
      sendImage(userId, prepared)
    },
    [userId, sendImage]
  )

  const handleFilePick = (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    sendFile(file)
  }

  const handlePaste = (e) => {
    const item = Array.from(e.clipboardData?.items || []).find((i) =>
      i.type.startsWith('image/')
    )
    if (item) {
      e.preventDefault()
      sendFile(item.getAsFile())
    }
  }

  const openLightbox = (message) =>
    setLightbox({
      src: mediaUrl(message.localImageUrl || message.imageUrl),
      alt: message.text || `Photo from ${message.sender.username}`,
    })

  const lastOwnMessage = [...threadMessages].reverse().find((m) => m.sender.id === user?.id)

  const statusText = partnerTyping
    ? 'typing…'
    : partnerPresence.online
    ? 'Online'
    : partnerPresence.lastSeen
    ? `Last seen ${formatDistanceToNow(partnerPresence.lastSeen)}`
    : 'Offline'

  return (
    <div className="flex flex-col h-full min-w-0">
      {/* Header */}
      <div className="flex items-center gap-3 px-4 py-3 border-b border-surface-border shrink-0">
        <Link
          to="/messages"
          data-testid="back-to-list"
          aria-label="Back to conversations"
          className="md:hidden p-1.5 -ml-1 text-gray-400 hover:text-white"
        >
          <ArrowLeft size={20} />
        </Link>
        {otherUser && (
          <>
            <div className="relative shrink-0">
              <Avatar src={otherUser.avatar} username={otherUser.username} size="sm" />
              <PresenceDot
                online={partnerPresence.online}
                className="absolute -bottom-0.5 -right-0.5"
              />
            </div>
            <div className="min-w-0">
              <Link
                to={`/profile/${otherUser.username}`}
                className="font-semibold text-sm text-white hover:underline block truncate"
              >
                {otherUser.username}
              </Link>
              <p
                className={`text-xs ${
                  partnerPresence.online && !partnerTyping ? 'text-emerald-400' : 'text-gray-500'
                }`}
                data-testid="presence-label"
              >
                {statusText}
                {otherUser.followsYou && !partnerTyping ? ' · Follows you' : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              title="Clear chat"
              aria-label="Clear chat"
              data-testid="clear-chat"
              className="ml-auto p-2 rounded-xl text-gray-500 hover:text-red-400 hover:bg-surface-elevated transition-colors"
            >
              <Trash2 size={17} />
            </button>
          </>
        )}
      </div>

      {otherUser?.followState === 'requested' && (
        <div className="px-4 py-2 text-xs text-gray-400 bg-surface-elevated border-b border-surface-border">
          Waiting for {otherUser.username} to accept your follow request.
        </div>
      )}

      {/* Messages */}
      <div
        ref={listRef}
        data-testid="thread-list"
        className="flex-1 overflow-y-auto overflow-x-hidden px-4 py-4 space-y-3"
      >
        {canLoadOlder && (
          <div className="flex justify-center">
            <button
              type="button"
              onClick={() => loadOlderMessages(userId)}
              disabled={loadingMore}
              className="flex items-center gap-1.5 text-xs text-gray-400 hover:text-white px-3 py-1.5 rounded-lg hover:bg-surface-elevated transition-colors"
            >
              {loadingMore ? <Loader2 size={13} className="animate-spin" /> : <ChevronUp size={13} />}
              Load earlier messages
            </button>
          </div>
        )}

        {loadingThread && !threadMessages.length && (
          <div className="flex justify-center py-6">
            <Loader2 size={20} className="animate-spin text-brand-500" />
          </div>
        )}

        {!loadingThread && !threadMessages.length && (
          <div className="flex flex-col items-center justify-center h-full gap-2 text-center">
            <p className="text-sm font-medium text-gray-300">
              {otherUser ? `No messages with ${otherUser.username} yet` : 'No messages yet'}
            </p>
            <p className="text-xs text-gray-500">Say hi to start the conversation.</p>
          </div>
        )}

        {threadMessages.map((msg) => {
          const isMe = msg.sender.id === user?.id
          const isImageOnly = Boolean(msg.imageUrl && !msg.text)
          return (
            <div
              key={msg.id}
              className={`flex flex-col gap-1 min-w-0 ${isMe ? 'items-end' : 'items-start'}`}
            >
              <div className={`flex items-end gap-2 max-w-full min-w-0 ${isMe ? 'flex-row-reverse' : ''}`}>
                {!isMe && (
                  <Avatar src={msg.sender.avatar} username={msg.sender.username} size="xs" />
                )}

                {isImageOnly ? (
                  <div className={`relative msg-media ${msg.pending ? 'opacity-70' : ''}`}>
                    <button
                      type="button"
                      onClick={() => openLightbox(msg)}
                      className="block cursor-zoom-in"
                      aria-label="Open photo"
                      data-testid="message-image"
                    >
                      <img
                        src={mediaUrl(msg.localImageUrl || msg.imageUrl)}
                        alt={msg.text || 'Photo'}
                        onLoad={keepAtBottomAfterLoad}
                        className={`rounded-2xl max-h-72 w-auto max-w-full object-cover border ${
                          msg.failed ? 'border-red-500/70' : 'border-surface-border'
                        }`}
                      />
                    </button>
                    {msg.uploading && (
                      <div className="absolute inset-0 flex items-center justify-center rounded-2xl bg-black/50">
                        <div className="flex items-center gap-2 text-xs text-white">
                          <Loader2 size={14} className="animate-spin" />
                          {msg.progress || 0}%
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div
                    className={`msg-bubble ${
                      isMe
                        ? 'bg-brand-600 text-white rounded-br-sm'
                        : 'bg-surface-elevated border border-surface-border text-gray-200 rounded-bl-sm'
                    } ${msg.pending ? 'opacity-70' : ''} ${
                      msg.failed ? 'ring-1 ring-red-500/70' : ''
                    }`}
                  >
                    {msg.imageUrl && (
                      <div className="relative mb-1">
                        <button
                          type="button"
                          onClick={() => openLightbox(msg)}
                          className="block cursor-zoom-in"
                          aria-label="Open photo"
                          data-testid="message-image"
                        >
                          <img
                            src={mediaUrl(msg.localImageUrl || msg.imageUrl)}
                            alt={msg.text || 'Photo'}
                            onLoad={keepAtBottomAfterLoad}
                            className="rounded-xl max-h-72 w-auto max-w-full object-cover"
                          />
                        </button>
                        {msg.uploading && (
                          <div className="absolute inset-0 flex items-center justify-center rounded-xl bg-black/50">
                            <div className="flex items-center gap-2 text-xs text-white">
                              <Loader2 size={14} className="animate-spin" />
                              {msg.progress || 0}%
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {msg.text && <p className="msg-text leading-relaxed">{msg.text}</p>}

                    <p className={`text-xs mt-1 ${isMe ? 'text-white/60 text-right' : 'text-gray-500'}`}>
                      {formatDistanceToNow(msg.createdAt)}
                    </p>
                  </div>
                )}
              </div>

              {isImageOnly && (
                <p className="text-xs text-gray-500 px-1">
                  {formatDistanceToNow(msg.createdAt)}
                </p>
              )}

              {msg.failed && (
                <div className="flex items-center gap-2 text-xs text-red-400 px-1">
                  <span>{msg.error || 'Not sent'}</span>
                  <button
                    type="button"
                    onClick={() => retryMessage(userId, msg.id)}
                    className="flex items-center gap-1 px-2 py-1 rounded-lg border border-red-400/40 hover:bg-red-400/10 transition-colors"
                  >
                    <RotateCcw size={12} /> Retry
                  </button>
                </div>
              )}
            </div>
          )
        })}

        {lastOwnMessage?.read && (
          <p className="text-right text-xs text-gray-500 pr-1">Seen</p>
        )}

        {lastOwnMessage?.pending && !lastOwnMessage?.failed && (
          <p className="text-right text-xs text-gray-500 pr-1 flex items-center justify-end gap-1">
            <Clock size={11} /> Sending…
          </p>
        )}

        {partnerTyping && <TypingIndicator username={otherUser?.username} />}
        <div ref={bottomRef} />
      </div>

      {/* Input */}
      <form
        onSubmit={handleSend}
        data-testid="composer"
        className="flex items-center gap-2 px-4 py-3 border-t border-surface-border"
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={handleFilePick}
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          title="Send a photo"
          className="p-2.5 rounded-xl text-gray-400 hover:text-white hover:bg-surface-elevated transition-colors"
        >
          <ImagePlus size={19} />
        </button>
        <input
          type="text"
          placeholder="Message…"
          value={text}
          onChange={handleInput}
          onPaste={handlePaste}
          className="input flex-1 min-w-0"
        />
        <button
          type="submit"
          disabled={!text.trim()}
          className="p-2.5 rounded-xl bg-brand-600 text-white hover:opacity-90 active:scale-95 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <Send size={17} />
        </button>
      </form>

      {confirmClear && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Clear chat"
          data-testid="clear-chat-dialog"
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
          onClick={(event) => {
            if (event.target === event.currentTarget && !clearing) setConfirmClear(false)
          }}
        >
          <div className="card w-full max-w-sm p-5 animate-slide-up">
            <h2 className="font-semibold text-white mb-2">Clear this chat?</h2>
            <p className="text-sm text-gray-400 mb-1">
              This deletes the whole conversation with {otherUser?.username || 'this person'} for
              both of you. It cannot be undone.
            </p>
            <p className="text-xs text-gray-500 mb-5">
              Photos sent in this chat are deleted too.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                disabled={clearing}
                className="btn-secondary"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="clear-chat-confirm"
                disabled={clearing}
                onClick={async () => {
                  setClearing(true)
                  try {
                    await clearConversation(userId)
                    setConfirmClear(false)
                    toast.success('Chat cleared for both of you')
                    navigate('/messages')
                  } catch (err) {
                    toast.error(err.response?.data?.message || 'Could not clear the chat')
                  } finally {
                    setClearing(false)
                  }
                }}
                className="px-4 py-2 rounded-xl font-semibold text-sm bg-red-600 text-white hover:bg-red-500 active:scale-95 transition-all disabled:opacity-50 flex items-center gap-1.5"
              >
                {clearing ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                Clear chat
              </button>
            </div>
          </div>
        </div>
      )}

      <ImageLightbox
        src={lightbox?.src}
        alt={lightbox?.alt}
        onClose={() => setLightbox(null)}
      />
    </div>
  )
}

export default ChatWindow
