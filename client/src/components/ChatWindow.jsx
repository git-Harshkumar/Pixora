import React, { useEffect, useRef, useState, useCallback } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  Send, ArrowLeft, Camera, ImagePlus, Loader2, Smile, RotateCcw, ChevronUp, Clock, Trash2, Video, Reply, X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useChatStore } from '../store/chatStore'
import { useSocketStore } from '../store/socketStore'
import { useAuthStore } from '../store/authStore'
import { useCallStore } from '../store/callStore'
import { emojiOnlyCount } from '../utils/emoji'
import Avatar from './Avatar'
import PresenceDot from './PresenceDot'
import TypingIndicator from './TypingIndicator'
import ImageLightbox from './ImageLightbox'
import CameraCapture from './CameraCapture'
import { formatDistanceToNow } from '../utils/time'
import { prepareImage } from '../lib/image'
import { mediaUrl } from '../lib/api'

const quoteText = (parent) => parent.text || (parent.hasImage ? 'Photo' : 'Message')
const makeQuote = (message) => {
  const chars = [...(message.text || '').trim().replace(/\s+/gu, ' ')]
  return {
    id: message.id, sender: message.sender, hasImage: Boolean(message.imageUrl),
    text: chars.length ? `${chars.slice(0, 96).join('')}${chars.length > 96 ? '…' : ''}` : null,
  }
}

const MAX_IMAGE_BYTES = 10 * 1024 * 1024
const EMOJI = [
  '😀', '😂', '😅', '😊', '😍', '😘', '😎', '🤔',
  '😢', '😭', '😡', '🙃', '😴', '🤗', '🥳', '😇',
  '👍', '👎', '👏', '🙏', '🤝', '💪', '✌️', '👌',
  '❤️', '🔥', '✨', '🎉', '💯', '👀', '🥲', '🤯',
]

const ChatWindow = ({ userId, otherUser }) => {
  const { user } = useAuthStore()
  const {
    messages, hasMore, typing, loadingThread, loadingMore,
    fetchMessages, loadOlderMessages, markThreadRead, setActiveThread,
    sendMessage, sendImage, retryMessage,
  } = useChatStore()
  const { startTyping, stopTyping, presence, queryPresence, mergePresence } = useSocketStore()
  const { clearConversation } = useChatStore()
  const startCall = useCallStore((state) => state.start)
  const inCall = useCallStore((state) => Boolean(state.call))
  const navigate = useNavigate()

  const [text, setText] = useState('')
  const [replyTo, setReplyTo] = useState(null)
  const [jumping, setJumping] = useState(false)
  const [jumpTarget, setJumpTarget] = useState(null)
  const [highlight, setHighlight] = useState(null)
  const inputRef = useRef(null)
  const tapRef = useRef(null)
  const jumpRef = useRef(null)
  const highlightTimer = useRef(null)
  const [isTyping, setIsTyping] = useState(false)
  const [lightbox, setLightbox] = useState(null)
  const [confirmClear, setConfirmClear] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [cameraOpen, setCameraOpen] = useState(false)
  const [emojiOpen, setEmojiOpen] = useState(false)
  const caretRef = useRef(null)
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
    setReplyTo(null)
    setJumping(false)
    setJumpTarget(null)
    setHighlight(null)
    fetchMessages(userId)
    return () => {
      jumpRef.current = null
      clearTimeout(highlightTimer.current)
      clearTimeout(typingTimeoutRef.current)
      setActiveThread(null)
    }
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
    if (!list || jumpRef.current || jumpTarget) return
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
          if (node && atBottomRef.current && !jumpRef.current) node.scrollTop = node.scrollHeight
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
    if (!atBottomRef.current || jumpRef.current) return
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

  // If either participant clears the chat, discard a draft pointing into it.
  useEffect(() => {
    if (!threadMessages.length && !loadingThread) setReplyTo(null)
  }, [threadMessages.length, loadingThread])

  const replyToMessage = (message) => {
    if (message.pending || message.failed) return
    setReplyTo(makeQuote(message))
    inputRef.current?.focus()
  }

  const onMessageTap = (event, message) => {
    if (event.pointerType !== 'touch' || event.target.closest('button, a')) return
    const last = tapRef.current
    const now = Date.now()
    if (last?.id === message.id && now - last.time < 330 &&
        Math.hypot(last.x - event.clientX, last.y - event.clientY) < 30) {
      tapRef.current = null
      replyToMessage(message)
    } else tapRef.current = { id: message.id, time: now, x: event.clientX, y: event.clientY }
  }

  const jumpTo = async (id) => {
    if (jumpRef.current) return
    const request = { id }
    jumpRef.current = request
    atBottomRef.current = false
    setJumping(true)
    try {
      while (jumpRef.current === request) {
        const state = useChatStore.getState()
        if (state.activeUserId !== userId) break
        const list = state.messages[userId] || []
        if (list.some((msg) => msg.id === id)) {
          setJumpTarget(id)
          return
        }
        if (!state.hasMore[userId] || !(await loadOlderMessages(userId, 100))) break
        if (useChatStore.getState().messages[userId]?.[0]?.id === list[0]?.id) break
      }
      if (jumpRef.current === request) toast.error('Could not find the original message.')
    } finally {
      if (jumpRef.current === request) {
        jumpRef.current = null
        setJumping(false)
      }
    }
  }

  useEffect(() => {
    if (!jumpTarget) return
    const node = listRef.current?.querySelector(`[data-message-id="${CSS.escape(jumpTarget)}"]`)
    if (node) {
      atBottomRef.current = false
      node.scrollIntoView({ block: 'center', behavior: 'instant' })
      node.focus({ preventScroll: true })
      clearTimeout(highlightTimer.current)
      setHighlight(jumpTarget)
      highlightTimer.current = setTimeout(() => setHighlight(null), 1800)
    }
    setJumpTarget(null)
  }, [jumpTarget])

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
    sendMessage(userId, { text: trimmed, replyTo })
    setReplyTo(null)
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
      if (useChatStore.getState().activeUserId !== userId) return
      sendImage(userId, prepared, replyTo)
      setReplyTo((current) => current?.id === replyTo?.id ? null : current)
    },
    [userId, sendImage, replyTo]
  )

  const pickFromGallery = () => {
    setEmojiOpen(false)
    fileInputRef.current?.click()
  }

  // Insert at the caret so an emoji lands where the person is typing.
  const insertEmoji = (emoji) => {
    const field = inputRef.current
    const start = field?.selectionStart ?? text.length
    const end = field?.selectionEnd ?? text.length
    setText(`${text.slice(0, start)}${emoji}${text.slice(end)}`)
    setEmojiOpen(false)
    caretRef.current = start + emoji.length
    field?.focus()
  }

  // Put the caret back after the emoji once React has written the new value.
  useEffect(() => {
    const caret = caretRef.current
    if (caret == null || !inputRef.current) return
    caretRef.current = null
    inputRef.current.setSelectionRange(caret, caret)
  }, [text])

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
              onClick={() => startCall({ ...otherUser, id: userId })}
              disabled={inCall}
              aria-label="Start video call"
              title="Start video call"
              className="ml-auto shrink-0 p-2 rounded-xl text-gray-300 hover:text-white hover:bg-surface-elevated disabled:opacity-40"
            >
              <Video size={19} />
            </button>
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              title="Clear chat"
              aria-label="Clear chat"
              data-testid="clear-chat"
              className="shrink-0 p-2 rounded-xl text-gray-500 hover:text-red-400 hover:bg-surface-elevated transition-colors"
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
              disabled={loadingMore || jumping}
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
          const emojiCount = !msg.imageUrl && msg.text ? emojiOnlyCount(msg.text) : 0
          return (
            <div
              key={msg.id}
              data-message-id={msg.id}
              data-highlighted={highlight === msg.id || undefined}
              tabIndex={-1}
              onDoubleClick={(event) => { if (!event.target.closest('button, a')) replyToMessage(msg) }}
              onPointerUp={(event) => onMessageTap(event, msg)}
              className={`flex flex-col gap-1 min-w-0 touch-manipulation rounded-xl ${highlight === msg.id ? 'bg-brand-500/20 ring-1 ring-brand-500' : ''} ${isMe ? 'items-end' : 'items-start'}`}
            >
              {msg.isReply && (msg.replyTo ? (
                <button
                  type="button" onClick={() => jumpTo(msg.replyTo.id)} disabled={jumping || loadingMore}
                  className="max-w-[75%] min-w-0 text-left rounded-lg border-l-2 border-brand-500 bg-surface-elevated px-2 py-1 text-xs text-gray-300 hover:text-white"
                  title="Jump to original message"
                >
                  <span className="block truncate font-semibold">{msg.replyTo.sender.username}</span>
                  <span className="block truncate">{quoteText(msg.replyTo)}</span>
                </button>
              ) : <p className="rounded-lg bg-surface-elevated px-2 py-1 text-xs text-gray-400">Original message unavailable</p>)}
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
                ) : emojiCount ? (
                  <p
                    data-testid="emoji-message"
                    className={`emoji-message min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere] leading-tight ${
                      emojiCount === 1 ? 'text-5xl' : emojiCount <= 3 ? 'text-4xl' : 'text-2xl'
                    } ${msg.pending ? 'opacity-70' : ''}`}
                  >{msg.text}</p>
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
                {!msg.pending && !msg.failed && (
                  <button type="button" aria-label="Reply to message" title="Reply to message"
                    onClick={() => replyToMessage(msg)}
                    className="shrink-0 p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-surface-elevated">
                    <Reply size={16} />
                  </button>
                )}
              </div>

              {(isImageOnly || emojiCount > 0) && (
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
      {replyTo && (
        <div data-testid="reply-draft" className="shrink-0 min-w-0 flex items-center justify-between gap-2 px-4 py-2 bg-surface-elevated border-t border-surface-border">
          <div className="min-w-0 text-xs text-gray-300 border-l-2 border-brand-500 pl-2">
            <p className="font-semibold truncate">Replying to {replyTo.sender.username}</p>
            <p className="truncate">{quoteText(replyTo)}</p>
          </div>
          <button type="button" aria-label="Cancel reply" onClick={() => setReplyTo(null)} className="p-2 shrink-0 text-gray-400 hover:text-white">
            <X size={16} />
          </button>
        </div>
      )}
      <form
        onSubmit={handleSend}
        data-testid="composer"
        className="shrink-0 flex items-center gap-2 px-3 py-2.5 border-t border-surface-border"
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
          onClick={() => setCameraOpen(true)}
          aria-label="Take a photo"
          title="Take a photo"
          className="h-10 w-10 shrink-0 rounded-full bg-brand-600 text-white flex items-center justify-center hover:opacity-90 active:scale-95 transition"
        >
          <Camera size={19} />
        </button>
        <div className="relative flex flex-1 min-w-0 items-center gap-1 rounded-full border border-surface-border bg-surface-elevated pl-3.5 pr-1.5 py-1.5">
          <input
            ref={inputRef}
            type="text"
            data-testid="composer-input"
            placeholder="Message..."
            value={text}
            onChange={handleInput}
            onPaste={handlePaste}
            className="flex-1 min-w-0 bg-transparent text-sm text-white placeholder-gray-500 outline-none"
          />
          <button
            type="button"
            onClick={() => setEmojiOpen((open) => !open)}
            aria-label="Add emoji"
            aria-expanded={emojiOpen}
            title="Emoji"
            className="p-1.5 rounded-full text-gray-400 hover:text-white"
          >
            <Smile size={18} />
          </button>
          <button
            type="button"
            onClick={pickFromGallery}
            aria-label="Choose from gallery"
            title="Gallery"
            className="p-1.5 rounded-full text-gray-400 hover:text-white"
          >
            <ImagePlus size={18} />
          </button>
          {emojiOpen && (
            <>
              <button
                type="button"
                aria-label="Close emoji picker"
                tabIndex={-1}
                onClick={() => setEmojiOpen(false)}
                className="fixed inset-0 z-10 cursor-default"
              />
              <div
                data-testid="emoji-picker"
                role="dialog"
                aria-label="Choose an emoji"
                className="absolute bottom-full right-0 z-20 mb-2 w-64 rounded-2xl border border-surface-border bg-surface-elevated p-2 shadow-xl"
              >
                <div className="grid grid-cols-8 gap-1">
                  {EMOJI.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      aria-label={`Insert ${emoji}`}
                      onClick={() => insertEmoji(emoji)}
                      className="rounded-lg py-1 text-xl leading-none hover:bg-white/10"
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
        <button
          type="submit"
          aria-label="Send message"
          disabled={!text.trim()}
          className="h-10 w-10 shrink-0 rounded-full bg-brand-600 text-white flex items-center justify-center hover:opacity-90 active:scale-95 transition disabled:opacity-40 disabled:cursor-not-allowed"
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

      {cameraOpen && (
        <CameraCapture
          onClose={() => setCameraOpen(false)}
          onCapture={(file) => {
            setCameraOpen(false)
            sendFile(file)
          }}
          onPickGallery={() => {
            setCameraOpen(false)
            fileInputRef.current?.click()
          }}
        />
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
