import React, { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import Navbar from '../components/Navbar'
import ChatSidebar from '../components/ChatSidebar'
import ChatWindow from '../components/ChatWindow'
import api from '../lib/api'

const ChatThread = () => {
  const { userId } = useParams()
  const [otherUser, setOtherUser] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    const fetchOtherUser = async () => {
      setLoading(true)
      try {
        const { data } = await api.get(`/messages/${userId}`, { params: { limit: 1 } })
        if (!cancelled) setOtherUser(data.data.otherUser)
      } catch {
        if (!cancelled) setOtherUser(null)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    fetchOtherUser()
    return () => {
      cancelled = true
    }
  }, [userId])

  return (
    <>
      <Navbar />
      {/* app-screen follows the live visual viewport, so the composer stays on
          screen while a keyboard is open and returns to the bottom when it
          closes. The negative bottom margin cancels the page padding that the
          tab bar needs on scrolling pages. */}
      <div className="app-screen overflow-hidden bg-surface pt-14 pb-[calc(3.75rem+env(safe-area-inset-bottom))] md:pb-0 -mb-[calc(3.75rem+env(safe-area-inset-bottom))] md:mb-0">
        <div className="h-full max-w-5xl mx-auto px-2 sm:px-4 py-2 sm:py-6 flex">
          <div className="card overflow-hidden flex-1 min-h-0">
            <div className="flex h-full">
              {/* Sidebar */}
              <div className="hidden md:flex md:w-72 flex-col border-r border-surface-border overflow-y-auto">
                <div className="px-4 py-3 border-b border-surface-border">
                  <h2 className="font-semibold text-white text-sm">Messages</h2>
                </div>
                <ChatSidebar />
              </div>

              {/* Chat Window */}
              <div className="flex-1 flex flex-col min-w-0">
                {loading ? (
                  <div className="flex flex-1 items-center justify-center">
                    <Loader2 size={22} className="animate-spin text-brand-500" />
                  </div>
                ) : (
                  <ChatWindow userId={userId} otherUser={otherUser} />
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  )
}

export default ChatThread
