import React, { useEffect } from 'react'
import { X } from 'lucide-react'

/**
 * Full-size view of a photo from a thread. Closes on the close button, a click
 * on the dark backdrop, or Escape.
 */
const ImageLightbox = ({ src, alt, onClose }) => {
  useEffect(() => {
    if (!src) return undefined

    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)

    // Keep the page behind the photo from scrolling while it is open.
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = previousOverflow
    }
  }, [src, onClose])

  if (!src) return null

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={alt || 'Photo'}
      data-testid="lightbox"
      onClick={onClose}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 backdrop-blur-sm p-4"
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Close"
        data-testid="lightbox-close"
        className="absolute top-4 right-4 p-2 rounded-full bg-white/10 text-white hover:bg-white/20 transition-colors"
      >
        <X size={22} />
      </button>

      <img
        src={src}
        alt={alt || 'Photo'}
        data-testid="lightbox-image"
        onClick={(event) => event.stopPropagation()}
        className="max-h-[90vh] max-w-[92vw] w-auto h-auto object-contain rounded-xl shadow-2xl"
      />

      <a
        href={src}
        target="_blank"
        rel="noreferrer"
        onClick={(event) => event.stopPropagation()}
        className="absolute bottom-4 text-xs text-white/70 hover:text-white underline"
      >
        Open original
      </a>
    </div>
  )
}

export default ImageLightbox
