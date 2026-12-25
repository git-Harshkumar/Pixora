import { create } from 'zustand'
import toast from 'react-hot-toast'
import { useSocketStore } from './socketStore'
import { describeConnectionFailure, loadIceConfig } from '../lib/ice'

const reasons = {
  declined: 'Video call declined.',
  unanswered: 'No answer.',
  disconnected: 'The call ended because the connection dropped.',
  failed: 'Could not connect the video call. A restrictive network can block it.',
  'media-denied': 'The other person could not access their camera or microphone.',
  ended: 'Video call ended.',
}
let session = null

const emit = (socket, name, payload) => {
  if (socket?.connected) socket.emit(name, payload)
}

const ask = async (socket, name, payload) => {
  if (!socket?.connected) throw new Error('You are offline. Reconnect to start a video call.')
  const result = await socket.timeout(5000).emitWithAck(name, payload).catch(() => null)
  if (!result?.ok) throw new Error(result?.error || 'The call server did not respond.')
}

const stopTracks = (stream) => stream?.getTracks().forEach((track) => track.stop())

const finish = (current, message, notifyPeer = false, failed = false) => {
  if (session !== current) return
  session = null
  clearTimeout(current.dropTimer)
  clearTimeout(current.mediaTimer)
  if (notifyPeer && current.invited) {
    const stillRinging = current.role === 'callee' && !current.accepted
    emit(current.socket, stillRinging ? 'call:decline' : 'call:end', {
      id: current.id, reason: failed ? (stillRinging ? 'media-denied' : 'failed') : 'ended',
    })
  }
  if (current.pc) {
    current.pc.ontrack = null
    current.pc.onicecandidate = null
    current.pc.onconnectionstatechange = null
    current.pc.close()
  }
  stopTracks(current.local)
  useCallStore.setState({ call: null, local: null, remote: null, muted: false, cameraOff: false })
  if (message) toast(message)
}

const setPhase = (current, phase) => {
  if (session === current) useCallStore.setState({ call: { peer: current.peer, phase } })
}

const begin = (socket, id, peer, role, phase) => {
  const current = { id, peer, role, socket, ice: [], chain: Promise.resolve(), invited: role === 'callee' }
  session = current
  setPhase(current, phase)
  return current
}

const openMedia = async (current) => {
  if (!navigator.mediaDevices?.getUserMedia || !globalThis.RTCPeerConnection) {
    throw new Error('Video calls need a supported browser on HTTPS (or localhost).')
  }
  current.mediaTimer = setTimeout(() => finish(current, 'Camera and microphone permission timed out.', true, true), 45_000)
  let stream
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true })
  } catch (err) {
    if (err.name === 'NotAllowedError' || err.name === 'SecurityError') {
      throw new Error('Camera or microphone permission was denied. Allow both in your browser to make a video call.')
    }
    if (err.name === 'NotFoundError') throw new Error('A camera and microphone are required for a video call.')
    throw new Error('Could not open the camera or microphone. Check whether another app is using them.')
  } finally {
    clearTimeout(current.mediaTimer)
  }
  if (session !== current) {
    stopTracks(stream)
    return false
  }
  current.local = stream
  useCallStore.setState({ local: stream })
  return true
}

const forward = (current, signal) => emit(current.socket, 'call:signal', { id: current.id, ...signal })

const openPeerConnection = async (current) => {
  const config = await loadIceConfig()
  if (session !== current) return null
  current.relayAvailable = config.relay
  current.relayError = config.relayError === true
  current.localRelay = false
  current.remoteRelay = false
  const pc = new RTCPeerConnection({ iceServers: config.iceServers })
  current.pc = pc
  pc.onicecandidate = ({ candidate }) => {
    if (!candidate) return
    // A relay candidate means a relay path existed to try; none at all means
    // the network blocked the call before it could be routed.
    if (/ typ relay/.test(candidate.candidate)) current.localRelay = true
    if (session === current) forward(current, { type: 'ice', candidate: candidate.toJSON() })
  }
  pc.ontrack = ({ streams }) => {
    if (session === current && streams[0]) useCallStore.setState({ remote: streams[0] })
  }
  pc.onconnectionstatechange = () => {
    if (session !== current) return
    clearTimeout(current.dropTimer)
    if (pc.connectionState === 'connected') {
      setPhase(current, 'connected')
      emit(current.socket, 'call:connected', { id: current.id })
    } else if (pc.connectionState === 'disconnected') {
      setPhase(current, 'reconnecting')
      current.dropTimer = setTimeout(() => finish(current, reasons.disconnected, true, true), 7000)
    } else if (pc.connectionState === 'failed') {
      finish(current, describeConnectionFailure(current), true, true)
    }
  }
  current.local.getTracks().forEach((track) => pc.addTrack(track, current.local))
  return pc
}

export const useCallStore = create(() => ({
  call: null,
  local: null,
  remote: null,
  muted: false,
  cameraOff: false,
  start: async (peer) => {
    if (session) return
    const socket = useSocketStore.getState().socket
    if (!socket?.connected) return toast.error('You are offline.')
    if (!globalThis.crypto?.randomUUID) return toast.error('Video calls require HTTPS (or localhost).')
    const current = begin(socket, globalThis.crypto.randomUUID(), peer, 'caller', 'requesting')
    try {
      if (!(await openMedia(current))) return
      current.invited = true
      setPhase(current, 'outgoing')
      await ask(socket, 'call:invite', { id: current.id, receiverId: peer.id })
    } catch (err) {
      finish(current, err.message, true)
    }
  },
  accept: async () => {
    const current = session
    if (!current || useCallStore.getState().call.phase !== 'incoming') return
    setPhase(current, 'answering')
    try {
      if (!(await openMedia(current))) return
      if (!(await openPeerConnection(current))) return
    } catch (err) {
      finish(current, err.message, true, true)
      return
    }
    // The first packet after the accept ACK can already be an ICE candidate.
    // The connection is ready before sending accept, and a hang-up can cancel it.
    const result = ask(current.socket, 'call:accept', { id: current.id })
    current.accepted = true
    try {
      await result
      setPhase(current, 'connecting')
    } catch (err) {
      finish(current, err.message, true)
    }
  },
  hangUp: () => { if (session) finish(session, null, true) },
  toggle: (kind) => {
    const current = session
    if (!current?.local) return
    const key = kind === 'audio' ? 'muted' : 'cameraOff'
    const off = !useCallStore.getState()[key]
    current.local.getTracks().filter((track) => track.kind === kind).forEach((track) => { track.enabled = !off })
    useCallStore.setState({ [key]: off })
  },
}))

export const bindCallSocket = (socket) => {
  const get = (id) => session?.socket === socket && session.id === id ? session : null
  const onIncoming = ({ id, peer }) => {
    if (session) {
      emit(socket, 'call:decline', { id })
      return
    }
    begin(socket, id, peer, 'callee', 'incoming')
  }
  const onAccepted = async ({ id }) => {
    const current = get(id)
    if (!current || current.role !== 'caller' || current.pc) return
    try {
      current.accepted = true
      setPhase(current, 'connecting')
      const pc = await openPeerConnection(current)
      if (!pc) return
      const offer = await pc.createOffer()
      if (session !== current) return
      await pc.setLocalDescription(offer)
      if (session === current) forward(current, { type: 'offer', sdp: pc.localDescription.sdp })
    } catch {
      finish(current, describeConnectionFailure(current), true, true)
    }
  }
  const onSignal = ({ id, type, sdp, candidate }) => {
    const current = get(id)
    if (!current?.pc) return
    const { pc } = current
    current.chain = current.chain.then(async () => {
      if (session !== current) return
      if (type === 'ice') {
        if (/ typ relay/.test(candidate?.candidate || '')) current.remoteRelay = true
        if (!pc.remoteDescription) current.ice.push(candidate)
        else await pc.addIceCandidate(candidate)
        return
      }
      await pc.setRemoteDescription({ type, sdp })
      for (const ice of current.ice.splice(0)) await pc.addIceCandidate(ice)
      if (type === 'offer' && session === current) {
        await pc.setLocalDescription(await pc.createAnswer())
        if (session === current) forward(current, { type: 'answer', sdp: pc.localDescription.sdp })
      }
    }).catch(() => finish(current, describeConnectionFailure(current), true, true))
  }
  const onEnded = ({ id, reason }) => {
    const current = get(id)
    if (current) finish(current, reasons[reason])
  }
  const onDisconnect = () => {
    if (session?.socket === socket) finish(session, reasons.disconnected)
  }
  const handlers = {
    'call:incoming': onIncoming, 'call:accepted': onAccepted, 'call:signal': onSignal,
    'call:ended': onEnded, disconnect: onDisconnect,
  }
  for (const [event, handler] of Object.entries(handlers)) socket.on(event, handler)
  return () => {
    if (session?.socket === socket) finish(session, null, true)
    for (const [event, handler] of Object.entries(handlers)) socket.off(event, handler)
  }
}
