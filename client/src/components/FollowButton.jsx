import React, { useEffect, useState } from 'react'
import { UserPlus, UserMinus, Clock, Loader2 } from 'lucide-react'
import api from '../lib/api'
import toast from 'react-hot-toast'

const FollowButton = ({ userId, followState = 'none', onToggle, size = 'md' }) => {
  const [state, setState] = useState(followState)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    setState(followState)
  }, [followState])

  const handleClick = async (e) => {
    e.stopPropagation()
    setLoading(true)
    try {
      const { data } = await api.post(`/users/${userId}/follow`)
      const next = data.data.following
        ? 'following'
        : data.data.requested
        ? 'requested'
        : 'none'
      setState(next)
      onToggle?.(next)
    } catch (err) {
      toast.error(err.response?.data?.message || 'Action failed')
    } finally {
      setLoading(false)
    }
  }

  const sizeClasses = size === 'sm' ? 'px-3 py-1 text-xs' : 'px-5 py-2 text-sm'

  if (state === 'following') {
    return (
      <button
        onClick={handleClick}
        disabled={loading}
        className={`${sizeClasses} flex items-center gap-1.5 rounded-xl font-semibold
          border border-surface-border text-white hover:border-red-500 hover:text-red-400
          transition-all duration-200 disabled:opacity-50`}
      >
        {loading ? <Loader2 size={14} className="animate-spin" /> : <UserMinus size={14} />}
        Following
      </button>
    )
  }

  if (state === 'requested') {
    return (
      <button
        onClick={handleClick}
        disabled={loading}
        className={`${sizeClasses} flex items-center gap-1.5 rounded-xl font-semibold
          border border-surface-border text-gray-300 hover:border-red-400 hover:text-red-400
          transition-all duration-200 disabled:opacity-50`}
        title="Cancel follow request"
      >
        {loading ? <Loader2 size={14} className="animate-spin" /> : <Clock size={14} />}
        Requested
      </button>
    )
  }

  return (
    <button
      onClick={handleClick}
      disabled={loading}
      className={`${sizeClasses} flex items-center gap-1.5 rounded-xl font-semibold
        bg-brand-600 text-white hover:opacity-90 active:scale-95
        transition-all duration-200 disabled:opacity-50`}
    >
      {loading ? <Loader2 size={14} className="animate-spin" /> : <UserPlus size={14} />}
      Follow
    </button>
  )
}

export default FollowButton
