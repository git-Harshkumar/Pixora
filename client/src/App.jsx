import React, { useEffect } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { Toaster } from 'react-hot-toast'
import { useAuthStore } from './store/authStore'
import { useSocketStore } from './store/socketStore'
import { useChatStore } from './store/chatStore'
import { useFollowStore } from './store/followStore'
import { bindCallSocket } from './store/callStore'
import CallPanel from './components/CallPanel'
import BottomNav from './components/BottomNav'
import { useAppViewport } from './hooks/useAppViewport'
import { clearSession } from './hooks/useLogout'
import { savedToken } from './lib/api'
import { bindPushRefresh } from './lib/push'

import Login from './pages/Login'
import Register from './pages/Register'
import Feed from './pages/Feed'
import Explore from './pages/Explore'
import Profile from './pages/Profile'
import NewPost from './pages/NewPost'
import Messages from './pages/Messages'
import ChatThread from './pages/ChatThread'

// Protected route wrapper
const Protected = ({ children }) => {
  const { user, token } = useAuthStore()
  if (!user || !token) return <Navigate to="/login" replace />
  return children
}

// Public-only route (redirect if already logged in)
const PublicOnly = ({ children }) => {
  const { user, token } = useAuthStore()
  if (user && token) return <Navigate to="/" replace />
  return children
}

const App = () => {
  const { user, token } = useAuthStore()
  const connect = useSocketStore((state) => state.connect)
  useAppViewport()

  useEffect(() => {
    const check = (event) => {
      if (event.type === 'storage' && event.key !== 'pixora-auth' && event.key !== null) return
      if (!savedToken() && useAuthStore.getState().token) clearSession()
    }
    window.addEventListener('storage', check)
    window.addEventListener('pageshow', check)
    return () => {
      window.removeEventListener('storage', check)
      window.removeEventListener('pageshow', check)
    }
  }, [])

  useEffect(() => user?.id && token ? bindPushRefresh(user.id) : undefined, [user?.id, token])

  // Keep the socket connected for the whole app session (not only ChatThread),
  // so messages and follow requests arrive on every page.
  useEffect(() => {
    if (!token || !user?.id) return

    const socket = connect(token)
    const unbindCalls = bindCallSocket(socket)

    const onReceive = ({ message }) => useChatStore.getState().receiveMessage(message)
    const onSent = ({ message }) => useChatStore.getState().confirmSent(message)
    const onRead = (payload) => useChatStore.getState().markReadByPartner(payload)
    const onTyping = (payload) => useChatStore.getState().setTyping(payload)
    const onCleared = (payload) => useChatStore.getState().handleCleared(payload)
    const onPresence = (payload) => useSocketStore.getState().setPresence(payload)
    const onPresenceState = (state) => useSocketStore.getState().mergePresence(state)
    const onNewRequest = ({ request }) => useFollowStore.getState().addIncoming(request)
    const onAccepted = ({ user: accepted }) => useFollowStore.getState().markAccepted(accepted)
    const reportView = () => {
      if (socket.connected) {
        const partnerId = document.visibilityState === 'visible' && document.hasFocus()
          ? useChatStore.getState().activeUserId : null
        socket.emit('chat:view', { partnerId })
      }
    }
    const onBlur = () => { if (socket.connected) socket.emit('chat:view', { partnerId: null }) }
    const unwatchThread = useChatStore.subscribe((state, previous) => {
      if (state.activeUserId !== previous.activeUserId) reportView()
    })
    document.addEventListener('visibilitychange', reportView)
    window.addEventListener('focus', reportView)
    window.addEventListener('blur', onBlur)
    reportView()

    const onConnect = () => {
      reportView()
      const chat = useChatStore.getState()
      chat.fetchConversations()
      if (chat.activeUserId) chat.fetchMessages(chat.activeUserId)
      useFollowStore.getState().fetchIncoming()
    }

    socket.on('message:receive', onReceive)
    socket.on('message:sent', onSent)
    socket.on('messages:read', onRead)
    socket.on('typing:indicator', onTyping)
    socket.on('messages:cleared', onCleared)
    socket.on('presence:update', onPresence)
    socket.on('presence:state', onPresenceState)
    socket.on('follow:request:new', onNewRequest)
    socket.on('follow:request:accepted', onAccepted)
    socket.on('connect', onConnect)

    useChatStore.getState().fetchConversations()
    useFollowStore.getState().fetchIncoming()

    return () => {
      unbindCalls()
      unwatchThread()
      document.removeEventListener('visibilitychange', reportView)
      window.removeEventListener('focus', reportView)
      window.removeEventListener('blur', onBlur)
      socket.off('message:receive', onReceive)
      socket.off('message:sent', onSent)
      socket.off('messages:read', onRead)
      socket.off('typing:indicator', onTyping)
      socket.off('messages:cleared', onCleared)
      socket.off('presence:update', onPresence)
      socket.off('presence:state', onPresenceState)
      socket.off('follow:request:new', onNewRequest)
      socket.off('follow:request:accepted', onAccepted)
      socket.off('connect', onConnect)
    }
  }, [token, user?.id, connect])

  return (
    <BrowserRouter>
      <Toaster
        position="top-center"
        toastOptions={{
          style: {
            background: '#111118',
            color: '#fff',
            border: '1px solid #2a2a3a',
            borderRadius: '12px',
            fontSize: '14px',
          },
          success: { iconTheme: { primary: '#73e1d0ca', secondary: '#fff' } },
        }}
      />

      {user && token && <CallPanel />}
      <div className="pb-[calc(var(--tabbar-space,3.75rem)+env(safe-area-inset-bottom))] md:pb-0">
      <Routes>
        {/* Auth Routes */}
        <Route path="/login" element={<PublicOnly><Login /></PublicOnly>} />
        <Route path="/register" element={<PublicOnly><Register /></PublicOnly>} />

        {/* Protected Routes */}
        <Route path="/" element={<Protected><Feed /></Protected>} />
        <Route path="/explore" element={<Protected><Explore /></Protected>} />
        <Route path="/profile/:username" element={<Protected><Profile /></Protected>} />
        <Route path="/post/new" element={<Protected><NewPost /></Protected>} />
        <Route path="/messages" element={<Protected><Messages /></Protected>} />
        <Route path="/messages/:userId" element={<Protected><ChatThread /></Protected>} />

        {/* Fallback */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </div>
      <BottomNav />
    </BrowserRouter>
  )
}

export default App
