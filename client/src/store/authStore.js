import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import api from '../lib/api'

export const useAuthStore = create(
  persist(
    (set, get) => ({
      user: null,
      token: null,
      isLoading: false,
      error: null,

      login: async (email, password) => {
        set({ isLoading: true, error: null })
        try {
          const { data } = await api.post('/auth/login', { email, password })
          set({ user: data.data.user, token: data.data.token, isLoading: false })
          return { success: true }
        } catch (err) {
          const msg = err.response?.data?.message || 'Login failed'
          set({ isLoading: false, error: msg })
          return { success: false, message: msg }
        }
      },

      register: async (username, email, password) => {
        set({ isLoading: true, error: null })
        try {
          const { data } = await api.post('/auth/register', { username, email, password })
          set({ user: data.data.user, token: data.data.token, isLoading: false })
          return { success: true }
        } catch (err) {
          const msg = err.response?.data?.message || 'Registration failed'
          set({ isLoading: false, error: msg })
          return { success: false, message: msg }
        }
      },

      logout: () => {
        set({ user: null, token: null, error: null, isLoading: false })
        localStorage.removeItem('pixora-auth')
      },

      updateProfile: (updatedUser) => {
        set({ user: { ...get().user, ...updatedUser } })
      },

      setToken: (token) => {
        set({ token })
      },
    }),
    {
      name: 'pixora-auth',
      partialize: (state) => ({ user: state.user, token: state.token }),
    }
  )
)
