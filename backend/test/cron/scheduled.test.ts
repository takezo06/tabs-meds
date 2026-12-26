import { createExecutionContext, createScheduledController, env, waitOnExecutionContext } from 'cloudflare:test'
import type { MockInstance } from 'vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runPurge } from '../../src/cron/purge'
import worker from '../../src/index'
import { makeAccount } from '../helpers/account'
import { testVapid } from '../helpers/keys'

const DAY = 86_400_000
const NOW = Date.UTC(2100, 0, 1, 3, 0, 0)

let logSpy: MockInstance<typeof console.log>

async function insertDevice(id: string, lastSeenAt: number, nextFireAt: number | null = null): Promise<void> {
  const rules = JSON.stringify([{ kind: 'daily', times: ['08:00'], startDate: '2026-01-01' }])
  await env.DB.prepare(
    `INSERT INTO devices (id, token_hash, endpoint, p256dh, auth, time_zone, rules_json, rules_revision,
                          next_fire_at, failure_count, created_at, last_seen_at)
     VALUES (?, 'hash', ?, 'P', 'A', 'Asia/Manila', ?, 1, ?, 0, 0, ?)`,
  )
    .bind(id, `https://fcm.googleapis.com/fcm/send/${id}`, rules, nextFireAt, lastSeenAt)
    .run()
}

async function ids(table: 'devices' | 'snoozes'): Promise<string[]> {
  const { results } = await env.DB.prepare(`SELECT id FROM ${table} ORDER BY id`).all<{ id: string }>()
  return results.map((r) => r.id)
}

async function fire(cron: string, scheduledTime: number, e: typeof env = env): Promise<void> {
  const ctx = createExecutionContext()
  await worker.scheduled(createScheduledController({ cron, scheduledTime }), e, ctx)
  await waitOnExecutionContext(ctx)
}

function brokenDb(error: Error): typeof env {
  return {
    ...env,
    DB: {
      prepare() {
        throw error
      },
    },
  } as unknown as typeof env
}

beforeEach(async () => {
  await env.DB.batch([env.DB.prepare('DELETE FROM snoozes'), env.DB.prepare('DELETE FROM devices')])
  const vapid = await testVapid()
  env.VAPID_PUBLIC_KEY = vapid.publicKey
  env.VAPID_PRIVATE_KEY = vapid.privateJwk
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('runPurge', () => {
  it('removes devices unseen for over 180 days and keeps the rest', async () => {
    await insertDevice('old', NOW - 181 * DAY)
    await insertDevice('edge', NOW - 180 * DAY) // exactly at the cutoff: kept
    await insertDevice('recent', NOW - DAY)

    expect(await runPurge(env, NOW)).toBe(1)
    expect(await ids('devices')).toEqual(['edge', 'recent'])
  })

  it('removes the snoozes of a purged device and keeps the others', async () => {
    await insertDevice('old', NOW - 200 * DAY)
    await insertDevice('recent', NOW - DAY)
    const snooze = (id: string, device: string) =>
      env.DB.prepare('INSERT INTO snoozes (id, device_id, fire_at) VALUES (?, ?, ?)').bind(id, device, NOW + DAY).run()
    await snooze('s-old', 'old')
    await snooze('s-recent', 'recent')

    await runPurge(env, NOW)

    expect(await ids('snoozes')).toEqual(['s-recent'])
  })

  it('logs one counts-only line', async () => {
    await insertDevice('old', NOW - 200 * DAY)

    await runPurge(env, NOW)

    expect(logSpy.mock.calls).toEqual([['{"purge":{"removed":1,"sessions":0}}']])
  })

  it('ends account sessions unseen for over 180 days, and keeps the account', async () => {
    const { id } = await makeAccount()
    await env.DB.prepare('UPDATE sessions SET last_seen_at = ? WHERE account_id = ?').bind(NOW - 181 * DAY, id).run()

    await runPurge(env, NOW)

    expect(await env.DB.prepare('SELECT 1 FROM sessions WHERE account_id = ?').bind(id).first()).toBeNull()
    expect(await env.DB.prepare('SELECT 1 FROM accounts WHERE id = ?').bind(id).first()).not.toBeNull()
  })

  it('returns 0 when nothing is old enough', async () => {
    expect(await runPurge(env, NOW)).toBe(0)
  })
})

describe('scheduled', () => {
  it("'* * * * *' runs the sweep with the controller's scheduledTime", async () => {
    // Due 2 h before the scheduled time: the sweep skips it as stale (no ping, so no network) and moves it on.
    // Against the real clock this phone would not be due at all.
    await insertDevice('d', NOW, NOW - 2 * 3_600_000)

    await fire('* * * * *', NOW)

    const row = await env.DB.prepare('SELECT next_fire_at FROM devices WHERE id = ?').bind('d').first<{ next_fire_at: number }>()
    expect(row?.next_fire_at).toBeGreaterThan(NOW)
    expect(logSpy.mock.calls).toEqual([[JSON.stringify({ sweep: { due: 1, sent: 0, skippedStale: 1, deferred: 0, removed: 0 } })]])
  })

  it("'0 3 * * *' runs the purge", async () => {
    await insertDevice('old', NOW - 200 * DAY)
    await insertDevice('recent', NOW - DAY)

    await fire('0 3 * * *', NOW)

    expect(await ids('devices')).toEqual(['recent'])
  })

  it('an unknown cron string does nothing and does not throw', async () => {
    await insertDevice('old', NOW - 200 * DAY)

    await fire('*/7 * * * *', NOW)

    expect(await ids('devices')).toEqual(['old'])
    expect(logSpy).not.toHaveBeenCalled()
  })

  it('an error in the sweep is logged by class only and does not throw', async () => {
    await fire('* * * * *', NOW, brokenDb(new TypeError('secret https://fcm.googleapis.com/fcm/send/abc')))

    expect(logSpy.mock.calls).toEqual([['{"cron":{"error":"TypeError"}}']])
  })

  it('an error in the purge is logged by class only and does not throw', async () => {
    await fire('0 3 * * *', NOW, brokenDb(new RangeError('secret')))

    expect(logSpy.mock.calls).toEqual([['{"cron":{"error":"RangeError"}}']])
  })
})
