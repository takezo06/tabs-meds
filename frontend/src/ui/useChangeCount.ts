import { useState } from 'react'

/**
 * 0 on mount, then one more on each render where `value` is not the last one (Object.is).
 * Used as a key, it remounts an element, so its CSS animation plays on a change only:
 * never on first render, and never on a revisit.
 */
export function useChangeCount<T>(value: T): number {
  const [seen, setSeen] = useState({ value, count: 0 })
  if (!Object.is(seen.value, value)) {
    const next = { value, count: seen.count + 1 }
    setSeen(next)
    return next.count
  }
  return seen.count
}
