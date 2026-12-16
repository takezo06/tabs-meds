import { useEffect, useState } from 'react'

/** How long a screen waits for its data before it draws a skeleton: a quick load never flashes one. */
export const SKELETON_DELAY_MS = 300

/**
 * True once `active` has stayed true for `delayMs`; false at once when `active` turns false, and
 * the wait starts over the next time it turns true.
 */
export function useDelayed(active: boolean, delayMs: number = SKELETON_DELAY_MS): boolean {
  const [elapsed, setElapsed] = useState(false)
  // Inactive: forget the wait, so the next one starts from zero (and never shows for a render).
  if (!active && elapsed) setElapsed(false)

  useEffect(() => {
    if (!active) return
    const timer = setTimeout(() => setElapsed(true), delayMs)
    return () => clearTimeout(timer)
  }, [active, delayMs])

  return active && elapsed
}
