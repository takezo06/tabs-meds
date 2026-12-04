import { env, SELF } from 'cloudflare:test'
import type { PutRulesResponse } from '@tabs-meds/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runSweep } from '../src/cron/sweep'
import type { FetchFn } from '../src/push/send'
import { testVapid } from './helpers/keys'
import { register } from './helpers/register'

const TZ = 'Asia/Manila' // UTC+8 all year, no daylight saving

/** "HH:MM" wall-clock time in Manila, `ms` from now. */
function manilaTime(ms: number): { date: string; time: string } {
  const iso = new Date(Date.now() + ms + 8 * 3_600_000).toISOString()
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) }
}

function recorder(): { fetchFn: FetchFn; calls: string[] } {
  const calls: string[] = []
  const fetchFn: FetchFn = async (input) => {
    calls.push(input)
    return new Response(null, { status: 201 })
  }
  return { fetchFn, calls }
}

beforeEach(async () => {
  await env.DB.batch([env.DB.prepare('DELETE FROM snoozes'), env.DB.prepare('DELETE FROM devices')])
  const vapid = await testVapid()
  env.VAPID_PUBLIC_KEY = vapid.publicKey
  env.VAPID_PRIVATE_KEY = vapid.privateJwk
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('end to end: register → rules → sweep → delete', () => {
  it('pings the registered endpoint once at the slot, then nothing after the phone is deleted', async () => {
    const { deviceId, token, endpoint } = await register({ timeZone: TZ })
    const auth = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }

    // A daily slot about two minutes from now (the whole minute after the next one).
    const slot = manilaTime(120_000)
    const put = await SELF.fetch(`https://api.test/v1/devices/${deviceId}/rules`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({
        revision: 1,
        timeZone: TZ,
        rules: [{ kind: 'daily', times: [slot.time], startDate: manilaTime(-86_400_000).date }],
      }),
    })
    expect(put.status).toBe(200)
    const { nextFireAt } = (await put.json()) as PutRulesResponse
    expect(nextFireAt).not.toBeNull()
    const fireAt = nextFireAt as number
    expect(fireAt).toBeGreaterThan(Date.now())
    expect(fireAt).toBeLessThanOrEqual(Date.now() + 180_000)

    // Before the slot: nothing is sent.
    const early = recorder()
    expect((await runSweep(env, fireAt - 60_000, early.fetchFn)).sent).toBe(0)
    expect(early.calls).toEqual([])

    // At the slot: exactly one POST to the registered endpoint, and next_fire_at moves a day on.
    const atSlot = recorder()
    const counts = await runSweep(env, fireAt, atSlot.fetchFn)
    expect(counts).toMatchObject({ due: 1, sent: 1, skippedStale: 0, removed: 0 })
    expect(atSlot.calls).toEqual([endpoint])
    const row = await env.DB.prepare('SELECT next_fire_at FROM devices WHERE id = ?')
      .bind(deviceId)
      .first<{ next_fire_at: number }>()
    expect(row?.next_fire_at).toBe(fireAt + 86_400_000)

    // Delete the phone: the next day's sweep sends nothing.
    const del = await SELF.fetch(`https://api.test/v1/devices/${deviceId}`, { method: 'DELETE', headers: auth })
    expect(del.status).toBe(204)
    const after = recorder()
    expect((await runSweep(env, fireAt + 86_400_000, after.fetchFn)).sent).toBe(0)
    expect(after.calls).toEqual([])
  })
})
