const RING_MS = 30_000
const CONNECT_MS = 25_000
const validId = (id) => typeof id === 'string' && /^[\w-]{1,64}$/.test(id)

// A call belongs to the two authenticated users. Once answered, its signaling
// belongs to the two exact sockets that placed and accepted it, not their rooms.
export const createCallHandler = (io, hasConversation) => {
  const calls = new Map()
  const busy = new Map()
  const socketOf = (id) => io.sockets.sockets.get(id)
  const send = (id, event, payload) => socketOf(id)?.emit(event, payload)

  const end = (call, reason) => {
    clearTimeout(call.timer)
    calls.delete(call.id)
    busy.delete(call.callerId)
    busy.delete(call.calleeId)
    const notice = { id: call.id, reason }
    send(call.callerSocket, 'call:ended', notice)
    if (call.calleeSocket) send(call.calleeSocket, 'call:ended', notice)
    else for (const id of call.ringing) send(id, 'call:ended', notice)
  }

  return (socket) => {
    const { id: userId, username, avatar } = socket.user
    let pending = null
    let recentInvites = []
    const answer = (ack, error) => {
      if (typeof ack === 'function') ack(error ? { ok: false, error } : { ok: true })
    }

    socket.on('call:invite', async (payload, ack) => {
      const { id, receiverId } = payload || {}
      if (!validId(id) || !validId(receiverId) || receiverId === userId) {
        return answer(ack, 'Invalid call.')
      }
      const now = Date.now()
      recentInvites = recentInvites.filter((time) => now - time < 30_000)
      if (pending || calls.has(id) || recentInvites.length >= 8) return answer(ack, 'Try again in a moment.')
      const request = { id }
      pending = request
      recentInvites.push(now)
      try {
        const allowed = await hasConversation(userId, receiverId)
        if (!socket.connected || pending !== request) return answer(ack, 'Call canceled.')
        if (!allowed) return answer(ack, 'They need to message you before you can call them.')
        if (calls.has(id) || busy.has(userId)) return answer(ack, 'You already have a call.')
        if (busy.has(receiverId)) return answer(ack, 'They are on another call.')
        const ringing = new Set(io.sockets.adapter.rooms.get(receiverId) || [])
        if (!ringing.size) return answer(ack, 'They are offline.')
        const call = {
          id, callerId: userId, calleeId: receiverId, callerSocket: socket.id,
          calleeSocket: null, ringing, connected: new Set(), signals: new Map(),
        }
        calls.set(id, call)
        busy.set(userId, call)
        busy.set(receiverId, call)
        call.timer = setTimeout(() => end(call, 'unanswered'), RING_MS)
        for (const target of ringing) {
          send(target, 'call:incoming', { id, peer: { id: userId, username, avatar } })
        }
        answer(ack)
      } catch (err) {
        console.error('[SOCKET call:invite]', err.message)
        answer(ack, 'Could not start the call.')
      } finally {
        if (pending === request) pending = null
      }
    })

    socket.on('call:accept', (payload, ack) => {
      const call = calls.get(payload?.id)
      if (!call || call.calleeId !== userId || call.calleeSocket || !call.ringing.has(socket.id)) {
        return answer(ack, 'This call is no longer ringing.')
      }
      call.calleeSocket = socket.id
      clearTimeout(call.timer)
      call.timer = setTimeout(() => end(call, 'failed'), CONNECT_MS)
      for (const target of call.ringing) {
        if (target !== socket.id) send(target, 'call:ended', { id: call.id, reason: 'answered-elsewhere' })
      }
      call.ringing.clear()
      // Queue the callee ACK before the caller can send its offer.
      answer(ack)
      send(call.callerSocket, 'call:accepted', { id: call.id })
    })

    socket.on('call:decline', (payload) => {
      const call = calls.get(payload?.id)
      if (call?.calleeId === userId && !call.calleeSocket && call.ringing.has(socket.id)) {
        end(call, payload?.reason === 'media-denied' ? 'media-denied' : 'declined')
      }
    })

    socket.on('call:end', (payload) => {
      const id = payload?.id
      if (id && pending?.id === id) pending = null
      const call = calls.get(id)
      if (call && (call.callerSocket === socket.id || call.calleeSocket === socket.id)) {
        end(call, payload?.reason === 'failed' ? 'failed' : 'ended')
      }
    })

    socket.on('call:connected', (payload) => {
      const call = calls.get(payload?.id)
      if (!call?.calleeSocket || (socket.id !== call.callerSocket && socket.id !== call.calleeSocket)) return
      call.connected.add(socket.id)
      if (call.connected.size === 2) clearTimeout(call.timer)
    })

    socket.on('call:signal', (payload) => {
      const call = calls.get(payload?.id)
      if (!call?.calleeSocket) return
      const caller = socket.id === call.callerSocket
      if (!caller && socket.id !== call.calleeSocket) return
      const target = caller ? call.calleeSocket : call.callerSocket
      const { type, sdp, candidate } = payload
      const count = call.signals.get(socket.id) || 0
      if (count >= 128) return
      if (type === 'ice') {
        if (typeof candidate?.candidate !== 'string' || candidate.candidate.length > 2048 ||
          !(candidate.sdpMid == null || (typeof candidate.sdpMid === 'string' && candidate.sdpMid.length < 64)) ||
          !(candidate.sdpMLineIndex == null || (Number.isInteger(candidate.sdpMLineIndex) && candidate.sdpMLineIndex >= 0 && candidate.sdpMLineIndex < 32)) ||
          (candidate.sdpMid == null && candidate.sdpMLineIndex == null)) return
        send(target, 'call:signal', {
          id: call.id, type,
          candidate: { candidate: candidate.candidate, sdpMid: candidate.sdpMid, sdpMLineIndex: candidate.sdpMLineIndex },
        })
      } else if (type === (caller ? 'offer' : 'answer') && typeof sdp === 'string' && sdp.length <= 64_000) {
        const key = caller ? 'offered' : 'answered'
        if (call[key] || (!caller && !call.offered)) return
        call[key] = true
        send(target, 'call:signal', { id: call.id, type, sdp })
      } else return
      call.signals.set(socket.id, count + 1)
    })

    socket.on('disconnect', () => {
      pending = null
      const call = busy.get(userId)
      if (!call) return
      if (call.callerSocket === socket.id || call.calleeSocket === socket.id) end(call, 'disconnected')
      else if (!call.calleeSocket && call.ringing.delete(socket.id) && !call.ringing.size) end(call, 'disconnected')
    })
  }
}
