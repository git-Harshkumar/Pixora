import React from 'react'
import { Link } from 'react-router-dom'
import { X, Check, XCircle, Loader2 } from 'lucide-react'
import { useFollowStore } from '../store/followStore'
import Avatar from './Avatar'
import { formatDistanceToNow } from '../utils/time'

const FollowRequestsModal = () => {
  const { incoming, loading, modalOpen, closeModal, accept, decline } = useFollowStore()

  if (!modalOpen) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm animate-fade-in"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closeModal()
      }}
    >
      <div className="card w-full max-w-sm mx-4 overflow-hidden animate-slide-up">
        <div className="flex items-center justify-between px-5 py-4 border-b border-surface-border">
          <h2 className="font-semibold text-white">Follow requests</h2>
          <button
            onClick={closeModal}
            className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-surface-elevated transition-all"
          >
            <X size={18} />
          </button>
        </div>

        <div className="max-h-[60vh] overflow-y-auto">
          {loading && !incoming.length ? (
            <div className="p-6 flex justify-center">
              <Loader2 size={22} className="animate-spin text-brand-500" />
            </div>
          ) : incoming.length === 0 ? (
            <div className="p-6 text-center text-gray-500 text-sm">
              No pending follow requests.
            </div>
          ) : (
            <div className="p-2">
              {incoming.map((request) => (
                <div
                  key={request.id}
                  className="flex items-center gap-3 p-3 rounded-xl hover:bg-surface-elevated transition-colors"
                >
                  <Avatar
                    src={request.requester.avatar}
                    username={request.requester.username}
                    size="sm"
                  />
                  <div className="min-w-0 flex-1">
                    <Link
                      to={`/profile/${request.requester.username}`}
                      onClick={closeModal}
                      className="text-sm font-semibold text-white truncate hover:underline block"
                    >
                      {request.requester.username}
                    </Link>
                    <p className="text-xs text-gray-500">
                      {formatDistanceToNow(request.createdAt)}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => accept(request.id)}
                      title="Accept"
                      className="p-2 rounded-lg bg-brand-600 text-white hover:opacity-90 transition-all"
                    >
                      <Check size={15} />
                    </button>
                    <button
                      type="button"
                      onClick={() => decline(request.id)}
                      title="Decline"
                      className="p-2 rounded-lg border border-surface-border text-gray-400 hover:text-red-400 hover:border-red-400 transition-all"
                    >
                      <XCircle size={15} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export default FollowRequestsModal
