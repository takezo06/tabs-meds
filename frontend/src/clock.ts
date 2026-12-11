import { createContext, createElement, useContext, useLayoutEffect, useSyncExternalStore, type ReactNode } from 'react'

const TICK_MS = 30_000

/** A fixed time set by NowProvider, or null for the real, ticking clock. */
const FixedNow = createContext<number | null>(null)

/** The values of the NowProviders mounted now, latest last: what nowForEvent() reads in tests. */
const mountedFixed: { value: number }[] = []

/** Fixes useNow() at `value` for everything inside, without ticking, and nowForEvent() while mounted. For tests. */
export function NowProvider({ value, children }: { value: number; children?: ReactNode }) {
  useLayoutEffect(() => {
    const entry = { value }
    mountedFixed.push(entry)
    return () => {
      mountedFixed.splice(mountedFixed.indexOf(entry), 1)
    }
  }, [value])
  return createElement(FixedNow.Provider, { value }, children)
}

/**
 * The time at the moment an event is handled, for a decision made long after the last
 * render: an Undo pressed minutes or hours after its toast appeared (R88). Renders use
 * useNow(); this is only for handlers and what they await. A mounted NowProvider fixes it too.
 */
export function nowForEvent(): number {
  return mountedFixed.at(-1)?.value ?? Date.now()
}

// One clock for the whole app, so every screen agrees on the time: a single 30 s timer
// and a single visibilitychange listener, running only while something shows the time.
let now = Date.now()
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | undefined

function refresh() {
  now = Date.now()
  for (const listener of listeners) listener()
}

/** Timers sleep while the page is hidden, so catch up as soon as it is visible again. */
function onVisibilityChange() {
  if (document.visibilityState === 'visible') refresh()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (listeners.size === 1) {
    now = Date.now() // starting again: the last reading may be long gone
    timer = setInterval(refresh, TICK_MS)
    document.addEventListener('visibilitychange', onVisibilityChange)
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      clearInterval(timer)
      timer = undefined
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }
}

function readNow(): number {
  // While stopped, nothing keeps the reading fresh, so a first render (and its mount
  // effects) would get whatever the clock read when it last stopped. Read afresh then,
  // once the reading is a tick old, so the repeated reads within one render still agree.
  if (timer === undefined && Math.abs(Date.now() - now) >= TICK_MS) now = Date.now()
  return now
}

const stayFixed = () => () => {}

/**
 * The current time in unix ms: the only way UI reads the clock. Every component sees
 * the same value, which moves on every 30 s and when the page is visible again.
 */
export function useNow(): number {
  const fixed = useContext(FixedNow)
  const shared = useSyncExternalStore(fixed === null ? subscribe : stayFixed, readNow)
  return fixed ?? shared
}

/** The device's current IANA time zone. Dose times follow it. */
export const deviceTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone
