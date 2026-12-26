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
    let lastWidth = window.innerWidth
    let initialHeight = Math.round(window.innerHeight)

    const typing = () => /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName || '') ||
      document.activeElement?.isContentEditable === true

    // Android shrinks the layout viewport for the keyboard, so a shrink alone
    // is not enough to tell a keyboard from a resized window. The baseline is
    // the tallest viewport seen in this orientation, and only a shrink while
    // something is being typed into counts as a keyboard.
    const resetBaseline = () => {
      initialHeight = Math.round(window.innerHeight)
    }

    const apply = () => {
      const height = Math.round(viewport?.height || window.innerHeight)
      if (height !== lastHeight) {
        lastHeight = height
        root.style.setProperty('--app-height', `${height}px`)
      }
      if (window.innerWidth !== lastWidth) {
        lastWidth = window.innerWidth
        resetBaseline()
      }
      const layout = Math.round(window.innerHeight)
      // iOS shrinks only the visual viewport; Android shrinks the layout one as
      // well, which is only a keyboard when the height fell below what the page
      // had when it was opened at this width. Comparing against the opening
      // height rather than a running maximum means a settled page cannot stay
      // stuck believing a keyboard is open.
      const keyboard = height < layout - 120 || (layout < initialHeight - 120 && typing())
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
    const onWindowResize = () => {
      // A real window resize, not a keyboard, when nothing is being typed into.
      if (!typing()) resetBaseline()
      apply()
    }
    window.addEventListener('resize', onWindowResize)
    window.addEventListener('orientationchange', () => { resetBaseline(); apply() })
    window.addEventListener('pageshow', apply)
    document.addEventListener('visibilitychange', apply)
    document.addEventListener('focusin', apply)
    document.addEventListener('focusout', apply)
    const timer = window.setInterval(apply, 500)
    return () => {
      window.clearInterval(timer)
      viewport?.removeEventListener('resize', apply)
      viewport?.removeEventListener('scroll', apply)
      window.removeEventListener('resize', onWindowResize)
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
