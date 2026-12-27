import { render } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stubMatchMedia } from '../test/matchMedia'
import { useGlide } from './useGlide'

let progress: number | null = null
const cancel = vi.fn()
const animate = vi.fn((_frames: Record<string, string[] | number[]>, _options: KeyframeAnimationOptions) => ({
  cancel,
  effect: { getComputedTiming: () => ({ progress }) },
}))

const OPTIONS = ['a', 'b', 'c']
function Group({ value }: { value: string | null }) {
  const ref = useRef<HTMLDivElement>(null)
  useGlide(ref, value)
  return (
    <div ref={ref}>
      {OPTIONS.map((option) => (
        <div key={option} className="choice-field" data-option={option} data-selected={option === value || undefined} />
      ))}
    </div>
  )
}

/** jsdom has no layout: cards 200 x 50 px, 100 px apart; the last is twice as tall. */
const layout: Record<string, (this: HTMLElement) => number> = {
  offsetLeft: () => 0,
  offsetTop() {
    return OPTIONS.indexOf(this.dataset.option ?? '') * 100
  },
  offsetWidth: () => 200,
  offsetHeight() {
    return this.dataset.option === 'c' ? 100 : 50
  },
}
const originals = new Map(Object.keys(layout).map((name) => [name, Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)!]))

beforeEach(() => {
  stubMatchMedia()
  progress = null
  for (const [name, get] of Object.entries(layout)) Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get })
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  for (const [name, original] of originals) Object.defineProperty(HTMLElement.prototype, name, original)
  Reflect.deleteProperty(HTMLElement.prototype, 'animate')
})

const starts = () => animate.mock.calls.map(([frames]) => frames.transform?.[0])

describe('useGlide', () => {
  it('plays nothing on first render, nor on a render with the same choice', () => {
    const { rerender } = render(<Group value="a" />)
    rerender(<Group value="a" />)
    expect(animate).not.toHaveBeenCalled()
  })

  it("starts at the last card's place and size, on the new card's selection", () => {
    const { rerender } = render(<Group value="a" />)
    rerender(<Group value="c" />)
    expect(starts()).toEqual(['translate(0px, -200px) scale(1, 0.5)'])
    expect(animate.mock.contexts[0]).toHaveAttribute('data-option', 'c')
    expect(animate.mock.calls[0][1]).toMatchObject({ pseudoElement: '::after' })
  })

  it('turns from where it is when the choice changes on the way', () => {
    const { rerender } = render(<Group value="a" />)
    rerender(<Group value="b" />)
    progress = 0.25 // 25 px down from the first card
    rerender(<Group value="a" />)
    expect(starts()[1]).toBe('translate(0px, 25px) scale(1, 1)')
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('fades in a first choice, and every choice with reduced motion', () => {
    const { rerender } = render(<Group value={null} />)
    rerender(<Group value="a" />)
    stubMatchMedia(['(prefers-reduced-motion: reduce)'])
    rerender(<Group value="b" />)
    expect(animate.mock.calls.map(([frames]) => frames)).toEqual([{ opacity: [0, 1] }, { opacity: [0, 1] }])
  })
})
