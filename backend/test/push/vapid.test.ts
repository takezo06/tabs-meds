import { describe, expect, it } from 'vitest'
import { fromBase64Url, toBase64Url } from '@tabs-meds/shared'
import { createVapidJwt, importVapidKeys, JwtCache, vapidAuthHeader } from '../../src/push/vapid'
import { testVapid } from '../helpers/keys'

describe('VAPID JWT', () => {
  it('has ES256 header and the spec claims', async () => {
    const { keys } = await testVapid()
    const now = Date.UTC(2026, 11, 5, 0, 0)
    const [h, p] = (await createVapidJwt('https://fcm.googleapis.com', keys, now)).split('.')
    expect(JSON.parse(new TextDecoder().decode(fromBase64Url(h)))).toEqual({ typ: 'JWT', alg: 'ES256' })
    expect(JSON.parse(new TextDecoder().decode(fromBase64Url(p)))).toEqual({
      aud: 'https://fcm.googleapis.com', exp: now / 1000 + 12 * 3600, sub: 'https://tabsmeds.app' })
  })

  it('signature verifies with the public key', async () => {
    const { pair, keys } = await testVapid()
    const jwt = await createVapidJwt('https://web.push.apple.com', keys, Date.now())
    const [h, p, s] = jwt.split('.')
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pair.publicKey,
      fromBase64Url(s), new TextEncoder().encode(`${h}.${p}`))
    expect(ok).toBe(true)
  })

  it('floors fractional seconds when computing exp', async () => {
    const { keys } = await testVapid()
    const now = Date.UTC(2026, 11, 5, 0, 0) + 999
    const [, p] = (await createVapidJwt('https://a.example', keys, now)).split('.')
    expect(JSON.parse(new TextDecoder().decode(fromBase64Url(p))).exp).toBe(Math.floor(now / 1000) + 43200)
  })
})

describe('importVapidKeys', () => {
  it('keeps the public key and imports a non-extractable signing key', async () => {
    const { pair, publicKey, privateJwk } = await testVapid()
    const keys = await importVapidKeys(publicKey, privateJwk)
    expect(keys.publicKey).toBe(publicKey)
    expect(keys.publicKey).toBe(toBase64Url((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer))
    expect(keys.privateKey.extractable).toBe(false)
    expect(keys.privateKey.usages).toEqual(['sign'])
  })

  it('refuses a public key that is not the half of the private key, by error name only', async () => {
    const { privateJwk } = await testVapid()
    const other = (await testVapid()).publicKey
    await expect(importVapidKeys(other, privateJwk)).rejects.toMatchObject({ name: 'VapidConfigError', message: '' })
  })

  it('refuses an empty public key', async () => {
    const { privateJwk } = await testVapid()
    await expect(importVapidKeys('', privateJwk)).rejects.toMatchObject({ name: 'VapidConfigError' })
  })

})

describe('JwtCache', () => {
  it('signs once per audience', async () => {
    const { keys } = await testVapid()
    const cache = new JwtCache(keys, Date.now())
    expect(await cache.get('https://a.example')).toBe(await cache.get('https://a.example'))
  })

  it('signs once for concurrent callers of one audience', async () => {
    const { keys } = await testVapid()
    const cache = new JwtCache(keys, Date.now())
    const [x, y] = await Promise.all([cache.get('https://a.example'), cache.get('https://a.example')])
    // ECDSA signatures are randomized, so equal tokens mean a single signing.
    expect(x).toBe(y)
  })

  it('keeps separate tokens for separate audiences', async () => {
    const { keys } = await testVapid()
    const cache = new JwtCache(keys, Date.now())
    expect(await cache.get('https://a.example')).not.toBe(await cache.get('https://b.example'))
  })
})

describe('vapidAuthHeader', () => {
  it('formats t and k', () => {
    expect(vapidAuthHeader('J', 'K')).toBe('vapid t=J, k=K')
  })
})
