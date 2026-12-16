import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SKELETON_DELAY_MS, useDelayed } from './useDelayed'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
})

afterEach(() => {
  vi.useRealTimers()
})

const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms))

describe('useDelayed', () => {
  it('waits 300 ms by default', () => {
    expect(SKELETON_DELAY_MS).toBe(300)
  })

  it('is false until active has stayed true for the delay, then true', () => {
    const { result } = renderHook(() => useDelayed(true))

    expect(result.current).toBe(false)
    advance(299)
    expect(result.current).toBe(false)
    advance(1)
    expect(result.current).toBe(true)
  })

  it('is never true while inactive, however long that lasts', () => {
    const { result } = renderHook(() => useDelayed(false))

    advance(5_000)
    expect(result.current).toBe(false)
  })

  it('goes false at once when active turns false', () => {
    const { result, rerender } = renderHook(({ active }) => useDelayed(active), { initialProps: { active: true } })
    advance(SKELETON_DELAY_MS)
    expect(result.current).toBe(true)

    rerender({ active: false })

    expect(result.current).toBe(false)
  })

  it('does not show if active turns false before the delay is up', () => {
    const { result, rerender } = renderHook(({ active }) => useDelayed(active), { initialProps: { active: true } })
    advance(299)

    rerender({ active: false })
    advance(1_000)

    expect(result.current).toBe(false)
  })

  it('starts the delay over when active turns true again', () => {
    const { result, rerender } = renderHook(({ active }) => useDelayed(active), { initialProps: { active: true } })
    advance(SKELETON_DELAY_MS)
    expect(result.current).toBe(true)
    rerender({ active: false })

    rerender({ active: true })
    expect(result.current).toBe(false)
    advance(299)
    expect(result.current).toBe(false)
    advance(1)
    expect(result.current).toBe(true)
  })

  it('never counts a wait that was cut short toward the next one', () => {
    const { result, rerender } = renderHook(({ active }) => useDelayed(active), { initialProps: { active: true } })
    advance(299)
    rerender({ active: false })
    rerender({ active: true }) // a new wait, 1 ms before the first one would have ended

    advance(1) // the first wait's end: its timer is gone, and must not show anything
    expect(result.current).toBe(false)
    advance(298)
    expect(result.current).toBe(false)
    advance(1)
    expect(result.current).toBe(true)
  })

  it('takes another delay when one is given', () => {
    const { result } = renderHook(() => useDelayed(true, 50))

    advance(49)
    expect(result.current).toBe(false)
    advance(1)
    expect(result.current).toBe(true)
  })
})
