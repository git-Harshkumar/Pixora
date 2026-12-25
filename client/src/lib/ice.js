import api from './api'

const FALLBACK = [{ urls: 'stun:stun.cloudflare.com:3478' }]
let cache = null

/**
 * ICE servers come from the server: relay credentials are issued per user and
 * expire, so they are refetched before each call rather than baked into the
 * bundle. A failure here still leaves a usable STUN-only call, flagged so a
 * failed connection can be explained instead of blamed on "the network".
 */
export const loadIceConfig = async () => {
  if (cache && cache.expiresAt > Date.now()) return cache
  try {
    const { data } = await api.get('/calls/ice', { timeout: 6000 })
    const iceServers = Array.isArray(data?.data?.iceServers) && data.data.iceServers.length
      ? data.data.iceServers
      : FALLBACK
    const ttl = Number(data?.data?.ttlSeconds) || 0
    cache = {
      iceServers,
      relay: data?.data?.relay === true,
      relayError: false,
      expiresAt: Date.now() + Math.max(60, ttl - 120) * 1000,
    }
    return cache
  } catch (err) {
    // A relay that failed to mint is not the same as no relay configured, and
    // the difference is what the person on the call gets told.
    const relayError = err.response?.status === 503
    console.warn('Using STUN-only call settings:', err.response?.data?.message || err.message)
    return { iceServers: FALLBACK, relay: false, relayError, expiresAt: 0 }
  }
}

export const clearIceCache = () => { cache = null }

/** What to tell someone when the media path never came up. */
export const describeConnectionFailure = ({ relayAvailable, relayError, localRelay, remoteRelay } = {}) => {
  if (relayError) {
    return 'Could not connect the call. The relay server is not available right now, and this network blocks direct connections.'
  }
  if (!relayAvailable) {
    return 'Could not connect the call. This network blocks direct connections and no relay server is set up yet, so the call cannot get through.'
  }
  if (!localRelay && !remoteRelay) {
    return 'Could not connect the call. This network blocks direct connections and the relay server could not be reached from either side.'
  }
  return 'Could not connect the call through the relay server. This network is blocking it; try mobile data or another Wi-Fi network.'
}
