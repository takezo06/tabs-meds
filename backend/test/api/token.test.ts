import { describe, expect, it } from 'vitest'
import { hashToken, newToken } from '../../src/crypto/token'

describe('newToken', () => {
  it('is 32 random bytes as 43 base64url characters', () => {
    expect(newToken()).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })

  it('differs on every call', () => {
    expect(newToken()).not.toBe(newToken())
  })
})

describe('hashToken', () => {
  it('is the lowercase hex SHA-256 of the token', async () => {
    expect(await hashToken('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })
})
