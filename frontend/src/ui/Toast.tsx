/* oxlint-disable react/only-export-components -- the toast contract keeps useToast and useAnnounce beside the provider they need; editing this file reloads the page in development */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type JSX,
  type ReactNode,
} from 'react'
import { copy } from '../copy'
import { Button } from './Button'
import './ui.css'

/** What useToast() shows: one short line, and Undo when the action can be taken back. */
export interface ToastOptions {
  /** The words, ready to show. Times come from domain/format.ts and never split. */
  message: string
  /** Offered as an Undo button. Once pressed, the toast stays until it has finished. */
  undo?: () => void | Promise<void>
  /** How long the toast stays while nobody is on it, in ms. Default 6000. */
  durationMs?: number
  /** Called once when this toast leaves the screen: it timed out, its Undo finished, or a newer toast replaced it. */
  onClose?: () => void
}

const DEFAULT_DURATION_MS = 6000

/** A toast on screen. */
interface Toast {
  id: number
  message: string
  undo?: () => void | Promise<void>
  durationMs: number
  /** Runs onClose, the first time only. */
  close: () => void
}

const ShowToast = createContext<((options: ToastOptions) => void) | null>(null)
const Announce = createContext<(message: string) => void>(() => {})

/**
 * Shows one toast at a time, above the tab bar, and says it politely to screen readers.
 * Mounted once around the whole app (App.tsx), so a toast and its Undo outlive the
 * screen that showed them. Its polite announcer also speaks for other messages that
 * appear on their own, such as the in-app reminder Banner (useAnnounce).
 */
export function ToastProvider({ children }: { children: ReactNode }): JSX.Element {
  const [toast, setToast] = useState<Toast | null>(null)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [undoing, setUndoing] = useState<number | null>(null) // the toast whose undo is running
  const [announcement, setAnnouncement] = useState<{ id: number; text: string } | null>(null)
  const current = useRef<Toast | null>(null) // the toast on screen, for callbacks that outlive a render
  const ids = useRef(0)
  const card = useRef<HTMLDivElement>(null)
  const returnFocus = useRef<HTMLElement | null>(null)
  const pressed = useRef(new WeakSet<Toast>()) // toasts whose Undo was pressed: never twice
  const timeLeft = useRef<{ toast: Toast; ms: number } | null>(null)

  /** Puts `next` on screen, or nothing, and closes the toast that was there. */
  const replace = useCallback((next: Toast | null) => {
    const previous = current.current
    current.current = next
    // Focus is on the leaving toast's Undo: send it back where it came from before the button goes.
    if (card.current?.contains(document.activeElement)) {
      const back = returnFocus.current
      if (back?.isConnected) back.focus()
      else if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      setFocused(false)
    }
    if (next === null) setHovered(false)
    setToast(next)
    previous?.close()
  }, [])

  const show = useCallback(
    ({ message, undo, durationMs = DEFAULT_DURATION_MS, onClose }: ToastOptions) => {
      let closed = false
      ids.current += 1
      replace({
        id: ids.current,
        message,
        undo,
        durationMs,
        close: () => {
          if (closed) return
          closed = true
          onClose?.()
        },
      })
    },
    [replace],
  )

  const announce = useCallback((text: string) => {
    ids.current += 1
    setAnnouncement({ id: ids.current, text })
  }, [])

  // The clock runs while the toast is on screen and nobody is on it: it stops while the
  // pointer is over it, while it has focus and while its undo runs, then picks up where
  // it stopped. Elapsed time comes from the monotonic performance clock: nothing here
  // reads the time of day (useNow does that).
  const stopped = hovered || focused || (toast !== null && undoing === toast.id)
  useEffect(() => {
    if (toast === null || stopped) return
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
        // The person must know the undo didn't happen. The log names the kind of error
        // only: its message could name a med.
        console.error('Undo failed:', error instanceof Error ? error.name : typeof error)
        show({ message: copy.common.undoFailed })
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
        <div className="toast-host" data-react-aria-top-layer="true">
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
              {toast && <span key={toast.id}>{toast.message}</span>}
            </div>
            {toast?.undo && (
              <Button key={toast.id} variant="primary" onPress={() => runUndo(toast)}>
                {copy.common.undo}
              </Button>
            )}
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
