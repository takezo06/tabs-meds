import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Settings } from '../../domain/types'
import { followStoredTheme, storedTheme, THEME_RETRY_MS, THEME_WAIT_MS, type ThemeSource } from './startTheme'

type Theme = Settings['theme']
type Observer = Parameters<ThemeSource['subscribe']>[0]

/** A stand-in for liveQuery: each watch() is one subscription the test can drive. */
function fakeSource() {
  const subscriptions: { observer: Observer; closed: boolean }[] = []
  const watch = (): ThemeSource => ({
    subscribe(observer) {
      const subscription = { observer, closed: false }
      subscriptions.push(subscription)
      return {
        unsubscribe: () => {
          subscription.closed = true
        },
      }
    },
  })
  const open = () => subscriptions.filter((subscription) => !subscription.closed)
  return { watch, subscriptions, open }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('storedTheme', () => {
  it('is the stored theme when it can be read', async () => {
    expect(await storedTheme(() => Promise.resolve('dark'))).toBe('dark')
  })

  it('is System when the read fails', async () => {
    expect(await storedTheme(() => Promise.reject(new Error('UnknownError')))).toBe('system')
  })

  it('is System after a second when the read never answers, so the app still starts', async () => {
    vi.useFakeTimers()
    let theme: Theme | undefined
    void storedTheme(() => new Promise<Theme>(() => {})).then((result) => {
      theme = result
    })

    await vi.advanceTimersByTimeAsync(THEME_WAIT_MS - 1)
    expect(theme).toBeUndefined()

    await vi.advanceTimersByTimeAsync(1)
    expect(theme).toBe('system')
  })
})

describe('followStoredTheme', () => {
  it('applies only a change of the stored theme', () => {
    const source = fakeSource()
    const apply = vi.fn<(theme: Theme) => void>()
    followStoredTheme('dark', source.watch, apply)

    source.open()[0].observer.next('dark')
    expect(apply).not.toHaveBeenCalled()

    source.open()[0].observer.next('light')
    expect(apply).toHaveBeenCalledExactlyOnceWith('light')
  })

  it('logs the kind of a failure and follows again a moment later, once per failure', () => {
    vi.useFakeTimers()
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const source = fakeSource()
    const apply = vi.fn<(theme: Theme) => void>()
    const stop = followStoredTheme('system', source.watch, apply)

    source.subscriptions[0].observer.error(new DOMException('gone', 'InvalidStateError'))

    expect(logged).toHaveBeenCalledExactlyOnceWith('Following the theme failed:', 'InvalidStateError')
    vi.advanceTimersByTime(THEME_RETRY_MS - 1)
    expect(source.subscriptions).toHaveLength(1) // no tight loop
    vi.advanceTimersByTime(1)
    expect(source.subscriptions).toHaveLength(2)
    vi.advanceTimersByTime(10 * THEME_RETRY_MS)
    expect(source.subscriptions).toHaveLength(2) // one failure, one new subscription

    source.subscriptions[1].observer.next('dark')
    expect(apply).toHaveBeenCalledExactlyOnceWith('dark')

    stop()
    expect(source.subscriptions[1].closed).toBe(true) // the one after the failure; the failed one ended itself
  })

  it('stops for good, even while waiting to follow again', () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const source = fakeSource()
    const stop = followStoredTheme('system', source.watch, () => {})
    source.subscriptions[0].observer.error(new Error('AbortError'))

    stop()
    vi.advanceTimersByTime(10 * THEME_RETRY_MS)

    expect(source.subscriptions).toHaveLength(1)
  })
})
