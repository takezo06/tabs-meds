import { env, SELF } from 'cloudflare:test'
import type { ApiError, VapidKeyResponse } from '@tabs-meds/shared'
import { beforeEach, describe, expect, it } from 'vitest'
import { app } from '../../src/app'
import { register } from '../helpers/register'

type Sub = { endpoint: string; keys: { p256dh: string; auth: string }; expirationTime?: number | null }

const sub = (endpoint: string, p256dh = 'P2', auth = 'A2'): Sub => ({ endpoint, keys: { p256dh, auth } })

function putSubscription(id: string, token: string, body: unknown): Promise<Response> {
  return SELF.fetch(`https://api.test/v1/devices/${id}/subscription`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

function deleteDevice(id: string, token?: string): Promise<Response> {
  return SELF.fetch(`https://api.test/v1/devices/${id}`, {
    method: 'DELETE',
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })
}

const addSnooze = (id: string, deviceId: string) =>
  env.DB.prepare('INSERT INTO snoozes (id, device_id, fire_at) VALUES (?, ?, ?)').bind(id, deviceId, Date.now() + 600_000).run()

const deviceRow = (id: string) =>
  env.DB.prepare('SELECT * FROM devices WHERE id = ?').bind(id).first<Record<string, unknown>>()

const snoozeIds = async () =>
  (await env.DB.prepare('SELECT id FROM snoozes ORDER BY id').all<{ id: string }>()).results.map((r) => r.id)

async function expectError(res: Response, status: number, code: string): Promise<void> {
  expect(res.status).toBe(status)
  expect(((await res.json()) as ApiError).error.code).toBe(code)
}

// D1 state carries over between the tests of one file, so start each test from empty tables.
beforeEach(async () => {
  await env.DB.batch([env.DB.prepare('DELETE FROM snoozes'), env.DB.prepare('DELETE FROM devices')])
})

describe('PUT /v1/devices/:id/subscription', () => {
  it('replaces endpoint and keys, returns 204', async () => {
    const { deviceId, token } = await register({ timeZone: 'Europe/Berlin' })
    const before = Date.now()
    const res = await putSubscription(deviceId, token, { subscription: sub('https://fcm.googleapis.com/fcm/send/rotated', 'P2', 'A2') })
    expect(res.status).toBe(204)
    expect(await res.text()).toBe('')

    expect(await deviceRow(deviceId)).toMatchObject({
      endpoint: 'https://fcm.googleapis.com/fcm/send/rotated',
      p256dh: 'P2',
      auth: 'A2',
      time_zone: 'Europe/Berlin',
      rules_json: '[]',
      rules_revision: 0,
      failure_count: 0,
    })
    expect((await deviceRow(deviceId))?.last_seen_at).toBeGreaterThanOrEqual(before)
  })

  it('resets failure_count, since the failures belonged to the old endpoint', async () => {
    const { deviceId, token } = await register()
    await env.DB.prepare('UPDATE devices SET failure_count = 7 WHERE id = ?').bind(deviceId).run()
    expect((await deviceRow(deviceId))?.failure_count).toBe(7)

    const res = await putSubscription(deviceId, token, { subscription: sub('https://fcm.googleapis.com/fcm/send/rotated') })

    expect(res.status).toBe(204)
    expect((await deviceRow(deviceId))?.failure_count).toBe(0)
  })

  it('keeps the same token and device id', async () => {
    const { deviceId, token } = await register()
    await putSubscription(deviceId, token, { subscription: sub('https://fcm.googleapis.com/fcm/send/rotated') })
    expect((await putSubscription(deviceId, token, { subscription: sub('https://fcm.googleapis.com/fcm/send/again') })).status).toBe(204)
  })

  it('accepts the expirationTime a browser always sends, and drops it', async () => {
    const { deviceId, token } = await register()
    const res = await putSubscription(deviceId, token, { subscription: { ...sub('https://fcm.googleapis.com/fcm/send/rotated'), expirationTime: null } })
    expect(res.status).toBe(204)
    expect((await deviceRow(deviceId))?.endpoint).toBe('https://fcm.googleapis.com/fcm/send/rotated')
  })

  it("with the phone's own endpoint, only the keys change and its snoozes stay", async () => {
    const { deviceId, token, endpoint } = await register()
    await addSnooze('s-own', deviceId)
    expect((await putSubscription(deviceId, token, { subscription: sub(endpoint, 'P3', 'A3') })).status).toBe(204)
    expect(await deviceRow(deviceId)).toMatchObject({ endpoint, p256dh: 'P3', auth: 'A3' })
    expect(await snoozeIds()).toEqual(['s-own'])
  })

  it('an endpoint another phone holds: that phone and its snoozes are deleted, this phone gets the endpoint', async () => {
    const mine = await register()
    const holder = await register({ endpoint: 'https://fcm.googleapis.com/fcm/send/taken' })
    const bystander = await register()
    await addSnooze('s-mine', mine.deviceId)
    await addSnooze('s-holder', holder.deviceId)
    await addSnooze('s-bystander', bystander.deviceId)

    const res = await putSubscription(mine.deviceId, mine.token, { subscription: sub('https://fcm.googleapis.com/fcm/send/taken', 'P9', 'A9') })

    expect(res.status).toBe(204)
    expect(await deviceRow(holder.deviceId)).toBeNull()
    expect(await deviceRow(mine.deviceId)).toMatchObject({ endpoint: 'https://fcm.googleapis.com/fcm/send/taken', p256dh: 'P9', auth: 'A9' })
    expect(await deviceRow(bystander.deviceId)).not.toBeNull()
    expect(await snoozeIds()).toEqual(['s-bystander', 's-mine'])
    const { results } = await env.DB.prepare('SELECT id FROM devices').all()
    expect(results).toHaveLength(2)
  })

  it('the deleted holder can no longer authenticate', async () => {
    const mine = await register()
    const holder = await register({ endpoint: 'https://fcm.googleapis.com/fcm/send/taken' })
    await putSubscription(mine.deviceId, mine.token, { subscription: sub('https://fcm.googleapis.com/fcm/send/taken') })
    await expectError(await putSubscription(holder.deviceId, holder.token, { subscription: sub('https://fcm.googleapis.com/fcm/send/x') }), 404, 'not_found')
  })

  it.each<[string, unknown]>([
    ['a missing subscription', {}],
    ['an empty object', { subscription: {} }],
    ['a non-https endpoint', { subscription: sub('http://x.example/1') }],
    ['an endpoint that is not a URL', { subscription: sub('not a url') }],
    ['missing keys', { subscription: { endpoint: 'https://x.example/1' } }],
    ['an empty auth key', { subscription: sub('https://x.example/1', 'P', '') }],
    ['a non-numeric expirationTime', { subscription: { ...sub('https://x.example/1'), expirationTime: 'soon' } }],
    ['an unknown top-level field', { subscription: sub('https://x.example/1'), medName: 'Metformin' }],
    ['an unknown field inside subscription', { subscription: { ...sub('https://x.example/1'), medName: 'Metformin' } }],
    ['an unknown field inside keys', { subscription: { endpoint: 'https://x.example/1', keys: { p256dh: 'P', auth: 'A', medName: 'Metformin' } } }],
    ['a body that is not an object', []],
    ['malformed JSON', '{"subscription":'],
    ['an empty body', ''],
  ])('rejects %s with 400 invalid_body and changes nothing', async (_label, body) => {
    const { deviceId, token, endpoint } = await register()
    await expectError(await putSubscription(deviceId, token, body), 400, 'invalid_body')
    expect(await deviceRow(deviceId)).toMatchObject({ endpoint, p256dh: 'P', auth: 'A' })
  })

  it("another phone's token gets 404 and changes nothing", async () => {
    const mine = await register()
    const theirs = await register()
    await expectError(await putSubscription(theirs.deviceId, mine.token, { subscription: sub('https://fcm.googleapis.com/fcm/send/hijack') }), 404, 'not_found')
    expect(await deviceRow(theirs.deviceId)).toMatchObject({ endpoint: theirs.endpoint, p256dh: 'P', auth: 'A' })
  })
})

describe('DELETE /v1/devices/:id', () => {
  it('returns 204 and removes the device and its snoozes', async () => {
    const { deviceId, token } = await register()
    await addSnooze('s1', deviceId)
    await addSnooze('s2', deviceId)

    const res = await deleteDevice(deviceId, token)

    expect(res.status).toBe(204)
    expect(await res.text()).toBe('')
    expect(await deviceRow(deviceId)).toBeNull()
    expect(await snoozeIds()).toEqual([])
  })

  it('leaves other phones and their snoozes alone', async () => {
    const mine = await register()
    const other = await register()
    await addSnooze('s-mine', mine.deviceId)
    await addSnooze('s-other', other.deviceId)

    await deleteDevice(mine.deviceId, mine.token)

    expect(await deviceRow(other.deviceId)).not.toBeNull()
    expect(await snoozeIds()).toEqual(['s-other'])
  })

  it('after DELETE the old token gets 404', async () => {
    const { deviceId, token } = await register()
    await deleteDevice(deviceId, token)
    await expectError(await deleteDevice(deviceId, token), 404, 'not_found')
    await expectError(await putSubscription(deviceId, token, { subscription: sub('https://fcm.googleapis.com/fcm/send/x') }), 404, 'not_found')
  })

  it('the endpoint can be registered again afterwards', async () => {
    const { deviceId, token, endpoint } = await register()
    await deleteDevice(deviceId, token)
    const again = await register({ endpoint })
    expect(again.deviceId).not.toBe(deviceId)
  })

  it('without a token gets 401 and keeps the device', async () => {
    const { deviceId } = await register()
    await expectError(await deleteDevice(deviceId), 401, 'unauthorized')
    expect(await deviceRow(deviceId)).not.toBeNull()
  })

  it("with another phone's token gets 404 and keeps the device and its snoozes", async () => {
    const mine = await register()
    const theirs = await register()
    await addSnooze('s-theirs', theirs.deviceId)
    await expectError(await deleteDevice(theirs.deviceId, mine.token), 404, 'not_found')
    expect(await deviceRow(theirs.deviceId)).not.toBeNull()
    expect(await snoozeIds()).toEqual(['s-theirs'])
  })
})

describe('GET /v1/vapid-public-key', () => {
  it('returns the configured key, with no token', async () => {
    const res = await SELF.fetch('https://api.test/v1/vapid-public-key')
    expect(res.status).toBe(200)
    const body: VapidKeyResponse = await res.json()
    expect(body).toEqual({ key: env.VAPID_PUBLIC_KEY })
  })

  it('reads the key from the environment rather than hard-coding it', async () => {
    const key = 'BPxZtest-key_0123456789'
    const res = await app.request('/v1/vapid-public-key', {}, { ...env, VAPID_PUBLIC_KEY: key })
    expect(await res.json()).toEqual({ key })
  })

  it('answers the app origin with CORS and nobody else', async () => {
    const allowed = await SELF.fetch('https://api.test/v1/vapid-public-key', { headers: { origin: 'http://localhost:5173' } })
    expect(allowed.headers.get('access-control-allow-origin')).toBe('http://localhost:5173')
    const denied = await SELF.fetch('https://api.test/v1/vapid-public-key', { headers: { origin: 'https://evil.example' } })
    expect(denied.headers.get('access-control-allow-origin')).toBeNull()
  })
})
