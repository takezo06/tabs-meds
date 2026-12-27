import { useLayoutEffect, useRef } from 'react'
import type { Dose } from '../../domain/types'

/** R120: how long, in ms, the buttons ignore presses after the dose they act on changed under them. */
export const SETTLE_MS = 600

/**
 * The guard's own clock: performance.now(), which never jumps with the wall clock. Its own object so
 * a test can hold it still without stopping performance.now() itself, which React's scheduler reads.
 */
export const pressClock = { now: (): number => performance.now() }

/** What one med's own Take acts on: that med's dose at that slot. */
export const pressKey = (dose: Dose): string => `${dose.slotAt}|${dose.med.id}`

/** Wraps a press so it does nothing while the guard is settling; `isSettled` says whether it is now. */
export type PressGuard = ((press: () => void) => () => void) & { isSettled: () => boolean }

/**
 * R120: the Next card's and the missed-dose screen's buttons act on the dose they show, and once a
 * write shows, the next dose takes its place under the same buttons. The second tap of a double tap
 * landing just then must not act on that next dose. So for SETTLE_MS after `key` (what the buttons act
 * on) changes, a press wrapped by the returned function does nothing. The buttons are neither disabled
 * nor remounted for it, so focus stays where it is. Only a change from one dose to another counts:
 * the first one shown (on mount, or once loaded after a null key) can be acted on at once.
 *
 * `fromFirstShow`: the first dose shown counts as a change too (on mount, or once loaded). The command
 * menu's Take and Snooze use it: they appear a moment after the menu opens, maybe under an Enter
 * already on its way, and an action the person has not had time to see must not run.
 */
export function usePressGuard(key: string | null, { fromFirstShow = false }: { fromFirstShow?: boolean } = {}): PressGuard {
  const shown = useRef(fromFirstShow ? null : key)
  const changedAt = useRef(Number.NEGATIVE_INFINITY)
  useLayoutEffect(() => {
    const before = shown.current
    shown.current = key
    if (key !== null && before !== key && (before !== null || fromFirstShow)) changedAt.current = pressClock.now()
  }, [key, fromFirstShow])
  function isSettled(): boolean {
    return pressClock.now() - changedAt.current >= SETTLE_MS
  }
  function guard(press: () => void): () => void {
    return () => {
      if (isSettled()) press()
    }
  }
  guard.isSettled = isSettled
  return guard
}
