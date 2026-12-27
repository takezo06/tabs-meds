import { act, renderHook } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { opensByRising, runViewTransition } from './viewTransition'

/**
 * A browser with view transitions (jsdom has none). Each start is recorded, and its
 * update waits until the test runs it, as a browser runs it once the old screen is
 * captured. Each transition's `ready` rejects, as a skipped transition's does; the
 * test ends it with `end` (its `finished` resolves) or `fail` (it rejects).
 */
function browserWithViewTransitions({ reducedMotion = false } = {}) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reducedMotion && query === '(prefers-reduced-motion: reduce)', media: query }))
  const updates: (() => unknown)[] = []
  const transitions: { skipTransition: () => void; end: () => void; fail: () => void }[] = []
  const start = vi.fn((update: () => unknown) => {
    updates.push(update)
    let end!: () => void
    let fail!: () => void
    const finished = new Promise<void>((resolve, reject) => {
      end = resolve
      fail = () => reject(new Error('The update failed'))
    })
    const transition = {
      ready: Promise.reject(new DOMException('Transition was skipped', 'AbortError')),
      updateCallbackDone: Promise.resolve(),
      finished,
      skipTransition: vi.fn(),
    }
    transitions.push({ skipTransition: transition.skipTransition, end, fail })
    return transition
  })
  Object.defineProperty(document, 'startViewTransition', { configurable: true, value: start })
  return { start, transitions, runUpdate: () => updates.shift()?.() }
}

const touch = () => document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
/** Lets `finished` settle and its handlers run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

afterEach(() => {
  vi.unstubAllGlobals()
  Reflect.deleteProperty(document, 'startViewTransition')
})

describe('runViewTransition', () => {
  it('runs the update at once where the browser has no view transitions, and listens for nothing', () => {
    const listen = vi.spyOn(document, 'addEventListener')
    const update = vi.fn()

    runViewTransition(update)

    expect(update).toHaveBeenCalledTimes(1)
    expect(listen).not.toHaveBeenCalled()
    listen.mockRestore()
  })

  it('runs the update at once, with no transition, when reduced motion is asked for', () => {
    const { start } = browserWithViewTransitions({ reducedMotion: true })
    const update = vi.fn()

    runViewTransition(update)

    expect(update).toHaveBeenCalledTimes(1)
    expect(start).not.toHaveBeenCalled()
  })

  it('runs the update at once, with no transition, when told to skip', () => {
    const { start } = browserWithViewTransitions()
    const update = vi.fn()

    runViewTransition(update, { skip: true })

    expect(update).toHaveBeenCalledTimes(1)
    expect(start).not.toHaveBeenCalled()
  })

  it('otherwise starts one transition, whose callback has rendered the update by the time it returns', async () => {
    const { start, runUpdate } = browserWithViewTransitions()
    // A store React reads, as the router's is.
    let value = 'old screen'
    const listeners = new Set<() => void>()
    const subscribe = (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
    const { result } = renderHook(() => useSyncExternalStore(subscribe, () => value))
    const update = vi.fn(() => {
      value = 'new screen'
      for (const listener of listeners) listener()
    })

    runViewTransition(update)

    expect(start).toHaveBeenCalledTimes(1)
    expect(update).not.toHaveBeenCalled() // the browser runs it once the old screen is captured
    act(() => {
      runUpdate()
      // Rendered when the callback returns, so the browser captures the new screen,
      // not merely by the end of act().
      expect(update).toHaveBeenCalledTimes(1)
      expect(result.current).toBe('new screen')
    })
    // The rejected `ready` (a skipped transition) is no error: Vitest fails a test on
    // an unhandled rejection, which surfaces by the next macrotask.
    await new Promise((resolve) => setTimeout(resolve, 0))
  })

  it('ends a running transition at a touch, so the tap reaches the new screen', async () => {
    const { transitions } = browserWithViewTransitions()
    runViewTransition(() => {})
    const [transition] = transitions

    touch()

    expect(transition.skipTransition).toHaveBeenCalledTimes(1)
    transition.end()
    await settle()
    touch()
    expect(transition.skipTransition).toHaveBeenCalledTimes(1) // no longer listening once it is over
  })

  it('stops listening for touches when the transition fails too', async () => {
    const { transitions } = browserWithViewTransitions()
    runViewTransition(() => {})
    const [transition] = transitions

    transition.fail()
    await settle()
    touch()

    expect(transition.skipTransition).not.toHaveBeenCalled()
  })
})

describe('opensByRising', () => {
  it('is false for a screen that slides in, and true again for the next one that does not', () => {
    browserWithViewTransitions()

    runViewTransition(() => {}, { kind: 'forward' })
    expect(opensByRising()).toBe(false)
    runViewTransition(() => {}, { kind: 'tab' })
    expect(opensByRising()).toBe(true)
    runViewTransition(() => {}, { kind: 'back' })
    expect(opensByRising()).toBe(false)
  })

  it('is false when the browser has already animated the change', () => {
    browserWithViewTransitions()

    runViewTransition(() => {}, { skip: true, kind: 'back' })

    expect(opensByRising()).toBe(false)
  })

  it('is true where the browser has no view transitions: nothing slides there', () => {
    runViewTransition(() => {}, { kind: 'forward' })

    expect(opensByRising()).toBe(true)
  })
})
