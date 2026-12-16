import { flushSync } from 'react-dom'

/**
 * Runs `update`, a change of screen, as a view transition: the browser captures the old
 * screen, runs the update, and cross-fades to the new one (index.css). The update runs
 * at once, with no transition, when `skip` is set, where the browser has no view
 * transitions, and when the person asks for reduced motion.
 *
 * With a transition, the update runs a moment later, inside flushSync so React has
 * rendered the new screen (and run its layout effects) by the time the browser
 * captures it. A transition that another one interrupts is skipped, which rejects its
 * `ready`; that is expected, not an error.
 *
 * While a transition runs, Chromium sends every press to <html>, not to what is under
 * the finger. So a press ends the transition at once, and the browser, finding the
 * tap's target afresh when it makes the click, sends it to the new screen. The listener
 * lives only as long as the transition. Known limit: in Chromium a mouse click during
 * the fade (200 ms at most) is dropped, never sent anywhere else: its press already
 * went to <html>, so its click does too. Touch works.
 */
export function runViewTransition(update: () => void, opts: { skip?: boolean } = {}): void {
  if (
    opts.skip ||
    typeof document.startViewTransition !== 'function' ||
    matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    update()
    return
  }
  const transition = document.startViewTransition(() => flushSync(update))
  transition.ready.catch(() => {})
  const skip = () => transition.skipTransition()
  document.addEventListener('pointerdown', skip, { capture: true })
  const stop = () => document.removeEventListener('pointerdown', skip, { capture: true })
  transition.finished.then(stop, stop)
}
