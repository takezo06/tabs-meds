// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { newRecoveryCode, normalizeRecoveryCode } from './recoveryCode'

const CODE = 'K7QXM-2RT9V-HN4WC-8YBDE-01PGJ'

describe('newRecoveryCode', () => {
  it('makes 1,000 well-formed codes, all different, that use the whole alphabet', () => {
    const codes = Array.from({ length: 1000 }, newRecoveryCode)
    for (const code of codes) {
      expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}(-[0-9A-HJKMNP-TV-Z]{5}){4}$/)
      expect(normalizeRecoveryCode(code)).toBe(code)
    }
    expect(new Set(codes).size).toBe(1000)
    expect(new Set(codes.join('').replace(/-/g, '')).size).toBe(32)
  })
})

describe('normalizeRecoveryCode', () => {
  it.each([
    ['lowercase', CODE.toLowerCase()],
    ['spaces for dashes', ` ${CODE.replace(/-/g, ' ')}\n`],
    ['no separators', CODE.replace(/-/g, '')],
    ['long dashes', CODE.replace(/-/g, '\u2013')],
    ['o for 0, i for 1', 'k7qxm-2rt9v-hn4wc-8ybde-oipgj'],
    ['O for 0, l for 1', 'K7QXM-2RT9V-HN4WC-8YBDE-OlPGJ'],
    ['L for 1', 'K7QXM-2RT9V-HN4WC-8YBDE-0LPGJ'],
  ])('accepts %s', (_, typed) => {
    expect(normalizeRecoveryCode(typed)).toBe(CODE)
  })

  it.each([
    ['nothing', ''],
    ['one symbol short', CODE.slice(0, -1)],
    ['one symbol long', `${CODE}2`],
    ['a U, which is not in the alphabet', CODE.replace('K', 'U')],
    ['punctuation', CODE.replace('K', '!')],
  ])('refuses %s', (_, typed) => {
    expect(normalizeRecoveryCode(typed)).toBeNull()
  })
})
