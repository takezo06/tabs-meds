import { errorKind } from '@tabs-meds/shared'
/* oxlint-disable react/only-export-components -- the toast contract keeps useToast and useAnnounce beside the provider they need; editing this file reloads the page in development */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type JSX,
  type ReactNode,
} from 'react'
import { copy } from '../copy'
import { Button } from './Button'
import { IconCheck } from './icons'
import './ui.css'

/** What useToast() shows: one short line, and Undo when the action can be taken back. */
export interface ToastOptions {
  /** The words, ready to show. Times come from text/format.ts and never split. */
  message: string
  /**
   * Offered as an Undo button. Once pressed, the toast stays until it has finished. If
   * it fails, a toast says so (copy.common.undoFailed), persistent if this one was. If a
   * newer toast with an Undo of its own is showing by then, that one is left alone and
   * the failure shows once the toast area comes free.
   */
  undo?: () => void | Promise<void>
  /** How long the toast stays while nobody is on it, in ms. Default 6000. Not for a persistent toast. */
  durationMs?: number
  /**
   * Never times out: it shows Close after Undo and stays until Undo, Close or a newer
   * toast. Close is off while its Undo runs. For actions with no other way back (Delete
   * a med, Delete all data, Restore), so nobody loses data for want of time to reach
   * Undo (WCAG 2.2.1). Default false.
   */
  persistent?: boolean
  /** Called once when this toast leaves the screen: it timed out, its Undo finished, it was closed, or a newer toast replaced it. */
  onClose?: () => void
  /** A check before the words that draws itself with one soft ring: the first med, the first dose. Default false. */
  mark?: boolean
}

const DEFAULT_DURATION_MS = 6000

/** A toast on screen. */
interface Toast {
  id: number
  message: string
  undo?: () => void | Promise<void>
  durationMs: number
  persistent: boolean
  mark: boolean
  /** Runs onClose, the first time only. */
  close: () => void
}

/** A toast for the screen, from what useToast() was given. */
function createToast(
  id: number,
  { message, undo, durationMs = DEFAULT_DURATION_MS, persistent = false, onClose, mark = false }: ToastOptions,
): Toast {
  let closed = false
  return {
    id,
    message,
    undo,
    durationMs,
    persistent,
    mark,
    close: () => {
      if (closed) return
      closed = true
      onClose?.()
    },
  }
}

/**
 * Scrolls the control in focus out from under the toast, when the toast covers it, into
 * the page's bottom room (scroll-padding). Only where the browser shows focus
 * (:focus-visible): keyboard focus, or a text field being typed in. A page that someone
 * taps or clicks stays where it is. Nothing in a sheet is touched: a sheet sits over the toast.
 */
function revealFocus(host: HTMLElement, card: HTMLElement | null): void {
  const focused = document.activeElement
  if (card === null || !(focused instanceof HTMLElement) || focused === document.body) return
  if (host.contains(focused) || focused.closest('[role="dialog"]') !== null) return
  const over = card.getBoundingClientRect()
  const box = focused.getBoundingClientRect()
  const covered = box.bottom > over.top && box.top < over.bottom && box.right > over.left && box.left < over.right
  if (covered && focused.matches(':focus-visible')) focused.scrollIntoView({ block: 'nearest' })
}

/**
 * A closing toast's picture, left in its place to sink and fade the way it rose, while the real
 * card empties at once: its live region, its room on the page and its buttons are never held up
 * by the exit. The picture is out of reach (inert, hidden from screen readers) and goes by itself.
 */
function leavePicture(card: HTMLElement | null): void {
  if (card === null || card.dataset.open === undefined || typeof card.animate !== 'function') return
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const picture = card.cloneNode(true) as HTMLElement
  picture.className = 'toast-leaving'
  picture.inert = true
  picture.setAttribute('aria-hidden', 'true')
  const words = picture.querySelector('[role="status"]')
  for (const name of ['role', 'aria-live', 'aria-atomic']) words?.removeAttribute(name)
  card.after(picture)
  const { opacity, transform } = getComputedStyle(card) // closed while it still rises: down from there
  picture
    .animate(
      [
        { opacity, transform },
        { opacity: 0, transform: 'translateY(0.75rem)' },
      ],
      { duration: 180, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' },
    )
    .finished.catch(() => {})
    .then(() => picture.remove())
}

const ShowToast = createContext<((options: ToastOptions) => void) | null>(null)
const Announce = createContext<(message: string) => void>(() => {})

/**
 * Shows one toast at a time, above the tab bar, and says it politely to screen readers.
 * Mounted once around the whole app (App.tsx), so a toast and its Undo outlive the
 * screen that showed them. While a toast shows, the room it takes is --toast-height on
 * <html>, which index.css adds to the page's bottom room and to its scroll-padding: the
 * end of the page scrolls clear of the toast, and so does a control that the browser
 * scrolls to as focus moves there. Keyboard focus that the toast would cover anyway is
 * scrolled clear here: focus already on a control when a toast rises or grows over it,
 * and focus moved there by script without scrolling (a closing sheet gives focus back so).
 * After a tap or a click the page stays where it is. Its polite announcer also speaks
 * for other messages that appear on their own, such as the in-app reminder Banner
 * (useAnnounce).
 */
export function ToastProvider({ children }: { children: ReactNode }): JSX.Element {
  const [toast, setToast] = useState<Toast | null>(null)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [undoing, setUndoing] = useState<number | null>(null) // the toast whose undo is running
  const [announcement, setAnnouncement] = useState<{ id: number; text: string } | null>(null)
  const current = useRef<Toast | null>(null) // the toast on screen, for callbacks that outlive a render
  const ids = useRef(0)
  const host = useRef<HTMLDivElement>(null)
  const card = useRef<HTMLDivElement>(null)
  const returnFocus = useRef<HTMLElement | null>(null)
  const pressed = useRef(new WeakSet<Toast>()) // toasts whose Undo was pressed: never twice
  const timeLeft = useRef<{ toast: Toast; ms: number } | null>(null)
  // An undo failure that waits for the toast area to come free, not to wipe out a newer toast's Undo.
  const waitingFailure = useRef<{ persistent: boolean } | null>(null)

  /**
   * Puts `next` on screen, or nothing, and closes the toast that was there. When the
   * area would be left empty, an undo failure that was waiting takes it instead.
   */
  const replace = useCallback((requested: Toast | null) => {
    let next = requested
    if (next === null && waitingFailure.current !== null) {
      ids.current += 1
      next = createToast(ids.current, { message: copy.common.undoFailed, persistent: waitingFailure.current.persistent })
      waitingFailure.current = null
    }
    const previous = current.current
    current.current = next
    // Focus is on the leaving toast's Undo or Close: send it back where it came from before the button goes.
    if (card.current?.contains(document.activeElement)) {
      const back = returnFocus.current
      if (back?.isConnected) back.focus()
      else if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      setFocused(false)
    }
    if (next === null) {
      setHovered(false)
      leavePicture(card.current)
    }
    setToast(next)
    previous?.close()
  }, [])

  const show = useCallback(
    (options: ToastOptions) => {
      ids.current += 1
      replace(createToast(ids.current, options))
    },
    [replace],
  )

  const announce = useCallback((text: string) => {
    ids.current += 1
    setAnnouncement({ id: ids.current, text })
  }, [])

  // The clock runs while the toast is on screen and nobody is on it: it stops while the
  // pointer is over it, while it has focus and while its undo runs, then picks up where
  // it stopped. A persistent toast has no clock. Elapsed time comes from the monotonic
  // performance clock: nothing here reads the time of day (useNow does that).
  const stopped = hovered || focused || (toast !== null && undoing === toast.id)
  useEffect(() => {
    if (toast === null || toast.persistent || stopped) return
    if (timeLeft.current?.toast !== toast) timeLeft.current = { toast, ms: toast.durationMs }
    const left = timeLeft.current
    const startedAt = performance.now()
    const timer = setTimeout(() => {
      if (current.current === toast) replace(null)
    }, left.ms)
    return () => {
      clearTimeout(timer)
      left.ms -= performance.now() - startedAt
    }
  }, [toast, stopped, replace])

  // A toast still on screen when the app goes away leaves with it.
  useEffect(() => () => current.current?.close(), [])

  // The room a showing toast takes above the tab bar: the host's height, which is the
  // toast and its gap. Each new toast is measured, and a ResizeObserver, where there is
  // one, keeps it current as the toast grows or shrinks. Like --tabbar-height (TabBar.tsx),
  // and before paint. Each time, keyboard focus the toast now covers is scrolled clear,
  // and so is keyboard focus that lands under it without scrolling there: a closing
  // sheet gives focus back that way, after its toast has risen.
  useLayoutEffect(() => {
    const element = host.current
    if (toast === null || element === null) return
    const root = document.documentElement.style
    const publish = () => {
      root.setProperty('--toast-height', `${element.getBoundingClientRect().height}px`)
      revealFocus(element, card.current)
    }
    publish()
    let observer: ResizeObserver | undefined
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(publish)
      observer.observe(element, { box: 'border-box' })
    }
    const onFocusIn = () => revealFocus(element, card.current)
    document.addEventListener('focusin', onFocusIn)
    return () => {
      observer?.disconnect()
      document.removeEventListener('focusin', onFocusIn)
      root.removeProperty('--toast-height')
    }
  }, [toast])

  const runUndo = (target: Toast) => {
    const { undo } = target
    if (!undo || pressed.current.has(target)) return
    pressed.current.add(target)
    setUndoing(target.id)
    new Promise<void>((resolve) => resolve(undo())).then(
      () => {
        if (current.current === target) replace(null) // replaced meanwhile: it closed then
      },
      (error: unknown) => {
        // The person must know the undo didn't happen, for as long as the toast it undid
        // would have stayed: after a persistent toast, until closed. The log names the
        // kind of error only: its message could name a med.
        console.error('Undo failed:', errorKind(error))
        const persistent = target.persistent || (waitingFailure.current?.persistent ?? false)
        const showing = current.current
        if (showing !== null && showing !== target && showing.undo !== undefined) {
          // Its toast has gone, and the one on screen has an Undo of its own, after a
          // deletion the only way back: the failure waits until the toast area comes free.
          waitingFailure.current = { persistent }
        } else {
          waitingFailure.current = null
          show({ message: copy.common.undoFailed, persistent })
        }
      },
    )
  }

  const onFocus = (event: FocusEvent<HTMLDivElement>) => {
    if (event.currentTarget.contains(event.relatedTarget)) return
    returnFocus.current = event.relatedTarget instanceof HTMLElement ? event.relatedTarget : null
    setFocused(true)
  }

  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false)
  }

  return (
    <ShowToast.Provider value={show}>
      <Announce.Provider value={announce}>
        {children}
        {/* Marked as React Aria's top layer, as its own toasts are: an open sheet hides the
            page from screen readers, but never this, so a toast shown as a sheet closes is heard. */}
        <div ref={host} className="toast-host" data-react-aria-top-layer="true">
          <div
            ref={card}
            className="toast"
            data-open={toast === null ? undefined : true}
            onPointerEnter={() => setHovered(true)}
            onPointerLeave={() => setHovered(false)}
            onFocus={onFocus}
            onBlur={onBlur}
          >
            {/* Always on the page, empty between toasts: screen readers announce what changes in it. */}
            <div className="toast-message" role="status" aria-live="polite" aria-atomic="true">
              {/* New words, new node: a toast that repeats the last one's words is still announced. */}
              {toast && (
                <span key={toast.id}>
                  {toast.mark ? (
                    <span className="toast-mark" aria-hidden="true">
                      <IconCheck />
                    </span>
                  ) : null}
                  {toast.message}
                </span>
              )}
            </div>
            {toast && (toast.undo || toast.persistent) ? (
              <div key={toast.id} className="toast-actions">
                {toast.undo ? (
                  <Button variant="primary" onPress={() => runUndo(toast)}>
                    {copy.common.undo}
                  </Button>
                ) : null}
                {toast.persistent ? (
                  // Off while this toast's own undo runs: it leaves when that undo is done.
                  <Button
                    variant="quiet"
                    isDisabled={undoing === toast.id}
                    onPress={() => {
                      if (current.current === toast) replace(null)
                    }}
                  >
                    {copy.common.close}
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
        <div className="visually-hidden" aria-live="polite" aria-atomic="true" data-react-aria-top-layer="true">
          {announcement?.text ? <span key={announcement.id}>{announcement.text}</span> : null}
        </div>
      </Announce.Provider>
    </ShowToast.Provider>
  )
}

/**
 * Shows a toast, replacing the one on screen:
 * `toast({ message: 'Got it. Logged at 9:01 PM.', undo })`. Needs the ToastProvider
 * that App mounts.
 */
export function useToast(): (options: ToastOptions) => void {
  const show = useContext(ShowToast)
  if (show === null) throw new Error('useToast() needs a <ToastProvider> around it; App mounts one.')
  return show
}

/**
 * Says a message to screen readers, politely, through the ToastProvider's announcer,
 * a live region that is on the page from the start (one that appears along with its
 * words is often not read). An empty message clears it. Outside a provider it does nothing.
 */
export function useAnnounce(): (message: string) => void {
  return useContext(Announce)
}
