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
      <div className="min-h-screen bg-surface pt-14">
        <div className="max-w-5xl mx-auto px-4 py-6">
          <div className="card overflow-hidden" style={{ height: 'calc(100vh - 8rem)' }}>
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
