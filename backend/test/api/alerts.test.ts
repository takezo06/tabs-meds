import { env } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'
import { hashToken } from '../../src/crypto/token'
import { api, makeAccount, makeLink } from '../helpers/account'

const report = { timeZone: 'Asia/Manila', rules: [{ kind: 'daily', times: ['08:00'], startDate: '2026-01-01' }], slots: [], seq: 0 }

async function device(): Promise<{ deviceId: string; deviceToken: string }> {
  const deviceId = crypto.randomUUID()
  const deviceToken = 'token-' + deviceId
  await env.DB.prepare(
    `INSERT INTO devices (id, token_hash, endpoint, p256dh, auth, time_zone, created_at, last_seen_at)
     VALUES (?, ?, ?, 'P', 'A', 'UTC', 0, 0)`,
  )
    .bind(deviceId, await hashToken(deviceToken), `https://fcm.googleapis.com/fcm/send/${deviceId}`)
    .run()
  return { deviceId, deviceToken }
}

const stored = (id: string) =>
  env.DB.prepare('SELECT revision, next_slot_at, next_check_at FROM alert_state WHERE account_id = ?')
    .bind(id)
    .first<{ revision: number; next_slot_at: number; next_check_at: number }>()

const sessionDeviceOf = async (token: string) =>
  (await env.DB.prepare('SELECT device_id FROM sessions WHERE token_hash = ?').bind(await hashToken(token)).first())?.device_id

describe('PUT /v1/alerts', () => {
  it('stores a report, the last one winning', async () => {
    const a = await makeAccount()
    for (const revision of [1, 2]) {
      expect((await api('/v1/alerts', { token: a.token, method: 'PUT', body: report })).status).toBe(204)
      const row = await stored(a.id)
      expect(row?.revision).toBe(revision)
      expect(row!.next_check_at - row!.next_slot_at).toBe(3_600_000)
      expect(row!.next_check_at).toBeGreaterThan(Date.now() - 60_000)
    }
  })

  it('refuses a report from a device that has not seen the newest doses', async () => {
    const a = await makeAccount()
    await env.DB.prepare('UPDATE accounts SET seq = 5 WHERE id = ?').bind(a.id).run()
    const send = (seq: number) => api('/v1/alerts', { token: a.token, method: 'PUT', body: { ...report, seq } })
    expect((await send(4)).status).toBe(409)
    expect(await stored(a.id)).toBeNull()
    expect((await send(5)).status).toBe(204)
  })

  it('rejects what is not a report, and anyone signed out', async () => {
    const a = await makeAccount()
    const slot = { slotAt: 1, done: false }
    for (const body of [
      { ...report, timeZone: 'Nowhere/Else' },
      { ...report, rules: [{ kind: 'daily' }] },
      { ...report, slots: Array(61).fill(slot) },
      { ...report, slots: [{ ...slot, name: 'Metformin' }] },
      { ...report, extra: 1 },
      { ...report, seq: -1 },
      { ...report, seq: undefined },
    ]) {
      expect((await api('/v1/alerts', { token: a.token, method: 'PUT', body })).status).toBe(400)
    }
    expect((await api('/v1/alerts', { method: 'PUT', body: report })).status).toBe(401)
    expect(await stored(a.id)).toBeNull()
  })
})

describe('PUT /v1/session/device', () => {
  it('moves the phone to this session', async () => {
    const [a, b, phone] = [await makeAccount(), await makeAccount(), await device()]
    expect((await api('/v1/session/device', { token: a.token, method: 'PUT', body: phone })).status).toBe(204)
    expect((await api('/v1/session/device', { token: b.token, method: 'PUT', body: phone })).status).toBe(204)
    expect(await sessionDeviceOf(a.token)).toBeNull()
    expect(await sessionDeviceOf(b.token)).toBe(phone.deviceId)
  })

  it('refuses a wrong device token', async () => {
    const [a, phone] = [await makeAccount(), await device()]
    const res = await api('/v1/session/device', { token: a.token, method: 'PUT', body: { ...phone, deviceToken: 'no' } })
    expect(res.status).toBe(404)
    expect(await sessionDeviceOf(a.token)).toBeNull()
  })
})

describe('POST /v1/alerts/inbox/take', () => {
  it('returns this phone’s alerts once, with the person’s username', async () => {
    const [person, me, phone] = [await makeAccount(), await makeAccount(), await device()]
    const linkId = await makeLink(person.id, me.id, { alerts: true })
    await api('/v1/session/device', { token: me.token, method: 'PUT', body: phone })
    await env.DB.prepare('INSERT INTO alert_inbox (device_id, link_id, slot_at, created_at) VALUES (?, ?, 5, ?)')
      .bind(phone.deviceId, linkId, Date.now())
      .run()
    const take = async () => (await api('/v1/alerts/inbox/take', { token: me.token, method: 'POST' })).json()
    expect(await take()).toEqual({ alerts: [{ linkId, username: person.username, slotAt: 5 }] })
    expect(await take()).toEqual({ alerts: [] })
  })
})
