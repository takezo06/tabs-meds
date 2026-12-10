import { createContext, createElement, useContext, useSyncExternalStore, type ReactNode } from 'react'

const TICK_MS = 30_000

/** A fixed time set by NowProvider, or null for the real, ticking clock. */
const FixedNow = createContext<number | null>(null)

/** Fixes useNow() at `value` for everything inside, without ticking. For tests. */
export function NowProvider({ value, children }: { value: number; children?: ReactNode }) {
  return createElement(FixedNow.Provider, { value }, children)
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

const readNow = () => now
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
