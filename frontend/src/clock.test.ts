import { act, render, renderHook } from '@testing-library/react'
import { createElement, useEffect, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deviceTimeZone, NowProvider, nowForEvent, useNow } from './clock'

const START = Date.parse('2026-12-05T08:00:00+08:00')

/** Records, after every render, the time it rendered with: as a screen's start-up check would act on it. */
function TimeRecorder({ seen }: { seen: number[] }) {
  const now = useNow()
  useEffect(() => {
    seen.push(now)
  })
  return null
}

describe('useNow', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: START })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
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

  it('gives every component the same time, from one shared timer and one visibility listener', () => {
    const addListener = vi.spyOn(document, 'addEventListener')
    const removeListener = vi.spyOn(document, 'removeEventListener')
    const visibilityCalls = (spy: typeof addListener) =>
      spy.mock.calls.filter(([type]) => type === 'visibilitychange').length

    const first = renderHook(() => useNow())
    vi.setSystemTime(START + 10_000) // a later screen mounts between two ticks
    const second = renderHook(() => useNow())

    expect(second.result.current).toBe(first.result.current)
    expect(vi.getTimerCount()).toBe(1)
    expect(visibilityCalls(addListener)).toBe(1)

    act(() => vi.advanceTimersByTime(30_000))
    expect(first.result.current).toBe(START + 40_000)
    expect(second.result.current).toBe(first.result.current)

    first.unmount()
    expect(vi.getTimerCount()).toBe(1) // still running for the second
    second.unmount()
    expect(vi.getTimerCount()).toBe(0)
    expect(visibilityCalls(removeListener)).toBe(1)
  })

  it('reads the clock afresh when it starts again', () => {
    renderHook(() => useNow()).unmount()
    vi.setSystemTime(START + 5 * 60_000) // nothing on screen read the time meanwhile

    const { result } = renderHook(() => useNow())

    expect(result.current).toBe(START + 5 * 60_000)
  })

  it('gives the first render and its mount effects the current time after a restart', () => {
    renderHook(() => useNow()).unmount() // the clock read START, then stopped
    const later = START + 2 * 60 * 60_000
    vi.setSystemTime(later) // two hours on, with nothing showing the time

    const seen: number[] = []
    render(createElement(TimeRecorder, { seen }))

    expect(seen).toEqual([later]) // never the stale START, not even for one render
  })

  it('gives the first render the current time when a test fakes another day', () => {
    const tomorrow = START + 24 * 60 * 60_000
    vi.useFakeTimers({ now: tomorrow }) // while the shared reading still holds an earlier test's time

    const seen: number[] = []
    render(createElement(TimeRecorder, { seen }))

    expect(seen).toEqual([tomorrow])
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

describe('nowForEvent', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: START })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('is the time when it is called, even long after the last render (a late Undo)', () => {
    const { result } = renderHook(() => useNow())
    vi.setSystemTime(START + 2 * 60 * 60_000) // two hours on, with no tick delivered yet

    expect(result.current).toBe(START)
    expect(nowForEvent()).toBe(START + 2 * 60 * 60_000)
  })

  it('is the time a mounted NowProvider gives, and the real time again once it unmounts', () => {
    const fixed = START - 5 * 60 * 60_000
    const { unmount } = render(createElement(NowProvider, { value: fixed }))

    expect(nowForEvent()).toBe(fixed)

    unmount()
    expect(nowForEvent()).toBe(START)
  })

  it('follows a NowProvider whose value changes', () => {
    const { rerender } = render(createElement(NowProvider, { value: START + 1 }))
    rerender(createElement(NowProvider, { value: START + 2 }))

    expect(nowForEvent()).toBe(START + 2)
  })
})

describe('deviceTimeZone', () => {
  it("is the zone the device is set to (tests pin Asia/Manila)", () => {
    expect(deviceTimeZone()).toBe('Asia/Manila')
  })
})
