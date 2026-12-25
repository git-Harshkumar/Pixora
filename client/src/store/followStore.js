import { create } from 'zustand'
import toast from 'react-hot-toast'
import api from '../lib/api'

export const useFollowStore = create((set, get) => ({
  incoming: [],
  acceptedUser: null,
  loaded: false,
  loading: false,
  modalOpen: false,

  openModal: () => {
    set({ modalOpen: true })
    get().fetchIncoming()
  },

  closeModal: () => set({ modalOpen: false }),

  fetchIncoming: async () => {
    set({ loading: true })
    try {
      const { data } = await api.get('/users/me/follow-requests')
      set({ incoming: data.data.requests, loaded: true, loading: false })
    } catch (err) {
      console.error('fetchIncoming error', err)
      set({ loading: false, loaded: true })
    }
  },

  /** A request arrived over the socket. */
  addIncoming: (request) => {
    if (!request?.requester) return
    set((state) => ({
      incoming: state.incoming.some((r) => r.id === request.id)
        ? state.incoming
        : [request, ...state.incoming],
    }))
    toast(`${request.requester.username} sent you a follow request`)
  },

  accept: async (requestId) => {
    try {
      const { data } = await api.post(`/users/follow-requests/${requestId}/accept`)
      set((state) => ({ incoming: state.incoming.filter((r) => r.id !== requestId) }))
      toast.success(`You are now following ${data.data.user?.username || 'them'} back`)
      return true
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not accept request')
      return false
    }
  },

  decline: async (requestId) => {
    try {
      await api.post(`/users/follow-requests/${requestId}/decline`)
      set((state) => ({ incoming: state.incoming.filter((r) => r.id !== requestId) }))
      return true
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not decline request')
      return false
    }
  },

  /** The other side accepted a request we sent. */
  markAccepted: (user) => {
    if (!user?.username) return
    set({ acceptedUser: user })
    toast.success(`${user.username} accepted your follow request`)
  },
}))
