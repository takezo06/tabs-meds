import { flushSync } from 'react-dom'

/** What a transition is for, on <html> as data-nav while it runs: index.css moves each its own way. */
export type TransitionKind = 'forward' | 'back' | 'tab' | 'theme'

/** Counts the transitions started, so an old one that ends late leaves the newest one's data-nav alone. */
let running = 0

/** Whether the screen now shown came in with no movement of its own: see opensByRising. */
let rising = true

/**
 * Whether a screen that mounts now opens by its blocks rising in (ui/useOpening.ts): on the first load,
 * on a change of tab, and where nothing else moves it. Not when it slides in, further in or back, nor
 * when the browser has already animated the change.
 */
export function opensByRising(): boolean {
  return rising
}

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
 * the finger, so a press ends the transition at once (the listener lives only as long as
 * the transition). The browser aims a touch tap's click afresh, at the new screen: a
 * native link there (the tab bar, a Link) follows it. A React Aria Button there gets a
 * click with no press before it, which usePress ignores, so that tap is dropped:
 * harmless, and safer for Take. Known limit: in Chromium a mouse click during the fade
 * (200 ms at most) is dropped, never sent anywhere else: its press went to <html>, so
 * its click does too.
 */
export function runViewTransition(update: () => void, opts: { skip?: boolean; kind?: TransitionKind } = {}): void {
  const animates =
    !opts.skip &&
    typeof document.startViewTransition === 'function' &&
    !matchMedia('(prefers-reduced-motion: reduce)').matches
  rising = !opts.skip && !(animates && (opts.kind === 'forward' || opts.kind === 'back'))
  if (!animates) {
    update()
    return
  }
  const root = document.documentElement
  if (opts.kind === undefined) delete root.dataset.nav
  else root.dataset.nav = opts.kind
  running += 1
  const own = running
  const transition = document.startViewTransition(() => flushSync(update))
  transition.ready.catch(() => {})
  const skip = () => transition.skipTransition()
  document.addEventListener('pointerdown', skip, { capture: true })
  const stop = () => {
    document.removeEventListener('pointerdown', skip, { capture: true })
    if (running === own) delete root.dataset.nav // a newer transition has set its own
  }
  transition.finished.then(stop, stop)
}
