import React, { useEffect, useRef } from 'react'
import { Mic, MicOff, PhoneOff, Video, VideoOff } from 'lucide-react'
import { useCallStore } from '../store/callStore'
import Avatar from './Avatar'

const labels = {
  requesting: 'Waiting for camera and microphone permission…',
  outgoing: 'Ringing…',
  incoming: 'Incoming video call',
  answering: 'Waiting for camera and microphone permission…',
  connecting: 'Connecting…',
  connected: 'Video call',
  reconnecting: 'Connection interrupted, reconnecting…',
}

const VideoStream = ({ stream, local }) => {
  const ref = useRef(null)
  const [playBlocked, setPlayBlocked] = React.useState(false)
  useEffect(() => {
    const video = ref.current
    if (!video) return
    let active = true
    video.srcObject = stream
    setPlayBlocked(false)
    if (stream) video.play().catch(() => { if (active && !local) setPlayBlocked(true) })
    return () => { active = false; video.srcObject = null }
  }, [stream, local])
  return (
    <>
      <video
        ref={ref} autoPlay playsInline muted={local}
        aria-label={local ? 'Your camera' : 'Other participant’s camera'}
        className={`w-full h-full object-contain ${local ? '-scale-x-100' : ''}`}
        data-testid={local ? 'local-video' : 'remote-video'}
      />
      {playBlocked && (
        <button type="button" className="btn-primary absolute left-3 bottom-3" onClick={() => {
          ref.current?.play().then(() => setPlayBlocked(false)).catch(() => {})
        }}>Play audio and video</button>
      )}
    </>
  )
}

export default function CallPanel() {
  const { call, local, remote, muted, cameraOff, accept, hangUp, toggle } = useCallStore()
  const action = useRef(null)
  const incoming = call?.phase === 'incoming'
  useEffect(() => { if (incoming) action.current?.focus() }, [incoming])
  if (!call) return null
  const active = call.phase === 'connecting' || call.phase === 'connected' || call.phase === 'reconnecting'
  return (
    <section
      role="dialog" aria-labelledby="call-peer" aria-describedby="call-status"
      className="fixed z-[60] right-3 left-3 sm:left-auto top-16 sm:w-[26rem] max-h-[calc(100dvh-5rem)] overflow-y-auto bg-surface-elevated text-white rounded-2xl border border-surface-border shadow-2xl p-4"
    >
      <div className="flex items-center gap-3">
        <Avatar size="sm" src={call.peer.avatar} username={call.peer.username} />
        <div className="min-w-0">
          <h2 id="call-peer" className="font-semibold truncate">{call.peer.username}</h2>
          <p id="call-status" role="status" className="text-sm text-gray-300">{labels[call.phase]}</p>
        </div>
      </div>
      {active && (
        <div className="relative mt-3 rounded-xl overflow-hidden bg-black aspect-video">
          <VideoStream stream={remote} local={false} />
          {!remote && <p className="absolute inset-0 grid place-items-center text-sm text-gray-300">Waiting for video…</p>}
          <div className="absolute right-2 bottom-2 w-24 aspect-video bg-gray-900 rounded-lg overflow-hidden">
            <VideoStream stream={cameraOff ? null : local} local />
            {cameraOff && <span className="absolute inset-0 grid place-items-center"><VideoOff size={18} /></span>}
          </div>
        </div>
      )}
      <div className="flex justify-end flex-wrap gap-2 mt-4">
        {incoming && <button ref={action} type="button" onClick={accept} className="btn-primary">Accept</button>}
        {active && (
          <>
            <button type="button" onClick={() => toggle('audio')} aria-label="Mute microphone" aria-pressed={muted} title={muted ? 'Unmute microphone' : 'Mute microphone'} className="btn-secondary px-3">
              {muted ? <MicOff size={18} /> : <Mic size={18} />}
            </button>
            <button type="button" onClick={() => toggle('video')} aria-label="Turn camera off" aria-pressed={cameraOff} title={cameraOff ? 'Turn camera on' : 'Turn camera off'} className="btn-secondary px-3">
              {cameraOff ? <VideoOff size={18} /> : <Video size={18} />}
            </button>
          </>
        )}
        <button type="button" onClick={hangUp} className="inline-flex gap-2 items-center px-3 py-2 rounded-lg bg-red-700 hover:bg-red-600 text-sm">
          <PhoneOff size={16} />{incoming ? 'Decline' : active ? 'Hang up' : 'Cancel call'}
        </button>
      </div>
    </section>
  )
}
