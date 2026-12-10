import { createContext, createElement, useContext, useEffect, useState, type ReactNode } from 'react'

const TICK_MS = 30_000

/** A fixed time set by NowProvider, or null for the real, ticking clock. */
const FixedNow = createContext<number | null>(null)

/** Fixes useNow() at `value` for everything inside, without ticking. For tests. */
export function NowProvider({ value, children }: { value: number; children?: ReactNode }) {
  return createElement(FixedNow.Provider, { value }, children)
}

/**
 * The current time in unix ms: the only way UI reads the clock. Re-renders every
 * 30 s, and as soon as the page is visible again (timers sleep while it is hidden).
 */
export function useNow(): number {
  const fixed = useContext(FixedNow)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (fixed !== null) return
    const tick = () => setNow(Date.now())
    const timer = setInterval(tick, TICK_MS)
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') tick()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [fixed])

  return fixed ?? now
}

/** The device's current IANA time zone. Dose times follow it. */
export const deviceTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone
