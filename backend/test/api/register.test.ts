import { env, SELF } from 'cloudflare:test'
import type { ApiError, RegisterResponse } from '@tabs-meds/shared'
import { beforeEach, describe, expect, it } from 'vitest'
import { hashToken } from '../../src/crypto/token'
import { register, uniqueIp } from '../helpers/register'

const validBody = () => ({
  subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/a', keys: { p256dh: 'P', auth: 'A' } },
  timeZone: 'Asia/Manila',
})

function post(body: string, headers: Record<string, string> = {}): Promise<Response> {
  return SELF.fetch('https://api.test/v1/devices', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'CF-Connecting-IP': uniqueIp(), ...headers },
    body,
  })
}

async function expectInvalidBody(res: Response): Promise<void> {
  expect(res.status).toBe(400)
  const body = (await res.json()) as ApiError
  expect(body.error.code).toBe('invalid_body')
  expect(typeof body.error.message).toBe('string')
}

describe('POST /v1/devices', () => {
  // D1 state carries over between the tests of one file, so start each test from empty tables.
  beforeEach(async () => {
    await env.DB.batch([env.DB.prepare('DELETE FROM snoozes'), env.DB.prepare('DELETE FROM devices')])
  })

  it('registers and returns a deviceId and a 43-char token', async () => {
    const res = await post(JSON.stringify(validBody()))
    expect(res.status).toBe(201)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = (await res.json()) as RegisterResponse
    expect(body.deviceId).toMatch(/^[0-9a-f-]{36}$/)
    expect(body.token).toMatch(/^[\w-]{43}$/)
  })

  it('stores the subscription, the time zone and the starting state', async () => {
    const before = Date.now()
    const { deviceId, endpoint } = await register({ timeZone: 'Europe/Berlin' })
    const row = await env.DB.prepare('SELECT * FROM devices WHERE id = ?').bind(deviceId).first<Record<string, unknown>>()
    expect(row).toMatchObject({
      endpoint,
      p256dh: 'P',
      auth: 'A',
      time_zone: 'Europe/Berlin',
      rules_json: '[]',
      rules_revision: 0,
      next_fire_at: null,
      failure_count: 0,
    })
    expect(row?.created_at).toBeGreaterThanOrEqual(before)
    expect(row?.created_at).toBe(row?.last_seen_at)
  })

  it.each([
    ['asia/manila', 'Asia/Manila'],
    ['EUROPE/BERLIN', 'Europe/Berlin'],
    ['utc', 'UTC'],
    ['Asia/Manila', 'Asia/Manila'],
  ])('stores the canonical name for time zone %s', async (timeZone, canonical) => {
    const { deviceId } = await register({ timeZone })
    const row = await env.DB.prepare('SELECT time_zone FROM devices WHERE id = ?').bind(deviceId).first<{ time_zone: string }>()
    expect(row?.time_zone).toBe(canonical)
  })

  it('stores only the token hash, never the token', async () => {
    const { deviceId, token } = await register()
    const row = await env.DB.prepare('SELECT token_hash FROM devices WHERE id = ?').bind(deviceId).first<{ token_hash: string }>()
    expect(row?.token_hash).toBe(await hashToken(token))
    expect(row?.token_hash).not.toContain(token)
  })

  it('re-registering the same endpoint replaces the old device and its snoozes', async () => {
    const first = await register({ endpoint: 'https://fcm.googleapis.com/fcm/send/same' })
    const other = await register()
    await env.DB.batch([
      env.DB.prepare('INSERT INTO snoozes (id, device_id, fire_at) VALUES (?, ?, ?)').bind('s-first', first.deviceId, 1),
      env.DB.prepare('INSERT INTO snoozes (id, device_id, fire_at) VALUES (?, ?, ?)').bind('s-other', other.deviceId, 1),
    ])
    const second = await register({ endpoint: 'https://fcm.googleapis.com/fcm/send/same' })

    const { results } = await env.DB.prepare('SELECT id FROM devices').all<{ id: string }>()
    expect(results.map((r) => r.id).sort()).toEqual([second.deviceId, other.deviceId].sort())
    expect(first.deviceId).not.toBe(second.deviceId)
    const snoozes = await env.DB.prepare('SELECT id FROM snoozes').all<{ id: string }>()
    expect(snoozes.results.map((r) => r.id)).toEqual(['s-other'])
  })

  it('issues a new token when the endpoint is registered again', async () => {
    const first = await register({ endpoint: 'https://fcm.googleapis.com/fcm/send/same' })
    const second = await register({ endpoint: 'https://fcm.googleapis.com/fcm/send/same' })
    expect(second.token).not.toBe(first.token)
    const rows = await env.DB.prepare('SELECT token_hash FROM devices').all<{ token_hash: string }>()
    expect(rows.results.map((r) => r.token_hash)).toEqual([await hashToken(second.token)])
  })

  it.each<[string, Record<string, unknown>]>([
    ['bad time zone', { timeZone: 'Mars/Base' }],
    ['fixed-offset time zone +08:00', { timeZone: '+08:00' }],
    ['fixed-offset time zone -23:59', { timeZone: '-23:59' }],
    ['time zone with a leading space', { timeZone: ' Asia/Manila' }],
    ['empty time zone', { timeZone: '' }],
    ['non-string time zone', { timeZone: 5 }],
    ['missing time zone', { timeZone: undefined }],
    ['missing subscription', { subscription: undefined }],
    ['non-object subscription', { subscription: 'https://x.example/1' }],
    ['missing keys', { subscription: { endpoint: 'https://x.example/1' } }],
    ['non-https endpoint', { subscription: { endpoint: 'http://x.example/1', keys: { p256dh: 'P', auth: 'A' } } }],
    ['endpoint that is not a URL', { subscription: { endpoint: 'not a url', keys: { p256dh: 'P', auth: 'A' } } }],
    ['non-string endpoint', { subscription: { endpoint: 5, keys: { p256dh: 'P', auth: 'A' } } }],
    ['missing p256dh', { subscription: { endpoint: 'https://x.example/1', keys: { auth: 'A' } } }],
    ['missing auth', { subscription: { endpoint: 'https://x.example/1', keys: { p256dh: 'P' } } }],
    ['empty auth', { subscription: { endpoint: 'https://x.example/1', keys: { p256dh: 'P', auth: '' } } }],
    ['non-string p256dh', { subscription: { endpoint: 'https://x.example/1', keys: { p256dh: 1, auth: 'A' } } }],
    ['non-object keys', { subscription: { endpoint: 'https://x.example/1', keys: 'PA' } }],
    ['non-numeric expirationTime', { subscription: { endpoint: 'https://x.example/1', expirationTime: 'soon', keys: { p256dh: 'P', auth: 'A' } } }],
    ['unknown field', { medName: 'Metformin' }],
    ['unknown field inside subscription', { subscription: { endpoint: 'https://x.example/1', keys: { p256dh: 'P', auth: 'A' }, medName: 'Metformin' } }],
    ['unknown field inside subscription.keys', { subscription: { endpoint: 'https://x.example/1', keys: { p256dh: 'P', auth: 'A', medName: 'Metformin' } } }],
  ])('rejects %s with 400 invalid_body', async (_label, patch) => {
    const res = await post(JSON.stringify({ ...validBody(), ...patch }))
    await expectInvalidBody(res)
  })

  it.each([
    ['malformed JSON', '{"subscription":'],
    ['an empty body', ''],
    ['a JSON array', '[]'],
    ['a JSON string', '"hello"'],
    ['JSON null', 'null'],
  ])('rejects %s with 400 invalid_body', async (_label, raw) => {
    await expectInvalidBody(await post(raw))
  })

  it.each([
    ['null', null],
    ['a number', 1_900_000_000_000],
  ])('accepts subscription.expirationTime of %s (the browser always sends it)', async (_label, expirationTime) => {
    const body = validBody()
    const res = await post(JSON.stringify({ ...body, subscription: { ...body.subscription, expirationTime } }))
    expect(res.status).toBe(201)
    const { deviceId } = (await res.json()) as RegisterResponse
    const row = await env.DB.prepare('SELECT * FROM devices WHERE id = ?').bind(deviceId).first<Record<string, unknown>>()
    expect(row).toMatchObject({ endpoint: body.subscription.endpoint, p256dh: 'P', auth: 'A' })
  })

  it('rejects a body over 16 KB with 413 invalid_body', async () => {
    const res = await post(JSON.stringify({ ...validBody(), padding: 'x'.repeat(17_000) }))
    expect(res.status).toBe(413)
    expect(((await res.json()) as ApiError).error.code).toBe('invalid_body')
  })

  it('checks the size before parsing, so an oversized body that is not JSON is still 413', async () => {
    const res = await post('x'.repeat(17_000))
    expect(res.status).toBe(413)
    expect(((await res.json()) as ApiError).error.code).toBe('invalid_body')
  })

  it('rejects an oversized streamed body, which has no Content-Length, with 413', async () => {
    const chunk = new TextEncoder().encode('x'.repeat(10_000))
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(chunk)
        controller.enqueue(chunk)
        controller.close()
      },
    })
    const res = await SELF.fetch('https://api.test/v1/devices', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': uniqueIp() },
      body,
      duplex: 'half',
    } as RequestInit)
    expect(res.status).toBe(413)
    expect(((await res.json()) as ApiError).error.code).toBe('invalid_body')
  })

  it('accepts a body just under 16 KB', async () => {
    const body = validBody()
    const raw = JSON.stringify({ ...body, subscription: { ...body.subscription, endpoint: `https://x.example/${'a'.repeat(15_000)}` } })
    expect(raw.length).toBeLessThan(16_384)
    expect((await post(raw)).status).toBe(201)
  })

  it('the 4th registration from one IP within 60 s gets 429 rate_limited', async () => {
    const headers = { 'CF-Connecting-IP': '203.0.113.9' }
    const statuses: number[] = []
    let last: Response | undefined
    for (let i = 0; i < 4; i++) {
      const body = validBody()
      const endpoint = `https://fcm.googleapis.com/fcm/send/rl-${i}`
      last = await post(JSON.stringify({ ...body, subscription: { ...body.subscription, endpoint } }), headers)
      statuses.push(last.status)
    }
    expect(statuses).toEqual([201, 201, 201, 429])
    expect(((await last?.json()) as ApiError).error.code).toBe('rate_limited')
    const { results } = await env.DB.prepare('SELECT id FROM devices').all()
    expect(results).toHaveLength(3)
  })

  it('limits each IP on its own', async () => {
    const statuses: number[] = []
    for (let i = 0; i < 5; i++) statuses.push((await post(JSON.stringify(validBody()))).status)
    expect(statuses).toEqual([201, 201, 201, 201, 201])
  })
})
