import { describe, expect, it } from 'vitest'
import { fromBase64Url, toBase64Url } from '../src/encoding'

describe('base64url', () => {
  it('encodes without padding and with the URL-safe alphabet', () => {
    expect(toBase64Url(new Uint8Array([0xfb, 0xff, 0xbf]))).toBe('-_-_')
    expect(toBase64Url(new Uint8Array([1]))).toBe('AQ')
    expect(toBase64Url(new Uint8Array([1, 2]))).toBe('AQI')
  })

  it('takes an ArrayBuffer as well as a Uint8Array', () => {
    expect(toBase64Url(new Uint8Array([1, 2, 3]).buffer)).toBe('AQID')
  })

  it('decodes unpadded input of every length', () => {
    expect(Array.from(fromBase64Url('AQ'))).toEqual([1])
    expect(Array.from(fromBase64Url('AQI'))).toEqual([1, 2])
    expect(Array.from(fromBase64Url('AQID'))).toEqual([1, 2, 3])
    expect(Array.from(fromBase64Url('-_-_'))).toEqual([0xfb, 0xff, 0xbf])
  })

  it('round-trips 65 bytes, the size of a VAPID public key', () => {
    const bytes = Uint8Array.from({ length: 65 }, (_, i) => (i * 37 + 11) % 256)
    expect(Array.from(fromBase64Url(toBase64Url(bytes)))).toEqual(Array.from(bytes))
  })

  it('decodes into a Uint8Array backed by a plain ArrayBuffer', () => {
    expect(fromBase64Url('AQID').buffer).toBeInstanceOf(ArrayBuffer)
  })
})
