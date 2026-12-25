import { useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import { disablePush } from '../lib/push'
import { useAuthStore } from '../store/authStore'
import { useCallStore } from '../store/callStore'
import { useChatStore } from '../store/chatStore'
import { useFollowStore } from '../store/followStore'
import { usePostStore } from '../store/postStore'
import { useSocketStore } from '../store/socketStore'

export const clearSession = () => {
  useCallStore.getState().hangUp()
  useSocketStore.getState().disconnect()
  useAuthStore.getState().logout()
  useChatStore.setState(useChatStore.getInitialState())
  useFollowStore.setState(useFollowStore.getInitialState())
  usePostStore.setState(usePostStore.getInitialState())
}

export default function useLogout() {
  const navigate = useNavigate()
  return () => {
    const token = useAuthStore.getState().token
    if (!token) return
    clearSession()
    navigate('/login', { replace: true })
    disablePush(token).catch(() => toast.error('Signed out. This browser could not turn off notifications; check its site settings.'))
  }
}
