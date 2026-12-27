import { useLayoutEffect, useRef, type RefObject } from 'react'

/** Where the new content comes from, in px (right and down are positive). */
export type EnterFrom = { x?: number; y?: number }

// Critically damped in feel: fast off the mark, a long settle, no overshoot (--ease-glide's curve).
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)'
const MOVE_MS = 320
const FADE_MS = 150

/**
 * Brings `ref`'s element in from `from` each time `value` changes: the next dose in the Next card, a
 * form step, a stepper's number. Never on the first render. `from` may be a function of the old and
 * the new value, so what moves forward comes from ahead; null plays nothing.
 *
 * The element is moved, not remounted, so focus, live regions and press guards on it are untouched,
 * and it takes presses throughout. A change during the last one's entrance starts over from the new
 * side. With reduced motion it only fades.
 */
export function useEnterOnChange<T>(
  ref: RefObject<HTMLElement | null>,
  value: T,
  from: EnterFrom | ((before: T, after: T) => EnterFrom | null),
): void {
  const shown = useRef(value)
  const running = useRef<Animation | undefined>(undefined)
  useLayoutEffect(() => {
    const before = shown.current
    if (Object.is(before, value)) return
    shown.current = value
    const element = ref.current
    const start = typeof from === 'function' ? from(before, value) : from
    if (start === null || element === null || typeof element.animate !== 'function') return
    running.current?.cancel()
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    running.current = still
      ? element.animate({ opacity: [0, 1] }, { duration: FADE_MS })
      : element.animate(
          { opacity: [0, 1], transform: [`translate(${start.x ?? 0}px, ${start.y ?? 0}px)`, 'none'] },
          { duration: MOVE_MS, easing: EASE },
        )
  })
}
