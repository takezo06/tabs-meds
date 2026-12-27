import { describe, expect, it } from 'vitest'
import { isPieceId, isRealDate, isSealed, isUsername, normalizeUsername } from '../src'

describe('usernames', () => {
  it('normalizes what a person types', () => {
    expect(normalizeUsername('  @Ana.Reyes ')).toBe('ana.reyes')
  })
  it.each(['ana', 'ana.reyes', 'carlo_r', 'a1b', 'a'.repeat(20)])('takes %s', (name) => {
    expect(isUsername(name)).toBe(true)
  })
  it.each(['an', 'a'.repeat(21), '1ana', '.ana', 'ana.', 'ana..r', 'ana._r', 'Ana', 'ana r', 'aña', '', null, 7])('refuses %s', (name) => {
    expect(isUsername(name)).toBe(false)
  })
})

describe('isSealed', () => {
  const iv = 'A'.repeat(16)
  const text = 'B'.repeat(22)
  it('takes the sealed shape', () => {
    expect(isSealed(`1.0.${iv}.${text}`, 100)).toBe(true)
    expect(isSealed(`1.12.${iv}.${text}`, 100)).toBe(true)
  })
  it.each([`2.0.${iv}.${text}`, `1.01.${iv}.${text}`, `1.0.${iv}A.${text}`, `1.0.${iv}.short`, `1.0.${iv}.${text}=`, `1.0.${iv}.${text}.x`, '', null])(
    'refuses %s',
    (value) => {
      expect(isSealed(value, 100)).toBe(false)
    },
  )
  it('refuses more than maxChars', () => {
    expect(isSealed(`1.0.${iv}.${text}`, 20)).toBe(false)
  })
})

describe('isPieceId and isRealDate', () => {
  it.each(['meds', 'day-2026-12-26', 'day-2028-02-29'])('takes %s', (id) => {
    expect(isPieceId(id)).toBe(true)
  })
  it.each(['day-2026-02-29', 'day-2026-13-01', 'day-2026-1-1', 'day-', 'Meds', '', null])('refuses %s', (id) => {
    expect(isPieceId(id)).toBe(false)
  })
  it('knows real dates', () => {
    expect(isRealDate('2026-02-28')).toBe(true)
    expect(isRealDate('2026-02-30')).toBe(false)
  })
})
