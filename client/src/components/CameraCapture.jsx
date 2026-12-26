import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Camera, Loader2, RefreshCw, X } from 'lucide-react'

const MESSAGES = {
  denied: 'Camera permission was denied. Allow camera access for this site, or choose a photo from your gallery.',
  missing: 'No camera was found on this device. Choose a photo from your gallery instead.',
  busy: 'The camera is already in use by another app. Close it and try again, or choose a photo from your gallery.',
  unsupported: 'This browser cannot open a camera here. Choose a photo from your gallery instead.',
  failed: 'Could not open the camera. Try again, or choose a photo from your gallery.',
}

const describe = (err) => {
  const name = err?.name || ''
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied'
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') return 'missing'
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') return 'busy'
  if (name === 'NotSupportedError' || name === 'TypeError') return 'unsupported'
  return 'failed'
}

/**
 * In-app camera for a chat photo. The frame is drawn to a canvas and turned
 * into an in-memory Blob, so nothing is written to the device's gallery or to
 * storage, and the file input is never involved. The stream is released the
 * moment a shot is taken or the view closes.
 */
const CameraCapture = ({ onCapture, onClose, onPickGallery }) => {
  const videoRef = useRef(null)
  const streamRef = useRef(null)
  const requestRef = useRef(0)
  const [status, setStatus] = useState('starting')
  const [error, setError] = useState('')
  const [facing, setFacing] = useState('environment')
  const [busy, setBusy] = useState(false)

  const release = useCallback(() => {
    // Invalidate a getUserMedia call still in flight, so a stream that arrives
    // after a cancel, a switch or an unmount is stopped instead of left open.
    requestRef.current += 1
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    if (videoRef.current) videoRef.current.srcObject = null
  }, [])

  const open = useCallback(async (mode) => {
    release()
    const request = requestRef.current
    setStatus('starting')
    setError('')
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('error')
      setError(MESSAGES.unsupported)
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: mode } },
        audio: false,
      })
      if (request !== requestRef.current) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      streamRef.current = stream
      const video = videoRef.current
      if (!video) {
        release()
        return
      }
      video.srcObject = stream
      await video.play().catch(() => {})
      setStatus('live')
    } catch (err) {
      if (request !== requestRef.current) return
      release()
      setStatus('error')
      setError(MESSAGES[describe(err)])
    }
  }, [release])

  useEffect(() => {
    open('environment')
  }, [open])

  useEffect(() => release, [release])

  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const switchCamera = async () => {
    if (busy) return
    setBusy(true)
    const next = facing === 'environment' ? 'user' : 'environment'
    setFacing(next)
    await open(next)
    setBusy(false)
  }

  const takePhoto = () => {
    const video = videoRef.current
    if (!video || status !== 'live' || busy) return
    const width = video.videoWidth
    const height = video.videoHeight
    if (!width || !height) return
    setBusy(true)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    canvas.getContext('2d')?.drawImage(video, 0, 0, width, height)
    canvas.toBlob((blob) => {
      release()
      setBusy(false)
      if (!blob) {
        setStatus('error')
        setError(MESSAGES.failed)
        return
      }
      onCapture(new File([blob], `camera-${Date.now()}.jpg`, { type: 'image/jpeg' }))
    }, 'image/jpeg', 0.9)
  }

  return (
    <div
      data-testid="camera-view"
      role="dialog"
      aria-label="Take a photo"
      className="fixed inset-0 z-[60] flex flex-col bg-black px-4 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))]"
    >
      <div className="flex items-center justify-between text-white">
        <span className="text-sm font-medium">Take a photo</span>
        <button
          type="button"
          aria-label="Cancel camera"
          onClick={onClose}
          className="p-2 rounded-lg hover:bg-white/10"
        >
          <X size={18} />
        </button>
      </div>

      <div className="flex-1 flex flex-col items-center justify-center gap-4 min-h-0">
        <div className="relative w-full max-w-sm aspect-[3/4] rounded-2xl overflow-hidden bg-surface-elevated">
          <video
            ref={videoRef}
            data-testid="camera-preview"
            aria-label="Camera preview"
            playsInline
            muted
            autoPlay
            className="h-full w-full object-cover"
          />
          {status === 'starting' && (
            <div className="absolute inset-0 flex items-center justify-center text-gray-300">
              <Loader2 size={22} className="animate-spin" />
            </div>
          )}
        </div>

        {status === 'error' ? (
          <div className="w-full max-w-sm text-center">
            <p role="alert" className="text-sm text-gray-200">{error}</p>
            <div className="mt-3 flex items-center justify-center gap-2">
              <button type="button" onClick={() => open(facing)} className="btn-secondary text-xs">Try again</button>
              <button type="button" onClick={onPickGallery} className="btn-secondary text-xs">Choose from gallery</button>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-center gap-8 pb-1">
            <button
              type="button"
              aria-label="Switch camera"
              onClick={switchCamera}
              disabled={status !== 'live' || busy}
              className="p-3 rounded-full text-white bg-white/10 hover:bg-white/20 disabled:opacity-40"
            >
              <RefreshCw size={18} />
            </button>
            <button
              type="button"
              aria-label="Take photo"
              onClick={takePhoto}
              disabled={status !== 'live' || busy}
              className="h-16 w-16 rounded-full bg-white text-black flex items-center justify-center disabled:opacity-40 active:scale-95 transition-transform"
            >
              <Camera size={24} />
            </button>
            <span className="w-11" aria-hidden="true" />
          </div>
        )}
      </div>
    </div>
  )
}

export default CameraCapture
