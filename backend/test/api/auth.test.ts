import { env, SELF } from 'cloudflare:test'
import type { ApiError } from '@tabs-meds/shared'
import { describe, expect, it } from 'vitest'
import { register } from '../helpers/register'

// PUT /v1/devices/:id/subscription is the protected route used here. Task C2 gives it a real body;
// these tests assert the auth outcomes only.
function putSubscription(id: string, authorization?: string): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (authorization !== undefined) headers.authorization = authorization
  return SELF.fetch(`https://api.test/v1/devices/${id}/subscription`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/new', keys: { p256dh: 'P', auth: 'A' } } }),
  })
}

const bearer = (token: string) => `Bearer ${token}`

async function expectError(res: Response, status: number, code: string): Promise<void> {
  expect(res.status).toBe(status)
  const body = (await res.json()) as ApiError
  expect(body.error.code).toBe(code)
  expect(typeof body.error.message).toBe('string')
}

describe('token auth', () => {
  it('a valid token for its own device passes', async () => {
    const { deviceId, token } = await register()
    expect((await putSubscription(deviceId, bearer(token))).status).toBe(204)
  })

  it('no token -> 401 unauthorized', async () => {
    const { deviceId } = await register()
    await expectError(await putSubscription(deviceId), 401, 'unauthorized')
  })

  it('no token and an unknown device id is still 401', async () => {
    await expectError(await putSubscription(crypto.randomUUID()), 401, 'unauthorized')
  })

  it.each([
    ['a non-Bearer scheme', 'Basic dXNlcjpwYXNz'],
    ['a Bearer header with no token', 'Bearer '],
    ['a bare token with no scheme', 'A'.repeat(43)],
    ['a token with extra parts', 'Bearer abc def'],
    ['a token with characters outside base64url', 'Bearer abc$%^'],
  ])('%s -> 401 unauthorized', async (_label, header) => {
    const { deviceId } = await register()
    await expectError(await putSubscription(deviceId, header), 401, 'unauthorized')
  })

  it('a valid token for a different device id -> 404 not_found', async () => {
    const mine = await register()
    const theirs = await register()
    await expectError(await putSubscription(theirs.deviceId, bearer(mine.token)), 404, 'not_found')
  })

  it('a wrong token for an existing device -> 404 not_found', async () => {
    const { deviceId } = await register()
    await expectError(await putSubscription(deviceId, bearer('A'.repeat(43))), 404, 'not_found')
  })

  it('an unknown device id -> 404 not_found', async () => {
    const { token } = await register()
    await expectError(await putSubscription(crypto.randomUUID(), bearer(token)), 404, 'not_found')
  })

  it('the old token stops working once the endpoint is registered again', async () => {
    const endpoint = 'https://fcm.googleapis.com/fcm/send/same'
    const first = await register({ endpoint })
    const second = await register({ endpoint })
    await expectError(await putSubscription(first.deviceId, bearer(first.token)), 404, 'not_found')
    expect((await putSubscription(second.deviceId, bearer(second.token))).status).toBe(204)
  })

  it('an authenticated call refreshes last_seen_at; a rejected one does not', async () => {
    const { deviceId, token } = await register()
    await env.DB.prepare('UPDATE devices SET last_seen_at = 0 WHERE id = ?').bind(deviceId).run()
    await putSubscription(deviceId, bearer('A'.repeat(43)))
    await putSubscription(deviceId)
    const untouched = await env.DB.prepare('SELECT last_seen_at FROM devices WHERE id = ?').bind(deviceId).first<{ last_seen_at: number }>()
    expect(untouched?.last_seen_at).toBe(0)

    const before = Date.now()
    await putSubscription(deviceId, bearer(token))
    const touched = await env.DB.prepare('SELECT last_seen_at FROM devices WHERE id = ?').bind(deviceId).first<{ last_seen_at: number }>()
    expect(touched?.last_seen_at).toBeGreaterThanOrEqual(before)
  })
})

describe('CORS', () => {
  const preflight = (origin: string) =>
    SELF.fetch('https://api.test/v1/devices', {
      method: 'OPTIONS',
      headers: { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type' },
    })

  it('allows APP_ORIGIN and no other origin', async () => {
    expect(env.APP_ORIGIN).toBe('http://localhost:5173')

    const allowed = await preflight('http://localhost:5173')
    expect(allowed.status).toBe(204)
    expect(allowed.headers.get('access-control-allow-origin')).toBe('http://localhost:5173')
    expect(allowed.headers.get('access-control-allow-headers')?.toLowerCase()).toContain('authorization')
    expect(allowed.headers.get('access-control-allow-methods')).toContain('PUT')
    expect(allowed.headers.get('vary')).toContain('Origin')

    const denied = await preflight('https://evil.example')
    expect(denied.headers.get('access-control-allow-origin')).toBeNull()
  })

  it('does not echo a look-alike of the allowed origin', async () => {
    for (const origin of ['http://localhost:5173.evil.example', 'http://localhost:5174', 'https://localhost:5173', 'null']) {
      expect((await preflight(origin)).headers.get('access-control-allow-origin')).toBeNull()
    }
  })

  it('adds the CORS header to real responses, including errors', async () => {
    const ok = await SELF.fetch('https://api.test/v1/health', { headers: { origin: 'http://localhost:5173' } })
    expect(ok.headers.get('access-control-allow-origin')).toBe('http://localhost:5173')

    const unauthorized = await SELF.fetch('https://api.test/v1/devices/x/subscription', {
      method: 'PUT',
      headers: { origin: 'http://localhost:5173' },
    })
    expect(unauthorized.status).toBe(401)
    expect(unauthorized.headers.get('access-control-allow-origin')).toBe('http://localhost:5173')

    const evil = await SELF.fetch('https://api.test/v1/health', { headers: { origin: 'https://evil.example' } })
    expect(evil.headers.get('access-control-allow-origin')).toBeNull()
  })
})

describe('unknown routes', () => {
  it('answer with the JSON error body', async () => {
    await expectError(await SELF.fetch('https://api.test/v1/nope'), 404, 'not_found')
  })
})
