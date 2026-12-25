import { createHmac } from 'node:crypto'

/**
 * ICE servers for a call, built on the server so relay credentials never sit in
 * the browser bundle and always expire.
 *
 * Cloudflare Realtime TURN is the preferred provider: a TURN key stays on the
 * server and mints a short-lived credential per call. The coturn-style
 * TURN_URLS/TURN_SECRET pair (username "<expiry>:<userId>", credential
 * HMAC-SHA1(secret, username)) remains as a fallback for other providers.
 * Without a complete relay setup the call is STUN-only, and the client is told
 * which case it is so it can explain a failure honestly.
 */
const DEFAULT_STUN = ['stun:stun.cloudflare.com:3478']
const DEFAULT_TTL = 3600
const CLOUDFLARE_MIN_TTL = 60
const CLOUDFLARE_MAX_TTL = 172_800
const MINT_TIMEOUT_MS = 8000
const warned = new Set()

const list = (value, pattern) =>
  (value || '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item && (!pattern || pattern.test(item)))

const warnOnce = (key, message) => {
  if (warned.has(key)) return
  warned.add(key)
  console.warn('[ICE]', message)
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value))

const ttlSeconds = (value, fallback = DEFAULT_TTL) => {
  const parsed = Number.parseInt(value || '', 10)
  if (!Number.isFinite(parsed)) return fallback
  return clamp(parsed, 300, 86_400)
}

const cloudflareTtl = () => {
  const parsed = Number.parseInt(process.env.CLOUDFLARE_TURN_TTL_SECONDS || '', 10)
  if (!Number.isFinite(parsed)) return DEFAULT_TTL
  return clamp(parsed, CLOUDFLARE_MIN_TTL, CLOUDFLARE_MAX_TTL)
}

/** A mint that failed is not the same as no relay being configured. */
export class RelayUnavailableError extends Error {}

const cloudflareServers = async (keyId, secret) => {
  const ttl = cloudflareTtl()
  const url = `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`
  let response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl }),
      signal: AbortSignal.timeout(MINT_TIMEOUT_MS),
    })
  } catch (err) {
    // Never include the key or the request headers in this message.
    throw new RelayUnavailableError(`Cloudflare TURN could not be reached (${err.name}).`)
  }
  if (!response.ok) {
    throw new RelayUnavailableError(`Cloudflare TURN rejected the request with ${response.status}.`)
  }
  const body = await response.json().catch(() => null)
  const iceServers = Array.isArray(body?.iceServers) ? body.iceServers : null
  if (!iceServers?.length) {
    throw new RelayUnavailableError('Cloudflare TURN returned no ICE servers.')
  }
  return { iceServers, relay: true, ttlSeconds: ttl, provider: 'cloudflare' }
}

const coturnServers = (userId, now) => {
  const stun = list(process.env.STUN_URLS)
  const turnUrls = list(process.env.TURN_URLS, /^turns?:[^\s]+$/i)
  const secret = process.env.TURN_SECRET?.trim()
  const staticUser = process.env.TURN_USERNAME?.trim()
  const staticCredential = process.env.TURN_CREDENTIAL?.trim()

  const iceServers = [{ urls: stun.length ? stun : DEFAULT_STUN }]
  const ttl = ttlSeconds(process.env.TURN_TTL_SECONDS)

  if (!turnUrls.length) {
    if (secret || staticUser || staticCredential) {
      warnOnce('urls', 'TURN credentials are set but TURN_URLS is empty, so calls are STUN-only.')
    }
    return { iceServers, relay: false, ttlSeconds: 0, provider: null }
  }

  if (secret) {
    const expiresAt = Math.floor(now / 1000) + ttl
    const username = `${expiresAt}:${userId}`
    const credential = createHmac('sha1', secret).update(username).digest('base64')
    iceServers.push({ urls: turnUrls, username, credential })
    return { iceServers, relay: true, ttlSeconds: ttl, provider: 'coturn' }
  }

  if (staticUser && staticCredential) {
    warnOnce('static', 'TURN uses a static credential; time-limited credentials are preferable.')
    iceServers.push({ urls: turnUrls, username: staticUser, credential: staticCredential })
    return { iceServers, relay: true, ttlSeconds: ttl, provider: 'static' }
  }

  warnOnce('credentials', 'TURN_URLS is set without TURN_SECRET or TURN_USERNAME/TURN_CREDENTIAL, so relay is disabled.')
  return { iceServers, relay: false, ttlSeconds: 0, provider: null }
}

/**
 * Resolves to the ICE servers for one call. Throws RelayUnavailableError when a
 * configured relay could not issue credentials: that must surface as a clear
 * error, not as a silent drop to STUN-only.
 */
export const iceConfigFor = async (userId, now = Date.now()) => {
  const keyId = process.env.CLOUDFLARE_TURN_KEY_ID?.trim()
  const secret = process.env.CLOUDFLARE_TURN_SECRET?.trim()

  if (keyId && secret) return cloudflareServers(keyId, secret)
  if (keyId || secret) {
    warnOnce('cloudflare-pair', 'Set both CLOUDFLARE_TURN_KEY_ID and CLOUDFLARE_TURN_SECRET, or neither; relay is disabled.')
  }
  return coturnServers(userId, now)
}
