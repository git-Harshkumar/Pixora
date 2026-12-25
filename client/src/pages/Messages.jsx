import React, { useEffect, useState } from 'react'
import { Bell, BellRing } from 'lucide-react'
import toast from 'react-hot-toast'
import Navbar from '../components/Navbar'
import ChatSidebar from '../components/ChatSidebar'
import { enablePush, pushStatus } from '../lib/push'

const Messages = () => {
  const [notifications, setNotifications] = useState('default')

  useEffect(() => {
    pushStatus().then(setNotifications)
  }, [])

  const handleEnable = async () => {
    try {
      const status = await enablePush()
      setNotifications(status)
      toast.success('Notifications turned on')
    } catch (err) {
      toast.error(err.message || 'Could not turn on notifications')
      pushStatus().then(setNotifications)
    }
  }

  return (
    <>
      <Navbar />
      <div className="min-h-screen bg-surface pt-14">
        <div className="max-w-3xl mx-auto px-4 py-6">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <h1 className="text-xl font-bold text-white shrink-0">Messages</h1>
            {notifications === 'default' && (
              <button
                type="button"
                onClick={handleEnable}
                className="btn-secondary flex items-center gap-1.5 text-xs shrink-0"
              >
                <Bell size={13} /> Enable notifications
              </button>
            )}
            {notifications === 'subscribed' && (
              <span className="flex items-center gap-1.5 text-xs text-gray-400">
                <BellRing size={13} /> Notifications on
              </span>
            )}
            {notifications === 'denied' && (
              <span className="text-xs text-gray-500">Notifications blocked in browser settings</span>
            )}
          </div>
          <div className="card overflow-hidden">
            <ChatSidebar />
          </div>
        </div>
      </div>
    </>
  )
}

export default Messages
