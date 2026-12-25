import React, { useEffect } from 'react'
import { Link, useParams } from 'react-router-dom'
import { MessageCircle, Loader2 } from 'lucide-react'
import { useChatStore } from '../store/chatStore'
import { useSocketStore } from '../store/socketStore'
import { useAuthStore } from '../store/authStore'
import Avatar from './Avatar'
import PresenceDot from './PresenceDot'
import { formatDistanceToNow } from '../utils/time'

const previewFor = (message, isMine) => {
  const prefix = isMine ? 'You: ' : ''
  if (!message) return ''
  if (message.imageUrl) return `${prefix}${message.text ? message.text : 'Photo'}`
  return `${prefix}${message.text || ''}`
}

const ChatSidebar = () => {
  const { conversations, conversationsLoaded, fetchConversations } = useChatStore()
  const presence = useSocketStore((state) => state.presence)
  const { user } = useAuthStore()
  const { userId } = useParams()

  useEffect(() => {
    fetchConversations()
  }, [])

  if (!conversationsLoaded && !conversations.length) {
    return (
      <div className="flex justify-center py-8">
        <Loader2 size={20} className="animate-spin text-brand-500" />
      </div>
    )
  }

  if (!conversations.length) {
    return (
      <div className="flex flex-col items-center justify-center h-64 gap-3 text-gray-500 px-6 text-center">
        <MessageCircle size={40} strokeWidth={1.5} />
        <p className="text-sm font-medium">No conversations yet</p>
        <p className="text-xs">Open someone's profile and tap Message to start one.</p>
      </div>
    )
  }

  return (
    <div className="divide-y divide-surface-border">
      {conversations.map(({ user: partner, lastMessage, unreadCount, requestState }) => (
        <Link
          key={partner.id}
          to={`/messages/${partner.id}`}
          className={`flex items-center gap-3 px-4 py-3 hover:bg-surface-elevated transition-colors
            ${userId === partner.id ? 'bg-surface-elevated' : ''}`}
        >
          <div className="relative shrink-0">
            <Avatar src={partner.avatar} username={partner.username} size="md" />
            <PresenceDot
              online={presence[partner.id]?.online ?? Boolean(partner.online)}
              className="absolute -bottom-0.5 -right-0.5"
            />
            {unreadCount > 0 && (
              <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 bg-brand-500 text-white text-xs font-bold rounded-full flex items-center justify-center">
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between mb-0.5 gap-2">
              <p className="font-semibold text-sm text-white truncate">{partner.username}</p>
              {lastMessage && (
                <span className="text-xs text-gray-500 shrink-0">
                  {formatDistanceToNow(lastMessage.createdAt)}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <p
                className={`text-xs truncate ${
                  unreadCount > 0 ? 'text-white font-medium' : 'text-gray-500'
                }`}
              >
                {previewFor(lastMessage, lastMessage?.senderId === user?.id)}
              </p>
              {requestState === 'outgoing' && (
                <span className="text-[10px] uppercase tracking-wide text-gray-500 shrink-0">
                  Requested
                </span>
              )}
            </div>
          </div>
        </Link>
      ))}
    </div>
  )
}

export default ChatSidebar
