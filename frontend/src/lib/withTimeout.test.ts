import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { withTimeout } from './withTimeout'

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('withTimeout', () => {
  it('gives the answer when it comes in time, and clears its timer', async () => {
    const result = withTimeout(Promise.resolve('dark'), 1000, 'system')
    await expect(result).resolves.toBe('dark')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('gives the fallback when the answer is late', async () => {
    const result = withTimeout(new Promise<string>(() => {}), 1000, 'system')
    await vi.advanceTimersByTimeAsync(999)
    let settled = false
    void result.then(() => {
      settled = true
    })
    await Promise.resolve()
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await expect(result).resolves.toBe('system')
  })

  it('passes a rejection on, and clears its timer', async () => {
    const failure = new Error('blocked')
    await expect(withTimeout(Promise.reject(failure), 1000, null)).rejects.toBe(failure)
    expect(vi.getTimerCount()).toBe(0)
  })
})
