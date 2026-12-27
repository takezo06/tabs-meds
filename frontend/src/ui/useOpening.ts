import { useEffect, useLayoutEffect, type RefObject } from 'react'
import { opensByRising } from '../viewTransition'
import { SKELETON_DELAY_MS } from './useDelayed'

/** The last block's delay and its rise: 4 x --stagger-open + --dur-open (tokens.css). */
export const OPEN_MS = 350

/**
 * Marks a screen as opening (data-opening on `page`), which lets its blocks rise in (index.css). Decided
 * once, on mount: a screen that slides in, or that the browser has already moved, never gets it. It ends
 * once the blocks have risen, or when the wait for data is long enough for a skeleton to show, so nothing
 * that appears later rises. Set on the element, not in state: it draws nothing new, so nothing renders again.
 */
export function useOpening(page: RefObject<HTMLElement | null>, busy: boolean): void {
  // Before paint, and before the browser captures the new screen of a view transition.
  useLayoutEffect(() => {
    if (opensByRising()) page.current?.setAttribute('data-opening', '')
  }, [page])
  useEffect(() => {
    const timer = setTimeout(() => page.current?.removeAttribute('data-opening'), busy ? SKELETON_DELAY_MS : OPEN_MS)
    return () => clearTimeout(timer)
  }, [page, busy])
}
