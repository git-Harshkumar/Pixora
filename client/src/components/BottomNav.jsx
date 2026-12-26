import React, { useEffect, useState } from 'react'
import { NavLink, Link } from 'react-router-dom'
import { Home, Compass, PlusSquare, MessageCircle } from 'lucide-react'
import { useAuthStore } from '../store/authStore'
import { useChatStore } from '../store/chatStore'
import Avatar from './Avatar'

/**
 * Phone-only tab bar. The desktop top bar stays as it is; a bottom bar on a
 * wide screen looks wrong, so this one hides itself at md and up. It also gets
 * out of the way while a keyboard is open, so the composer never sits behind it.
 */
const BottomNav = () => {
  const { user } = useAuthStore()
  const conversations = useChatStore((state) => state.conversations)
  const [keyboardOpen, setKeyboardOpen] = useState(false)

  useEffect(() => {
    const viewport = window.visualViewport
    const check = () => {
      const shrunk = viewport ? window.innerHeight - viewport.height > 120 : false
      const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName || '')
      setKeyboardOpen(shrunk || typing)
    }
    check()
    viewport?.addEventListener('resize', check)
    window.addEventListener('resize', check)
    document.addEventListener('focusin', check)
    document.addEventListener('focusout', check)
    return () => {
      viewport?.removeEventListener('resize', check)
      window.removeEventListener('resize', check)
      document.removeEventListener('focusin', check)
      document.removeEventListener('focusout', check)
    }
  }, [])

  const unread = conversations.reduce((total, c) => total + (c.unreadCount || 0), 0)

  return (
    <nav
      data-testid="bottom-nav"
      aria-label="Main"
      className={`fixed bottom-0 left-0 right-0 z-40 border-t border-surface-border bg-surface/95 backdrop-blur md:hidden transition-transform duration-200 ${
        keyboardOpen ? 'translate-y-full' : 'translate-y-0'
      }`}
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      <div className="flex items-stretch">
        <Tab to="/" label="Home" icon={<Home size={22} />} />
        <Tab to="/explore" label="Explore" icon={<Compass size={22} />} />
        <Tab to="/post/new" label="Post" icon={<PlusSquare size={22} />} />
        <Tab to="/messages" label="Messages" icon={<MessageCircle size={22} />} badge={unread} />
        <NavLink
          to={`/profile/${user?.username || ''}`}
          aria-label="Profile"
          className={({ isActive }) => `flex flex-1 flex-col items-center gap-0.5 py-2 text-[10px] ${
            isActive ? 'text-brand-400 font-semibold' : 'text-gray-400'
          }`}
        >
          {({ isActive }) => (
            <>
              <span className={`rounded-full ${isActive ? 'ring-2 ring-brand-400' : ''}`}>
                <Avatar src={user?.avatar} username={user?.username} size="sm" />
              </span>
              <span>Profile</span>
            </>
          )}
        </NavLink>
      </div>
    </nav>
  )
}

const Tab = ({ to, label, icon, badge = 0 }) => (
  <NavLink
    to={to}
    end={to === '/'}
    aria-label={label}
    className={({ isActive }) => `relative flex flex-1 flex-col items-center gap-0.5 py-2 text-[10px] ${
      isActive ? 'text-brand-400 font-semibold' : 'text-gray-400'
    }`}
  >
    <span className="relative">
      {icon}
      {badge > 0 && (
        <span className="absolute -top-1 -right-2 min-w-4 h-4 px-1 bg-brand-500 text-white text-[9px] font-bold rounded-full flex items-center justify-center">
          {badge > 9 ? '9+' : badge}
        </span>
      )}
    </span>
    <span>{label}</span>
  </NavLink>
)

export default BottomNav
