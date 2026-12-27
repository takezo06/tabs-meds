import { useLayoutEffect, useRef, type RefObject } from 'react'

// --ease-glide and --dur-glide (tokens.css): fast off the mark, a long settle, no overshoot.
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)'
const GLIDE_MS = 380
const FADE_MS = 150

/** A box in the group, in px: its place and its size. */
interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** Where a box is on its way from `from` to `to`. */
function between(from: Box, to: Box, progress: number): Box {
  const at = (key: keyof Box) => from[key] + (to[key] - from[key]) * progress
  return { x: at('x'), y: at('y'), width: at('width'), height: at('height') }
}

/** Layout boxes, so a pressed card's scale, or an opening screen's rise, is not measured. */
function boxOf(field: HTMLElement): Box {
  return { x: field.offsetLeft, y: field.offsetTop, width: field.offsetWidth, height: field.offsetHeight }
}

/**
 * Glides the selection of a choice group from the card chosen before to the new one each time
 * `value` changes, never on the first render. The selection is the ::after of the chosen card's
 * field ([data-chosen], ui.css), so it is right with no script at all: this only plays the way
 * there. A change on the way turns it from where it is. A first choice, and any choice under
 * reduced motion, fades in.
 */
export function useGlide(cards: RefObject<HTMLElement | null>, value: string | null): void {
  const shown = useRef(value)
  const field = useRef<HTMLElement | null>(null)
  const running = useRef<{ animation: Animation; from: Box; to: Box } | null>(null)

  useLayoutEffect(() => {
    const chosen = cards.current?.querySelector<HTMLElement>('.choice-field[data-chosen]') ?? null
    const last = field.current
    field.current = chosen
    if (shown.current === value) return
    shown.current = value

    // The present place, before the last glide goes. Progress is null once it has arrived.
    const way = running.current
    const progress = way?.animation.effect?.getComputedTiming().progress ?? null
    const present = way !== null && progress !== null ? between(way.from, way.to, progress) : last && boxOf(last)
    way?.animation.cancel()
    running.current = null
    if (chosen === null || typeof chosen.animate !== 'function') return

    const pseudoElement = '::after'
    if (present === null || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      chosen.animate({ opacity: [0, 1] }, { duration: FADE_MS, pseudoElement })
      return
    }
    const to = boxOf(chosen)
    const move = `translate(${present.x - to.x}px, ${present.y - to.y}px)`
    const size = `scale(${present.width / to.width}, ${present.height / to.height})`
    const animation = chosen.animate(
      { transform: [`${move} ${size}`, 'translate(0px, 0px) scale(1, 1)'], transformOrigin: ['0 0', '0 0'] },
      { duration: GLIDE_MS, easing: EASE, pseudoElement },
    )
    running.current = { animation, from: present, to }
  })
}
