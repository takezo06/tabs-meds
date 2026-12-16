import { useCallback, useSyncExternalStore } from 'react'

/** Whether the browser can answer media queries at all (jsdom, some old browsers can't). */
const canMatch = (): boolean => typeof window !== 'undefined' && typeof window.matchMedia === 'function'

/**
 * Whether `query` matches now, kept up to date as it changes (a mouse plugged in, a window
 * moved to another screen). False where media queries can't be asked.
 */
export function useMediaQuery(query: string): boolean {
  // Stable for a query: a new subscribe function would make React resubscribe on every render.
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (!canMatch()) return () => {}
      const list = window.matchMedia(query)
      list.addEventListener('change', onChange)
      return () => list.removeEventListener('change', onChange)
    },
    [query],
  )
  return useSyncExternalStore(subscribe, () => canMatch() && window.matchMedia(query).matches, () => false)
}

/** A mouse or trackpad: where keyboard hints show (the shortcuts work with any keyboard). */
export const FINE_POINTER = '(hover: hover) and (pointer: fine)'
