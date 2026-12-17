import { afterEach, describe, expect, it, vi } from 'vitest'
import { haptic } from './haptics'

const original = Object.getOwnPropertyDescriptor(navigator, 'vibrate')

function setVibrate(value: unknown) {
  Object.defineProperty(navigator, 'vibrate', { value, configurable: true, writable: true })
}

afterEach(() => {
  if (original) Object.defineProperty(navigator, 'vibrate', original)
  else delete (navigator as { vibrate?: unknown }).vibrate
})

describe('haptic', () => {
  it('gives a single short tick for a take', () => {
    const vibrate = vi.fn(() => true)
    setVibrate(vibrate)

    haptic('take')

    expect(vibrate).toHaveBeenCalledExactlyOnceWith(10)
  })

  it('gives a soft double pulse when the day is done', () => {
    const vibrate = vi.fn(() => true)
    setVibrate(vibrate)

    haptic('done')

    expect(vibrate).toHaveBeenCalledExactlyOnceWith([12, 60, 12])
  })

  it('does nothing where the browser has no vibration (iPhone)', () => {
    setVibrate(undefined)

    expect(() => haptic('take')).not.toThrow()
  })

  it('never throws when vibration itself fails', () => {
    setVibrate(() => {
      throw new Error('blocked')
    })

    expect(() => haptic('done')).not.toThrow()
  })
})
