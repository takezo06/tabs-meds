import { describe, expect, it } from 'vitest'
import { LIMITS } from '../src/rules'
import { isSnoozeFireAtInRange, isSnoozeId } from '../src/snooze'

describe('isSnoozeFireAtInRange', () => {
  const now = 1_800_000_000_000

  it('takes both ends of the range', () => {
    expect(isSnoozeFireAtInRange(now + LIMITS.snoozeMinAheadMs, now)).toBe(true)
    expect(isSnoozeFireAtInRange(now + LIMITS.snoozeMaxAheadMs, now)).toBe(true)
  })

  it('refuses a fireAt just outside either end', () => {
    expect(isSnoozeFireAtInRange(now + LIMITS.snoozeMinAheadMs - 1, now)).toBe(false)
    expect(isSnoozeFireAtInRange(now + LIMITS.snoozeMaxAheadMs + 1, now)).toBe(false)
  })

  it('takes the app snooze of 10 minutes', () => {
    expect(isSnoozeFireAtInRange(now + 600_000, now)).toBe(true)
  })
})

describe('isSnoozeId', () => {
  it('takes a UUID in either case', () => {
    expect(isSnoozeId('3f2b8c1e-9a4d-4e7b-8c2a-1d5e6f7a8b9c')).toBe(true)
    expect(isSnoozeId('3F2B8C1E-9A4D-4E7B-8C2A-1D5E6F7A8B9C')).toBe(true)
  })

  it('refuses anything else', () => {
    expect(isSnoozeId('not-a-uuid')).toBe(false)
    expect(isSnoozeId('3f2b8c1e9a4d4e7b8c2a1d5e6f7a8b9c')).toBe(false)
    expect(isSnoozeId(' 3f2b8c1e-9a4d-4e7b-8c2a-1d5e6f7a8b9c')).toBe(false)
    expect(isSnoozeId(42)).toBe(false)
  })
})
