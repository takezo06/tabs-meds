import { act, renderHook } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deviceTimeZone, NowProvider, useNow } from './clock'

const START = Date.parse('2026-12-05T08:00:00+08:00')

describe('useNow', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: START })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('starts at the current time and advances every 30 seconds', () => {
    const { result } = renderHook(() => useNow())
    expect(result.current).toBe(START)

    act(() => vi.advanceTimersByTime(29_999))
    expect(result.current).toBe(START)

    act(() => vi.advanceTimersByTime(1))
    expect(result.current).toBe(START + 30_000)

    act(() => vi.advanceTimersByTime(30_000))
    expect(result.current).toBe(START + 60_000)
  })

  it('catches up as soon as the page is visible again', () => {
    const { result } = renderHook(() => useNow())
    vi.setSystemTime(START + 5 * 60_000) // the phone slept; no timer ran

    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })

    expect(result.current).toBe(START + 5 * 60_000)
  })

  it('does not tick when the page is hidden', () => {
    const { result } = renderHook(() => useNow())
    vi.setSystemTime(START + 5 * 60_000)
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })

    try {
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'))
      })
      expect(result.current).toBe(START)
    } finally {
      // Drop the override so the prototype's getter ('visible') shows through again.
      Reflect.deleteProperty(document, 'visibilityState')
    }
  })

  it('stops its timer when unmounted', () => {
    const { unmount } = renderHook(() => useNow())
    expect(vi.getTimerCount()).toBe(1)

    unmount()

    expect(vi.getTimerCount()).toBe(0)
  })

  it('holds the time a NowProvider gives, without ticking', () => {
    const fixed = START + 123
    const wrapper = ({ children }: { children: ReactNode }) => createElement(NowProvider, { value: fixed }, children)
    const { result } = renderHook(() => useNow(), { wrapper })

    act(() => vi.advanceTimersByTime(60_000))

    expect(result.current).toBe(fixed)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('deviceTimeZone', () => {
  it("is the zone the device is set to (tests pin Asia/Manila)", () => {
    expect(deviceTimeZone()).toBe('Asia/Manila')
  })
})
