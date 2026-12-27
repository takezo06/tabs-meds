import { render } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stubMatchMedia } from '../test/matchMedia'
import { useEnterOnChange, type EnterFrom } from './useEnterOnChange'

const cancel = vi.fn()
const animate = vi.fn((_frames: Record<string, unknown>, _options: { duration: number }) => ({ cancel }))

function Box({ value, from }: { value: number; from: EnterFrom | ((before: number, after: number) => EnterFrom | null) }) {
  const ref = useRef<HTMLDivElement>(null)
  useEnterOnChange(ref, value, from)
  return <div ref={ref}>{value}</div>
}

beforeEach(() => {
  stubMatchMedia()
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  Reflect.deleteProperty(HTMLElement.prototype, 'animate')
})

describe('useEnterOnChange', () => {
  it('plays nothing on first render, nor on a render with the same value', () => {
    const { rerender } = render(<Box value={1} from={{ x: 8 }} />)
    rerender(<Box value={1} from={{ x: 9 }} />)
    expect(animate).not.toHaveBeenCalled()
  })

  it('comes from the side the function gives, and a change on the way replaces the last entrance', () => {
    const from = (before: number, after: number) => ({ y: after > before ? 10 : -10 })
    const { rerender } = render(<Box value={1} from={from} />)
    rerender(<Box value={2} from={from} />)
    rerender(<Box value={1} from={from} />)
    expect(animate.mock.calls.map(([frames]) => frames.transform)).toEqual([
      ['translate(0px, 10px)', 'none'],
      ['translate(0px, -10px)', 'none'],
    ])
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('plays nothing where the function gives null', () => {
    const { rerender } = render(<Box value={1} from={() => null} />)
    rerender(<Box value={2} from={() => null} />)
    expect(animate).not.toHaveBeenCalled()
  })

  it('only fades with reduced motion', () => {
    stubMatchMedia(['(prefers-reduced-motion: reduce)'])
    const { rerender } = render(<Box value={1} from={{ x: 8 }} />)
    rerender(<Box value={2} from={{ x: 8 }} />)
    expect(animate.mock.calls[0][0]).toEqual({ opacity: [0, 1] })
  })
})
