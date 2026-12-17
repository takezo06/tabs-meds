import { describe, expect, it } from 'vitest'
import { errorKind } from '../src/errors'

describe('errorKind', () => {
  it('names an Error by its name, never its message', () => {
    expect(errorKind(new TypeError('secret med name'))).toBe('TypeError')
  })

  it('names an error with a custom name, as a DOMException has', () => {
    expect(errorKind(Object.assign(new Error('quota'), { name: 'QuotaExceededError' }))).toBe('QuotaExceededError')
  })

  it('reads a string name from a plain object', () => {
    expect(errorKind({ name: 'AbortError' })).toBe('AbortError')
  })

  it('falls back to typeof when there is no string name', () => {
    expect(errorKind('boom')).toBe('string')
    expect(errorKind(42)).toBe('number')
    expect(errorKind(null)).toBe('object')
    expect(errorKind(undefined)).toBe('undefined')
    expect(errorKind({ name: 7 })).toBe('object')
  })
})
