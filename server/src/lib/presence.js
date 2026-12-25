/**
 * Who is online right now.
 *
 * Presence follows the socket connection, not a poll: a user is online while
 * they have at least one live Socket.IO connection (several tabs count as one
 * person), and offline the moment the last one drops. The map lives in this
 * process, which is enough for a single Node server: after a restart every
 * client reconnects and rebuilds it.
 */

/** userId -> Set<socketId> */
const socketsByUser = new Map()
/** userId -> Date of the last disconnect */
const lastSeenByUser = new Map()

/** Register a connection. Returns how many live sockets the user now has. */
export const addSocket = (userId, socketId) => {
  const set = socketsByUser.get(userId) || new Set()
  set.add(socketId)
  socketsByUser.set(userId, set)
  lastSeenByUser.delete(userId)
  return set.size
}

/**
 * Drop a connection. Returns how many are left; 0 means the user just went
 * offline, and the time is remembered so the other side can show "last seen".
 */
export const removeSocket = (userId, socketId) => {
  const set = socketsByUser.get(userId)
  if (!set) return 0

  set.delete(socketId)
  if (set.size === 0) {
    socketsByUser.delete(userId)
    lastSeenByUser.set(userId, new Date())
    return 0
  }
  return set.size
}

export const isOnline = (userId) => (socketsByUser.get(userId)?.size || 0) > 0

export const lastSeenAt = (userId) => lastSeenByUser.get(userId) || null

/** `{ online, lastSeen }` for one user; lastSeen is null while they are online. */
export const presenceOf = (userId) => {
  const online = isOnline(userId)
  return { online, lastSeen: online ? null : lastSeenAt(userId) }
}

export const presenceOfMany = (ids = []) =>
  Object.fromEntries(ids.map((id) => [id, presenceOf(id)]))

export const onlineUserCount = () => socketsByUser.size
