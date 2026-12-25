import axios from 'axios'

const API_ORIGIN = import.meta.env.VITE_API_URL || ''

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL ? `${import.meta.env.VITE_API_URL}/api` : '/api',
  withCredentials: true,
})

// Inject token from localStorage on every request
api.interceptors.request.use((config) => {
  try {
    const stored = JSON.parse(localStorage.getItem('pixora-auth') || '{}')
    const token = stored?.state?.token
    if (token) config.headers.Authorization = `Bearer ${token}`
  } catch {}
  return config
})

// Global error handling
api.interceptors.response.use(
  (res) => res,
  (err) => {
    if (err.response?.status === 401) {
      // Clear stale auth and redirect to login
      localStorage.removeItem('pixora-auth')
      if (window.location.pathname !== '/login') {
        window.location.href = '/login'
      }
    }
    return Promise.reject(err)
  }
)

/**
 * Turn a path the API handed back (such as a photo stored in the database at
 * /api/messages/images/<id>) into something an <img> can load. The API can be
 * on another host than the page, so a bare path is not enough on its own.
 */
export const mediaUrl = (url) => {
  if (!url) return url
  if (/^(blob:|data:|https?:)/i.test(url)) return url
  return `${API_ORIGIN}${url}`
}

export default api
