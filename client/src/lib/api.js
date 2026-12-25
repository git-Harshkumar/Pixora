import axios from 'axios'

const API_ORIGIN = import.meta.env.VITE_API_URL || ''

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL ? `${import.meta.env.VITE_API_URL}/api` : '/api',
  withCredentials: true,
})

export const savedToken = () => {
  try { return JSON.parse(localStorage.getItem('pixora-auth') || '{}')?.state?.token || null }
  catch { return null }
}

// Inject the current token and ignore data from a session that has ended.
api.interceptors.request.use((config) => {
  const token = savedToken()
  if (token && !config.headers.has('Authorization')) {
    config.headers.Authorization = `Bearer ${token}`
    config.sessionToken = token
  }
  return config
})

api.interceptors.response.use(
  (response) => {
    if (response.config.sessionToken && response.config.sessionToken !== savedToken()) {
      throw new axios.CanceledError('This session has ended')
    }
    return response
  },
  (err) => {
    const token = savedToken()
    if (err.response?.status === 401 && token && err.config?.sessionToken === token) {
      localStorage.removeItem('pixora-auth')
      if (window.location.pathname !== '/login') window.location.replace('/login')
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
