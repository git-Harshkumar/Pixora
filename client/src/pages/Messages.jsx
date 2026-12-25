import React, { useEffect, useRef, useState } from 'react'
import { Bell, BellOff, BellRing } from 'lucide-react'
import toast from 'react-hot-toast'
import Navbar from '../components/Navbar'
import ChatSidebar from '../components/ChatSidebar'
import { disablePush, enablePush, pushStatus } from '../lib/push'
import { useAuthStore } from '../store/authStore'

const Messages = () => {
  const userId = useAuthStore((state) => state.user?.id)
  const [notifications, setNotifications] = useState('loading')
  const [changing, setChanging] = useState(false)
  const [error, setError] = useState('')
  const changingRef = useRef(false)

  useEffect(() => {
    let active = true
    const read = () => pushStatus(userId).then((state) => {
      if (active && !changingRef.current) { setNotifications(state); setError('') }
    }).catch((err) => {
      if (active && !changingRef.current) {
        setNotifications('unverified')
        setError(err.response?.data?.message || 'Could not check notifications. Try again.')
      }
    })
    read()
    window.addEventListener('focus', read)
    window.addEventListener('pixora:push-status-changed', read)
    return () => {
      active = false
      window.removeEventListener('focus', read)
      window.removeEventListener('pixora:push-status-changed', read)
    }
  }, [userId])

  const changeNotifications = async (wasOn) => {
    if (changingRef.current) return
    changingRef.current = true
    setChanging(true)
    setError('')
    try {
      const status = wasOn ? await disablePush() : await enablePush(userId)
      setNotifications(status)
      toast.success(wasOn ? 'Notifications turned off' : 'Notifications turned on')
    } catch (err) {
      setError(err.response?.data?.message || err.message || 'Could not change notifications.')
      setNotifications(await pushStatus(userId).catch(() => 'unverified'))
    } finally {
      changingRef.current = false
      setChanging(false)
    }
  }

  return (
    <>
      <Navbar />
      <div className="min-h-screen bg-surface pt-14">
        <div className="max-w-3xl mx-auto px-4 py-6">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <h1 className="text-xl font-bold text-white shrink-0">Messages</h1>
            {notifications === 'loading' && <span className="text-xs text-gray-400">Checking notifications…</span>}
            {['default', 'subscribed'].includes(notifications) && (
              <div className="flex items-center gap-2 flex-wrap">
                <span role="status" className="text-xs text-gray-400">
                  {notifications === 'subscribed' ? 'Notifications on' : 'Notifications off'}
                </span>
                <button type="button" onClick={() => changeNotifications(notifications === 'subscribed')} disabled={changing}
                  className="btn-secondary flex items-center gap-1.5 text-xs shrink-0">
                  {notifications === 'subscribed' ? <BellOff size={13} /> : <BellRing size={13} />}
                  {changing ? 'Saving…' : notifications === 'subscribed' ? 'Turn off' : 'Enable notifications'}
                </button>
              </div>
            )}
            {notifications === 'unverified' && (
              <div className="flex flex-wrap items-center gap-2">
                <span role="status" className="text-xs text-gray-300">Could not verify notification status</span>
                <button type="button" onClick={() => changeNotifications(true)} disabled={changing} className="btn-secondary text-xs">
                  Turn off
                </button>
              </div>
            )}
            {notifications === 'denied' && (
              <span role="status" className="flex items-center gap-1.5 text-xs text-gray-300"><BellOff size={13} /> Notifications blocked in browser settings</span>
            )}
            {notifications === 'unsupported' && (
              <span className="flex items-center gap-1.5 text-xs text-gray-400"><Bell size={13} /> Notifications unavailable in this browser</span>
            )}
          </div>
          {error && <p role="alert" className="mb-3 text-sm text-red-300">{error}</p>}
          <div className="card overflow-hidden">
            <ChatSidebar />
          </div>
        </div>
      </div>
    </>
  )
}

export default Messages
