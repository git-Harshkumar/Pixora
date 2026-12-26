import React, { useCallback, useEffect, useRef, useState } from 'react'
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

const VideoStream = ({ stream, local, fit = 'cover' }) => {
  const ref = useRef(null)
  const [playBlocked, setPlayBlocked] = useState(false)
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
        className={`h-full w-full ${fit === 'cover' ? 'object-cover' : 'object-contain'} ${local ? '-scale-x-100' : ''}`}
        data-testid={local ? 'local-video' : 'remote-video'}
      />
      {playBlocked && (
        <button type="button" className="btn-primary absolute left-3 top-3" onClick={() => {
          ref.current?.play().then(() => setPlayBlocked(false)).catch(() => {})
        }}>Play audio and video</button>
      )}
    </>
  )
}

/**
 * Full-screen call. The screen height comes from the viewport hook, so a phone
 * address bar collapsing or a rotation changes it without the controls sliding
 * under the home indicator. The self view can be dragged anywhere the person
 * wants, and is kept inside the screen and clear of the control bar.
 */
export default function CallPanel() {
  const { call, local, remote, muted, cameraOff, accept, hangUp, toggle } = useCallStore()
  const action = useRef(null)
  const screenRef = useRef(null)
  const [selfPos, setSelfPos] = useState(null)
  const drag = useRef(null)
  const incoming = call?.phase === 'incoming'
  const active = call?.phase === 'connecting' || call?.phase === 'connected' || call?.phase === 'reconnecting'

  useEffect(() => { if (incoming) action.current?.focus() }, [incoming])

  // The back gesture should end the call rather than leave it running behind
  // another screen.
  useEffect(() => {
    if (!call) return
    window.history.pushState({ pixoraCall: call.peer.id }, '')
    const onPop = () => hangUp()
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [Boolean(call), hangUp])

  const clampSelf = useCallback(() => {
    const screen = screenRef.current
    if (!screen) return
    const box = screen.getBoundingClientRect()
    setSelfPos((current) => {
      if (!current) return current
      const maxX = Math.max(8, box.width - current.width - 12)
      const maxY = Math.max(8, box.height - current.height - 12)
      return {
        ...current,
        x: Math.min(Math.max(8, current.x), maxX),
        y: Math.min(Math.max(8, current.y), maxY),
      }
    })
  }, [])

  useEffect(() => {
    const screen = screenRef.current
    if (!screen) return
    const observer = new ResizeObserver(clampSelf)
    observer.observe(screen)
    window.addEventListener('orientationchange', clampSelf)
    return () => { observer.disconnect(); window.removeEventListener('orientationchange', clampSelf) }
  }, [clampSelf, Boolean(call)])

  if (!call) return null

  const onPointerDown = (event) => {
    const tile = event.currentTarget.getBoundingClientRect()
    drag.current = { dx: event.clientX - tile.left, dy: event.clientY - tile.top, width: tile.width, height: tile.height }
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }
  const onPointerMove = (event) => {
    if (!drag.current) return
    const screen = screenRef.current?.getBoundingClientRect()
    if (!screen) return
    const x = Math.min(Math.max(8, event.clientX - screen.left - drag.current.dx), screen.width - drag.current.width - 8)
    const y = Math.min(Math.max(8, event.clientY - screen.top - drag.current.dy), screen.height - drag.current.height - 8)
    setSelfPos({ x, y, width: drag.current.width, height: drag.current.height })
  }
  const endDrag = () => { drag.current = null }

  return (
    <section
      ref={screenRef}
      role="dialog" aria-labelledby="call-peer" aria-describedby="call-status"
      data-testid="call-screen"
      className="call-screen fixed inset-0 z-[60] overflow-hidden bg-[#0b0d12] text-white"
    >
      <div className="absolute inset-0">
        {active && remote ? (
          <VideoStream stream={remote} local={false} fit="cover" />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
            <Avatar size="xl" src={call.peer.avatar} username={call.peer.username} />
            <div>
              <h2 id="call-peer" className="text-xl font-semibold">{call.peer.username}</h2>
              <p id="call-status" role="status" className="mt-1 text-sm text-gray-300">{labels[call.phase]}</p>
            </div>
          </div>
        )}
      </div>

      {/* Keeps the peer name visible over the video without a solid bar. */}
      {active && remote && (
        <header className="pointer-events-none relative z-10 flex items-center gap-3 px-4 pt-[max(1rem,env(safe-area-inset-top))]">
          <span className="rounded-full bg-black/45 px-3 py-1 text-sm font-medium ">
            {call.peer.username} · <span role="status" id="call-status" className="text-gray-200">{labels[call.phase]}</span>
          </span>
        </header>
      )}

      {active && (
        <div
          data-testid="self-view"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          style={selfPos ? { left: selfPos.x, top: selfPos.y, right: 'auto', bottom: 'auto' } : undefined}
          className="absolute right-3 bottom-[calc(6.5rem+env(safe-area-inset-bottom))] z-20 h-36 w-28 touch-none overflow-hidden rounded-2xl bg-black/70 shadow-2xl ring-1 ring-white/10 sm:h-44 sm:w-36"
        >
          <VideoStream stream={cameraOff ? null : local} local />
          {cameraOff && <span className="absolute inset-0 grid place-items-center bg-black/60"><VideoOff size={20} /></span>}
        </div>
      )}

      <footer className="absolute inset-x-0 bottom-0 z-10 px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-6 bg-black/35">
        <div data-testid="call-controls" className="flex items-center justify-center gap-3">
          {incoming ? (
            <>
              <button type="button" onClick={hangUp} className="flex flex-col items-center gap-1 text-xs text-gray-200">
                <span className="grid h-14 w-14 place-items-center rounded-full bg-red-600"><PhoneOff size={22} /></span>
                Decline
              </button>
              <button ref={action} type="button" onClick={accept} className="flex flex-col items-center gap-1 text-xs text-gray-200">
                <span className="grid h-14 w-14 place-items-center rounded-full bg-emerald-500"><Video size={22} /></span>
                Accept
              </button>
            </>
          ) : (
            <>
              <button
                type="button" onClick={() => toggle('audio')} aria-label="Mute microphone" aria-pressed={muted}
                title={muted ? 'Unmute microphone' : 'Mute microphone'}
                className={`grid h-14 w-14 place-items-center rounded-full ${muted ? 'bg-white text-black' : 'bg-white/15 text-white'}`}
              >
                {muted ? <MicOff size={22} /> : <Mic size={22} />}
              </button>
              <button
                type="button" onClick={() => toggle('video')} aria-label="Turn camera off" aria-pressed={cameraOff}
                title={cameraOff ? 'Turn camera on' : 'Turn camera off'}
                className={`grid h-14 w-14 place-items-center rounded-full ${cameraOff ? 'bg-white text-black' : 'bg-white/15 text-white'}`}
              >
                {cameraOff ? <VideoOff size={22} /> : <Video size={22} />}
              </button>
              <button
                type="button" onClick={hangUp} aria-label={active ? 'Hang up' : 'Cancel call'}
                className="grid h-14 w-14 place-items-center rounded-full bg-red-600 text-white"
              >
                <PhoneOff size={22} />
              </button>
            </>
          )}
        </div>
      </footer>
    </section>
  )
}
