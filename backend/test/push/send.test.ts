import { describe, expect, it } from 'vitest'
import { fromBase64Url } from '../../src/push/base64url'
import { sendPing, type FetchFn } from '../../src/push/send'
import { testVapid } from '../helpers/keys'

function recorder(status: number | 'throw') {
  const calls: { url: string; init: RequestInit }[] = []
  const fn: FetchFn = async (url, init) => {
    calls.push({ url, init })
    if (status === 'throw') throw new Error('net')
    return new Response(null, { status })
  }
  return { calls, fn }
}

describe('sendPing', () => {
  it('POSTs an empty body with TTL 3600, Urgency high and a vapid header', async () => {
    const { jwts } = await testVapid()
    const r = recorder(201)
    expect(await sendPing('https://fcm.googleapis.com/fcm/send/abc', jwts, 'PUB', r.fn)).toBe('ok')
    expect(r.calls).toHaveLength(1)
    const { url, init } = r.calls[0]
    expect(url).toBe('https://fcm.googleapis.com/fcm/send/abc')
    expect(init.method).toBe('POST')
    const h = new Headers(init.headers)
    expect(h.get('TTL')).toBe('3600')
    expect(h.get('Urgency')).toBe('high')
    expect(h.get('Authorization')).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=PUB$/)
    expect(init.body ?? null).toBeNull()
  })

  it('signs for the endpoint origin', async () => {
    const { jwts } = await testVapid()
    const r = recorder(201)
    await sendPing('https://fcm.googleapis.com/fcm/send/abc', jwts, 'PUB', r.fn)
    const auth = new Headers(r.calls[0].init.headers).get('Authorization') ?? ''
    const jwt = /^vapid t=([^,]+), k=/.exec(auth)?.[1] ?? ''
    const claims = JSON.parse(new TextDecoder().decode(fromBase64Url(jwt.split('.')[1])))
    expect(claims.aud).toBe('https://fcm.googleapis.com')
  })

  it('reuses one cached token for two endpoints on the same origin', async () => {
    const { jwts } = await testVapid()
    const r = recorder(201)
    await sendPing('https://fcm.googleapis.com/fcm/send/one', jwts, 'PUB', r.fn)
    await sendPing('https://fcm.googleapis.com/fcm/send/two', jwts, 'PUB', r.fn)
    const auth = (i: number) => new Headers(r.calls[i].init.headers).get('Authorization')
    expect(auth(0)).toBe(auth(1))
  })

  it.each([
    [200, 'ok'], [201, 'ok'], [202, 'ok'], [204, 'ok'],
    [404, 'gone'], [410, 'gone'],
    [429, 'retry'], [500, 'retry'], [503, 'retry'], [400, 'retry'], [401, 'retry'], [403, 'retry'], [413, 'retry'],
  ] as const)('status %i is %s', async (status, expected) => {
    const { jwts } = await testVapid()
    expect(await sendPing('https://x.example/1', jwts, 'PUB', recorder(status).fn)).toBe(expected)
  })

  it('classifies by status even when the response carries a body', async () => {
    const { jwts } = await testVapid()
    const withBody = (status: number): FetchFn => async () => new Response('push service detail', { status })
    expect(await sendPing('https://x.example/1', jwts, 'PUB', withBody(201))).toBe('ok')
    expect(await sendPing('https://x.example/1', jwts, 'PUB', withBody(410))).toBe('gone')
    expect(await sendPing('https://x.example/1', jwts, 'PUB', withBody(500))).toBe('retry')
  })

  it('a network error is retry', async () => {
    const { jwts } = await testVapid()
    expect(await sendPing('https://x.example/1', jwts, 'PUB', recorder('throw').fn)).toBe('retry')
  })

  it('an unparseable endpoint is retry and sends nothing', async () => {
    const { jwts } = await testVapid()
    const r = recorder(201)
    expect(await sendPing('not a url', jwts, 'PUB', r.fn)).toBe('retry')
    expect(r.calls).toHaveLength(0)
  })
})
