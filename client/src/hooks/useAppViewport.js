import { useEffect } from 'react'

/**
 * Phone keyboards are inconsistent: Android Chrome can resize the layout
 * viewport, iOS only resizes the visual one, and dismissing the keyboard with
 * the back gesture can fire no event at all. So the app height is written from
 * the live visual viewport on every event we do get, and re-checked on a slow
 * timer so a silent dismissal still puts the layout back.
 */
export const useAppViewport = () => {
  useEffect(() => {
    const root = document.documentElement
    const viewport = window.visualViewport
    let lastHeight = 0
    let lastKeyboard = null

    const apply = () => {
      const height = Math.round(viewport?.height || window.innerHeight)
      if (height !== lastHeight) {
        lastHeight = height
        root.style.setProperty('--app-height', `${height}px`)
      }
      // Only a visual-only shrink needs the tab bar out of the way. When the
      // layout viewport shrinks too, the bar can stay: it already sits above
      // the keyboard and the page around it has been resized to match.
      const keyboard = window.innerHeight - height > 120
      if (keyboard !== lastKeyboard) {
        lastKeyboard = keyboard
        if (keyboard) root.setAttribute('data-keyboard', 'open')
        else {
          root.removeAttribute('data-keyboard')
          // A keyboard can leave the document scrolled; undo it when there is
          // nothing to scroll, which is the case on the full-height screens.
          if (document.body.scrollHeight <= window.innerHeight + 4) window.scrollTo(0, 0)
        }
      }
    }

    apply()
    viewport?.addEventListener('resize', apply)
    viewport?.addEventListener('scroll', apply)
    window.addEventListener('resize', apply)
    window.addEventListener('orientationchange', apply)
    window.addEventListener('pageshow', apply)
    document.addEventListener('visibilitychange', apply)
    document.addEventListener('focusin', apply)
    document.addEventListener('focusout', apply)
    const timer = window.setInterval(apply, 500)
    return () => {
      window.clearInterval(timer)
      viewport?.removeEventListener('resize', apply)
      viewport?.removeEventListener('scroll', apply)
      window.removeEventListener('resize', apply)
      window.removeEventListener('orientationchange', apply)
      window.removeEventListener('pageshow', apply)
      document.removeEventListener('visibilitychange', apply)
      document.removeEventListener('focusin', apply)
      document.removeEventListener('focusout', apply)
      root.style.removeProperty('--app-height')
      root.removeAttribute('data-keyboard')
    }
  }, [])
}
