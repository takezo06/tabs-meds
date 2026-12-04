import { env } from 'cloudflare:test'
import type { TimeRule } from '@tabs-meds/shared'
import type { MockInstance } from 'vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runSweep } from '../../src/cron/sweep'
import {
  countDue,
  recordPingStatements,
  updateRules,
  updateSubscription,
  type DeviceRow,
} from '../../src/db/devices'
import { fromBase64Url } from '../../src/push/base64url'
import type { FetchFn } from '../../src/push/send'
import { testVapid } from '../helpers/keys'

// 2026-12-05 08:00:30 in Asia/Manila (UTC+8, no daylight saving); the 08:00 slot just passed.
const NOW = Date.UTC(2026, 11, 5, 0, 0, 30)
const SLOT = Date.UTC(2026, 11, 5, 0, 0, 0)
const NEXT_SLOT = Date.UTC(2026, 11, 5, 12, 0, 0) // 20:00 Manila
const MINUTE = 60_000
const HOUR = 3_600_000
const DAILY: TimeRule[] = [{ kind: 'daily', times: ['08:00', '20:00'], startDate: '2026-01-01' }]
const ALL_ZERO = { due: 0, sent: 0, skippedStale: 0, deferred: 0, removed: 0 }

const endpointOf = (id: string) => `https://fcm.googleapis.com/fcm/send/${id}`

async function insertDevice(
  o: {
    id?: string
    rules?: TimeRule[] | string
    revision?: number
    nextFireAt?: number | null
    failureCount?: number
    timeZone?: string
  } = {},
): Promise<string> {
  const id = o.id ?? crypto.randomUUID()
  await env.DB.prepare(
    `INSERT INTO devices (id, token_hash, endpoint, p256dh, auth, time_zone, rules_json, rules_revision,
                          next_fire_at, failure_count, created_at, last_seen_at)
     VALUES (?, 'hash', ?, 'P', 'A', ?, ?, ?, ?, ?, 0, 0)`,
  )
    .bind(
      id,
      endpointOf(id),
      o.timeZone ?? 'Asia/Manila',
      typeof o.rules === 'string' ? o.rules : JSON.stringify(o.rules ?? DAILY),
      o.revision ?? 1,
      o.nextFireAt === undefined ? SLOT : o.nextFireAt,
      o.failureCount ?? 0,
    )
    .run()
  return id
}

/** `count` phones, each due a second earlier than the one before it (the first is due 1 s ago). One batch. */
async function insertDueDevices(count: number): Promise<string[]> {
  const ids = Array.from({ length: count }, () => crypto.randomUUID())
  await env.DB.batch(
    ids.map((id, i) =>
      env.DB.prepare(
        `INSERT INTO devices (id, token_hash, endpoint, p256dh, auth, time_zone, rules_json, rules_revision,
                              next_fire_at, failure_count, created_at, last_seen_at)
         VALUES (?, 'hash', ?, 'P', 'A', 'Asia/Manila', ?, 1, ?, 0, 0, 0)`,
      ).bind(id, endpointOf(id), JSON.stringify(DAILY), NOW - (i + 1) * 1000),
    ),
  )
  return ids
}

async function insertSnooze(deviceId: string, fireAt: number): Promise<string> {
  const id = crypto.randomUUID()
  await env.DB.prepare('INSERT INTO snoozes (id, device_id, fire_at) VALUES (?, ?, ?)').bind(id, deviceId, fireAt).run()
  return id
}

async function getDevice(id: string): Promise<DeviceRow | null> {
  return env.DB.prepare('SELECT * FROM devices WHERE id = ?').bind(id).first<DeviceRow>()
}

async function mustGetDevice(id: string): Promise<DeviceRow> {
  const row = await getDevice(id)
  if (!row) throw new Error('device missing')
  return row
}

async function snoozeIds(): Promise<string[]> {
  const { results } = await env.DB.prepare('SELECT id FROM snoozes ORDER BY id').all<{ id: string }>()
  return results.map((r) => r.id)
}

function pings(respond: (url: string) => number | 'throw' = () => 201) {
  const calls: { url: string; init: RequestInit }[] = []
  const fn: FetchFn = async (url, init) => {
    calls.push({ url, init })
    const result = respond(url)
    if (result === 'throw') throw new Error('net')
    return new Response(null, { status: result })
  }
  return { calls, fn }
}

/** A D1 stand-in that counts the calls that reach the database: `all`/`first`/`run`/`raw` and `batch`. */
function countingDb(db: D1Database) {
  const counter = { calls: 0 }
  const originals = new WeakMap<object, D1PreparedStatement>()
  const bound = (target: object, prop: string | symbol): unknown => {
    const value = (target as Record<string | symbol, unknown>)[prop]
    return typeof value === 'function' ? value.bind(target) : value
  }
  const wrap = (statement: D1PreparedStatement): D1PreparedStatement => {
    const proxy = new Proxy(statement, {
      get(target, prop) {
        if (prop === 'bind') return (...args: unknown[]) => wrap(target.bind(...args))
        if (prop === 'all' || prop === 'first' || prop === 'run' || prop === 'raw') {
          return (...args: unknown[]) => {
            counter.calls++
            return (bound(target, prop) as (...a: unknown[]) => unknown)(...args)
          }
        }
        return bound(target, prop)
      },
    })
    originals.set(proxy, statement)
    return proxy
  }
  const proxy = new Proxy(db, {
    get(target, prop) {
      if (prop === 'prepare') return (query: string) => wrap(target.prepare(query))
      if (prop === 'batch') {
        return (statements: D1PreparedStatement[]) => {
          counter.calls++
          return target.batch(statements.map((s) => originals.get(s) ?? s))
        }
      }
      return bound(target, prop)
    },
  })
  return { db: proxy, counter }
}

let logSpy: MockInstance<typeof console.log>

// D1 state carries over between the tests of one file, so start each test from empty tables.
beforeEach(async () => {
  await env.DB.batch([env.DB.prepare('DELETE FROM snoozes'), env.DB.prepare('DELETE FROM devices')])
  const vapid = await testVapid()
  env.VAPID_PUBLIC_KEY = vapid.publicKey
  env.VAPID_PRIVATE_KEY = vapid.privateJwk
  env.PUSH_BATCH_SIZE = '40'
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('runSweep: due phones', () => {
  it('sends one ping to a due device and advances next_fire_at to the next slot', async () => {
    const id = await insertDevice()
    const ping = pings()

    const counts = await runSweep(env, NOW, ping.fn)

    expect(counts).toEqual({ due: 1, sent: 1, skippedStale: 0, deferred: 0, removed: 0 })
    expect(ping.calls.map((c) => c.url)).toEqual([endpointOf(id)])
    const row = await mustGetDevice(id)
    expect(row.next_fire_at).toBe(NEXT_SLOT)
    expect(row.failure_count).toBe(0)
    expect(row.last_seen_at).toBe(NOW)
  })

  it('signs the ping with the configured keys, valid for 12 hours from the sweep time', async () => {
    await insertDevice()
    const ping = pings()

    await runSweep(env, NOW, ping.fn)

    const auth = new Headers(ping.calls[0].init.headers).get('Authorization') ?? ''
    const match = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=(.+)$/.exec(auth)
    expect(match?.[4]).toBe(env.VAPID_PUBLIC_KEY)
    const claims = JSON.parse(new TextDecoder().decode(fromBase64Url(match?.[2] ?? '')))
    expect(claims).toEqual({ aud: 'https://fcm.googleapis.com', exp: NOW / 1000 + 12 * 3600, sub: 'https://tabsmeds.app' })
  })

  it('does not ping a device whose next_fire_at is in the future', async () => {
    const id = await insertDevice({ nextFireAt: NOW + HOUR })
    const ping = pings()

    const counts = await runSweep(env, NOW, ping.fn)

    expect(counts).toEqual(ALL_ZERO)
    expect(ping.calls).toHaveLength(0)
    expect((await mustGetDevice(id)).next_fire_at).toBe(NOW + HOUR)
  })

  it('does not ping a device with nothing scheduled (next_fire_at NULL)', async () => {
    await insertDevice({ nextFireAt: null })
    const ping = pings()

    expect(await runSweep(env, NOW, ping.fn)).toEqual(ALL_ZERO)
    expect(ping.calls).toHaveLength(0)
  })

  it('a due snooze and a due slot for the same device -> exactly one ping, snooze row deleted', async () => {
    const id = await insertDevice()
    await insertSnooze(id, NOW - 10_000)
    const ping = pings()

    const counts = await runSweep(env, NOW, ping.fn)

    expect(ping.calls).toHaveLength(1)
    expect(counts).toEqual({ due: 1, sent: 1, skippedStale: 0, deferred: 0, removed: 0 })
    expect(await snoozeIds()).toEqual([])
    expect((await mustGetDevice(id)).next_fire_at).toBe(NEXT_SLOT)
  })

  it('a snooze alone triggers a ping and leaves next_fire_at unchanged', async () => {
    const id = await insertDevice({ nextFireAt: NEXT_SLOT })
    await insertSnooze(id, NOW - 10_000)
    const ping = pings()

    const counts = await runSweep(env, NOW, ping.fn)

    expect(ping.calls).toHaveLength(1)
    expect(counts).toEqual({ due: 1, sent: 1, skippedStale: 0, deferred: 0, removed: 0 })
    expect(await snoozeIds()).toEqual([])
    const row = await mustGetDevice(id)
    expect(row.next_fire_at).toBe(NEXT_SLOT)
    expect(row.last_seen_at).toBe(NOW)
  })

  it('leaves a snooze that is not due yet alone, even when the device is pinged', async () => {
    const id = await insertDevice()
    const later = await insertSnooze(id, NOW + 10 * MINUTE)
    const due = await insertSnooze(id, NOW - 10_000)
    const ping = pings()

    await runSweep(env, NOW, ping.fn)

    expect(ping.calls).toHaveLength(1)
    expect(await snoozeIds()).toEqual([later])
    expect(due).not.toBe(later)
  })

  it('a phone with several due snoozes gets one ping and all of them are deleted', async () => {
    const id = await insertDevice({ nextFireAt: NEXT_SLOT })
    await insertSnooze(id, NOW - 20_000)
    await insertSnooze(id, NOW - 10_000)
    const ping = pings()

    const counts = await runSweep(env, NOW, ping.fn)

    expect(ping.calls).toHaveLength(1)
    expect(counts.due).toBe(1)
    expect(await snoozeIds()).toEqual([])
  })

  it('a course that has ended -> next_fire_at becomes NULL after its last ping', async () => {
    const ended: TimeRule[] = [{ kind: 'daily', times: ['08:00'], startDate: '2026-12-01', endDate: '2026-12-05' }]
    const id = await insertDevice({ rules: ended })
    const ping = pings()

    await runSweep(env, NOW, ping.fn)

    expect(ping.calls).toHaveLength(1)
    expect((await mustGetDevice(id)).next_fire_at).toBeNull()
  })

  it('a phone whose rules cannot be read is taken out of rotation instead of blocking the sweep', async () => {
    const broken = await insertDevice({ rules: 'not json' })
    const fine = await insertDevice()
    const ping = pings()

    const counts = await runSweep(env, NOW, ping.fn)

    expect(counts.sent).toBe(2)
    expect((await mustGetDevice(broken)).next_fire_at).toBeNull()
    expect((await mustGetDevice(fine)).next_fire_at).toBe(NEXT_SLOT)
  })
})

describe('runSweep: stale guard', () => {
  it('stale (due 2 h ago) -> no ping, skippedStale 1, next_fire_at moves to the next future slot', async () => {
    const id = await insertDevice({ nextFireAt: NOW - 2 * HOUR, failureCount: 3 })
    const ping = pings()

    const counts = await runSweep(env, NOW, ping.fn)

    expect(ping.calls).toHaveLength(0)
    expect(counts).toEqual({ due: 1, sent: 0, skippedStale: 1, deferred: 0, removed: 0 })
    const row = await mustGetDevice(id)
    expect(row.next_fire_at).toBe(NEXT_SLOT)
    expect(row.failure_count).toBe(3)
    expect(row.last_seen_at).toBe(0)
  })

  it('exactly 60 minutes old is still sent; one millisecond older is stale', async () => {
    const edge = await insertDevice({ nextFireAt: NOW - HOUR })
    const over = await insertDevice({ nextFireAt: NOW - HOUR - 1 })
    const ping = pings()

    const counts = await runSweep(env, NOW, ping.fn)

    expect(ping.calls.map((c) => c.url)).toEqual([endpointOf(edge)])
    expect(counts).toMatchObject({ due: 2, sent: 1, skippedStale: 1 })
    expect((await mustGetDevice(over)).next_fire_at).toBe(NEXT_SLOT)
  })

  it('a stale slot with a fresh snooze is still pinged once', async () => {
    const id = await insertDevice({ nextFireAt: NOW - 2 * HOUR })
    await insertSnooze(id, NOW - 5 * MINUTE)
    const ping = pings()

    const counts = await runSweep(env, NOW, ping.fn)

    expect(ping.calls).toHaveLength(1)
    expect(counts).toMatchObject({ due: 1, sent: 1, skippedStale: 0 })
    expect(await snoozeIds()).toEqual([])
    expect((await mustGetDevice(id)).next_fire_at).toBe(NEXT_SLOT)
  })

  it('a stale slot and a stale snooze -> skippedStale 1, snooze deleted, slot advanced', async () => {
    const id = await insertDevice({ nextFireAt: NOW - 2 * HOUR })
    await insertSnooze(id, NOW - 3 * HOUR)
    const ping = pings()

    const counts = await runSweep(env, NOW, ping.fn)

    expect(ping.calls).toHaveLength(0)
    expect(counts).toMatchObject({ due: 1, sent: 0, skippedStale: 1 })
    expect(await snoozeIds()).toEqual([])
    expect((await mustGetDevice(id)).next_fire_at).toBe(NEXT_SLOT)
  })

  it('a stale snooze alone -> no ping, snooze deleted, next_fire_at unchanged', async () => {
    const id = await insertDevice({ nextFireAt: NEXT_SLOT })
    await insertSnooze(id, NOW - 2 * HOUR)
    const ping = pings()

    const counts = await runSweep(env, NOW, ping.fn)

    expect(ping.calls).toHaveLength(0)
    expect(counts).toMatchObject({ due: 1, sent: 0, skippedStale: 1 })
    expect(await snoozeIds()).toEqual([])
    expect((await mustGetDevice(id)).next_fire_at).toBe(NEXT_SLOT)
  })
})

describe('runSweep: ping results', () => {
  it('410 deletes the device and its snoozes, removed 1', async () => {
    const id = await insertDevice()
    await insertSnooze(id, NOW - 10_000)
    await insertSnooze(id, NOW + 10 * MINUTE)
    const other = await insertDevice({ nextFireAt: NEXT_SLOT })
    const kept = await insertSnooze(other, NOW + 10 * MINUTE)

    const counts = await runSweep(env, NOW, pings(() => 410).fn)

    expect(counts).toEqual({ due: 1, sent: 1, skippedStale: 0, deferred: 0, removed: 1 })
    expect(await getDevice(id)).toBeNull()
    expect(await snoozeIds()).toEqual([kept])
    expect(await getDevice(other)).not.toBeNull()
  })

  it('404 also deletes the device', async () => {
    const id = await insertDevice()

    const counts = await runSweep(env, NOW, pings(() => 404).fn)

    expect(counts.removed).toBe(1)
    expect(await getDevice(id)).toBeNull()
  })

  it('500 increments failure_count; the 10th consecutive failure deletes the device', async () => {
    const id = await insertDevice()
    const failing = pings(() => 500)

    for (let failures = 1; failures <= 9; failures++) {
      await env.DB.prepare('UPDATE devices SET next_fire_at = ? WHERE id = ?').bind(NOW - 1000, id).run()
      const counts = await runSweep(env, NOW, failing.fn)
      expect(counts.removed).toBe(0)
      const row = await mustGetDevice(id)
      expect(row.failure_count).toBe(failures)
      expect(row.next_fire_at).toBe(NEXT_SLOT) // a failed ping is not retried: the next slot proceeds
      expect(row.last_seen_at).toBe(0)
    }

    await insertSnooze(id, NOW + 10 * MINUTE)
    await env.DB.prepare('UPDATE devices SET next_fire_at = ? WHERE id = ?').bind(NOW - 1000, id).run()
    const last = await runSweep(env, NOW, failing.fn)

    expect(last.removed).toBe(1)
    expect(await getDevice(id)).toBeNull()
    expect(await snoozeIds()).toEqual([])
  })

  it('429 and a network error also count as failures', async () => {
    const limited = await insertDevice()
    const offline = await insertDevice()
    const ping = pings((url) => (url === endpointOf(offline) ? 'throw' : 429))

    const counts = await runSweep(env, NOW, ping.fn)

    expect(counts).toMatchObject({ sent: 2, removed: 0 })
    expect((await mustGetDevice(limited)).failure_count).toBe(1)
    expect((await mustGetDevice(offline)).failure_count).toBe(1)
  })

  it('ok after failures resets failure_count to 0', async () => {
    const id = await insertDevice({ failureCount: 4 })

    await runSweep(env, NOW, pings().fn)

    const row = await mustGetDevice(id)
    expect(row.failure_count).toBe(0)
    expect(row.last_seen_at).toBe(NOW)
  })

  it('one failing device does not affect the others in the batch', async () => {
    const bad = await insertDevice({ nextFireAt: NOW - 3000 })
    const good = await insertDevice({ nextFireAt: NOW - 2000 })
    const gone = await insertDevice({ nextFireAt: NOW - 1000 })
    const ping = pings((url) => (url === endpointOf(bad) ? 503 : url === endpointOf(gone) ? 410 : 201))

    const counts = await runSweep(env, NOW, ping.fn)

    expect(counts).toEqual({ due: 3, sent: 3, skippedStale: 0, deferred: 0, removed: 1 })
    expect((await mustGetDevice(bad)).failure_count).toBe(1)
    expect((await mustGetDevice(good)).failure_count).toBe(0)
    expect(await getDevice(gone)).toBeNull()
  })

  it('pings the whole batch concurrently', async () => {
    for (let i = 0; i < 3; i++) await insertDevice()
    const release: (() => void)[] = []
    const gated: FetchFn = () => new Promise<Response>((resolve) => release.push(() => resolve(new Response(null, { status: 201 }))))

    const sweep = runSweep(env, NOW, gated)
    await vi.waitFor(() => expect(release).toHaveLength(3))
    release.forEach((go) => go())

    expect((await sweep).sent).toBe(3)
  })
})

describe('runSweep: batching', () => {
  it('45 due devices with PUSH_BATCH_SIZE 40 -> 40 sent oldest first, deferred 5; the next run sends the 5', async () => {
    // Device i is due i + 1 seconds ago, so the highest i is the oldest.
    const ids: string[] = []
    for (let i = 0; i < 45; i++) ids.push(await insertDevice({ nextFireAt: NOW - (i + 1) * 1000 }))
    const oldestFirst = [...ids].reverse()
    const first = pings()

    const counts = await runSweep(env, NOW, first.fn)

    expect(counts).toEqual({ due: 40, sent: 40, skippedStale: 0, deferred: 5, removed: 0 })
    expect(first.calls.map((c) => c.url)).toEqual(oldestFirst.slice(0, 40).map(endpointOf))

    const second = pings()
    const next = await runSweep(env, NOW + MINUTE, second.fn)

    expect(next).toEqual({ due: 5, sent: 5, skippedStale: 0, deferred: 0, removed: 0 })
    expect(second.calls.map((c) => c.url).sort()).toEqual(oldestFirst.slice(40).map(endpointOf).sort())
  })

  // The batch is an integer in [1, 45]: 5 D1 calls + 45 pings = 50, the Free plan's subrequest limit.
  it.each([
    ['2', 2],
    ['2.7', 2],
    ['-5', 1],
    ['0.5', 1],
    ['1000', 45],
    ['45', 45],
    ['abc', 40],
    ['0', 40],
    ['', 40],
    ['Infinity', 40],
  ])('PUSH_BATCH_SIZE %j sends %i of 50 due phones', async (setting, expected) => {
    await insertDueDevices(50)
    env.PUSH_BATCH_SIZE = setting
    const ping = pings()

    const counts = await runSweep(env, NOW, ping.fn)

    expect(ping.calls).toHaveLength(expected)
    expect(counts).toMatchObject({ due: expected, sent: expected, deferred: 50 - expected })
  })

  it('a missing PUSH_BATCH_SIZE falls back to 40', async () => {
    await insertDueDevices(45)
    const withoutBatchSize = { ...env, PUSH_BATCH_SIZE: undefined as unknown as string }

    expect(await runSweep(withoutBatchSize, NOW, pings().fn)).toMatchObject({ sent: 40, deferred: 5 })
  })

  it('a phone fetched through its snooze whose own slot is also due is pinged once and its slot advances', async () => {
    // Batch 1: the slot query returns A (smaller id), but D's older snooze wins the merge, so D is
    // only found through the snooze. Its own slot is due too, so it must not stay due.
    const a = await insertDevice({ id: 'a-device', nextFireAt: SLOT })
    const d = await insertDevice({ id: 'd-device', nextFireAt: SLOT })
    await insertSnooze(d, SLOT - 10_000)
    env.PUSH_BATCH_SIZE = '1'
    const first = pings()

    const counts = await runSweep(env, NOW, first.fn)

    expect(first.calls.map((c) => c.url)).toEqual([endpointOf(d)])
    expect(counts).toEqual({ due: 1, sent: 1, skippedStale: 0, deferred: 1, removed: 0 }) // A is left
    expect(await snoozeIds()).toEqual([])
    expect((await mustGetDevice(d)).next_fire_at).toBe(NEXT_SLOT)

    const second = pings()
    await runSweep(env, NOW + MINUTE, second.fn)

    expect(second.calls.map((c) => c.url)).toEqual([endpointOf(a)]) // D is not pinged a second time
    expect((await mustGetDevice(d)).last_seen_at).toBe(NOW)
  })

  it('a phone found through a stale snooze is judged by its own fresh slot too: any fresh due item makes it a ping', async () => {
    // Batch 1: the slot query returns A; D wins the merge with its 2 h old snooze, so it is only found
    // through the snooze. Its own slot is 4 minutes old, which makes it a ping, not a stale skip.
    await insertDevice({ id: 'a-device', nextFireAt: NOW - 5 * MINUTE })
    const d = await insertDevice({ id: 'd-device', nextFireAt: NOW - 4 * MINUTE })
    await insertSnooze(d, NOW - 2 * HOUR)
    env.PUSH_BATCH_SIZE = '1'
    const ping = pings()

    const counts = await runSweep(env, NOW, ping.fn)

    expect(ping.calls.map((c) => c.url)).toEqual([endpointOf(d)])
    expect(counts).toMatchObject({ due: 1, sent: 1, skippedStale: 0 })
    expect(await snoozeIds()).toEqual([])
    expect((await mustGetDevice(d)).next_fire_at).toBe(NEXT_SLOT)
  })

  it('a slot-due phone with more due snoozes than the snooze query returns gets one ping, and none the next minute', async () => {
    const id = await insertDevice({ nextFireAt: SLOT })
    await insertSnooze(id, NOW - 30_000)
    await insertSnooze(id, NOW - 20_000)
    await insertSnooze(id, NOW - 10_000) // beyond the 2 rows dueSnoozes returns
    env.PUSH_BATCH_SIZE = '2'
    const first = pings()

    const counts = await runSweep(env, NOW, first.fn)

    expect(first.calls).toHaveLength(1)
    expect(counts).toEqual({ due: 1, sent: 1, skippedStale: 0, deferred: 0, removed: 0 })
    expect(await snoozeIds()).toEqual([])

    const second = pings()
    expect(await runSweep(env, NOW + MINUTE, second.fn)).toEqual(ALL_ZERO)
    expect(second.calls).toHaveLength(0)
  })

  it('a snooze-only phone with more due snoozes than the snooze query returns is not pinged twice either', async () => {
    const id = await insertDevice({ nextFireAt: NEXT_SLOT })
    await insertSnooze(id, NOW - 30_000)
    await insertSnooze(id, NOW - 20_000)
    await insertSnooze(id, NOW - 10_000)
    env.PUSH_BATCH_SIZE = '2'
    const first = pings()

    await runSweep(env, NOW, first.fn)

    expect(first.calls).toHaveLength(1)
    expect(await snoozeIds()).toEqual([])
    const second = pings()
    await runSweep(env, NOW + MINUTE, second.fn)
    expect(second.calls).toHaveLength(0)
  })

  it('a stale phone deletes only the snoozes it loaded: an unloaded, fresh snooze still gets its ping', async () => {
    const id = await insertDevice({ nextFireAt: NOW - 2 * HOUR })
    await insertSnooze(id, NOW - 3 * HOUR)
    await insertSnooze(id, NOW - 150 * MINUTE)
    const fresh = await insertSnooze(id, NOW - 5 * MINUTE) // beyond the 2 rows dueSnoozes returns
    env.PUSH_BATCH_SIZE = '2'
    const first = pings()

    const counts = await runSweep(env, NOW, first.fn)

    expect(first.calls).toHaveLength(0)
    expect(counts).toMatchObject({ due: 1, sent: 0, skippedStale: 1 })
    expect(await snoozeIds()).toEqual([fresh])
    expect((await mustGetDevice(id)).next_fire_at).toBe(NEXT_SLOT)

    const second = pings()
    await runSweep(env, NOW + MINUTE, second.fn)

    expect(second.calls.map((c) => c.url)).toEqual([endpointOf(id)])
    expect(await snoozeIds()).toEqual([])
  })

  it('a snooze that is not due yet survives the ping, also when the due ones are deleted by phone', async () => {
    const id = await insertDevice({ nextFireAt: SLOT })
    const later = await insertSnooze(id, NOW + MINUTE)
    await insertSnooze(id, NOW)

    await runSweep(env, NOW, pings().fn)

    expect(await snoozeIds()).toEqual([later])
  })

  it('merges slot-due and snooze-due devices oldest first; deferred counts a snooze-only device that was cut', async () => {
    const slotDevice = await insertDevice({ nextFireAt: NOW - 20_000 })
    const snoozeDevice = await insertDevice({ nextFireAt: NEXT_SLOT })
    const snoozeId = await insertSnooze(snoozeDevice, NOW - 5_000)
    env.PUSH_BATCH_SIZE = '1'
    const first = pings()

    const counts = await runSweep(env, NOW, first.fn)

    expect(first.calls.map((c) => c.url)).toEqual([endpointOf(slotDevice)])
    expect(counts).toEqual({ due: 1, sent: 1, skippedStale: 0, deferred: 1, removed: 0 })
    expect(await snoozeIds()).toEqual([snoozeId]) // not handled yet, so it stays

    const second = pings()
    const next = await runSweep(env, NOW + MINUTE, second.fn)

    expect(second.calls.map((c) => c.url)).toEqual([endpointOf(snoozeDevice)])
    expect(next).toMatchObject({ sent: 1, deferred: 0 })
    expect(await snoozeIds()).toEqual([])
  })

  it('uses at most 5 D1 calls and one ping per device, however many phones are due', async () => {
    for (let i = 0; i < 20; i++) await insertDevice({ nextFireAt: NOW - (i + 1) * 1000 })
    for (let i = 0; i < 20; i++) {
      const id = await insertDevice({ nextFireAt: NEXT_SLOT })
      await insertSnooze(id, NOW - (i + 1) * 500)
    }
    const counted = countingDb(env.DB)
    const ping = pings()

    const counts = await runSweep({ ...env, DB: counted.db }, NOW, ping.fn)

    expect(counts).toEqual({ due: 40, sent: 40, skippedStale: 0, deferred: 0, removed: 0 })
    expect(ping.calls).toHaveLength(40)
    // dueDevices, dueSnoozes, the lookup of the snooze-only phones, one batch, countDue
    expect(counted.counter.calls).toBe(5)
  })

  it('an idle run reads twice and writes nothing', async () => {
    await insertDevice({ nextFireAt: NOW + HOUR })
    const counted = countingDb(env.DB)

    expect(await runSweep({ ...env, DB: counted.db }, NOW, pings().fn)).toEqual(ALL_ZERO)
    expect(counted.counter.calls).toBe(2)
  })
})

describe('countDue', () => {
  it('counts each phone once: due slot, due snooze, or both; not future or unscheduled ones', async () => {
    const both = await insertDevice({ nextFireAt: NOW - 1000 })
    await insertSnooze(both, NOW - 1000)
    await insertSnooze(both, NOW - 2000)
    const snoozeOnly = await insertDevice({ nextFireAt: NEXT_SLOT })
    await insertSnooze(snoozeOnly, NOW - 1000)
    await insertDevice({ nextFireAt: NOW - 1000 })
    const future = await insertDevice({ nextFireAt: NEXT_SLOT })
    await insertSnooze(future, NOW + 10 * MINUTE)
    await insertDevice({ nextFireAt: null })

    expect(await countDue(env.DB, NOW)).toBe(3)
  })

  it('counts a slot due exactly now and a snooze due exactly now', async () => {
    await insertDevice({ nextFireAt: NOW })
    const snoozed = await insertDevice({ nextFireAt: null })
    await insertSnooze(snoozed, NOW)

    expect(await countDue(env.DB, NOW)).toBe(2)
  })

  it('is 0 for an empty database', async () => {
    expect(await countDue(env.DB, NOW)).toBe(0)
  })
})

describe('runSweep: a rules or subscription change while pings are in flight', () => {
  it('a rules PUT keeps its own next_fire_at (the sweep only advances the revision it read)', async () => {
    const id = await insertDevice({ revision: 3 })
    const putNext = Date.UTC(2026, 11, 5, 9, 0, 0)
    const putWhilePinging: FetchFn = async () => {
      await updateRules(env.DB, id, { revision: 4, timeZone: 'Asia/Manila', rulesJson: JSON.stringify(DAILY), nextFireAt: putNext, nowMs: NOW })
      return new Response(null, { status: 201 })
    }

    await runSweep(env, NOW, putWhilePinging)

    const row = await mustGetDevice(id)
    expect(row.rules_revision).toBe(4)
    expect(row.next_fire_at).toBe(putNext)
    expect(row.last_seen_at).toBe(NOW) // the ping result itself is still recorded
  })

  it('recordPingStatements: next_fire_at is stored only while rules_revision is the one that was read', async () => {
    const stale = await insertDevice({ revision: 3, nextFireAt: SLOT })
    const current = await insertDevice({ revision: 3, nextFireAt: SLOT })
    const readStale = await mustGetDevice(stale)
    const readCurrent = await mustGetDevice(current)
    const putNext = NOW + 5 * MINUTE
    await updateRules(env.DB, stale, { revision: 4, timeZone: 'Asia/Manila', rulesJson: '[]', nextFireAt: putNext, nowMs: NOW })

    await env.DB.batch([
      ...recordPingStatements(env.DB, readStale, { result: 'retry', nextFireAt: NEXT_SLOT, nowMs: NOW }),
      ...recordPingStatements(env.DB, readCurrent, { result: 'retry', nextFireAt: NEXT_SLOT, nowMs: NOW }),
    ])

    expect(await mustGetDevice(stale)).toMatchObject({ next_fire_at: putNext, failure_count: 1 })
    expect(await mustGetDevice(current)).toMatchObject({ next_fire_at: NEXT_SLOT, failure_count: 1 })
  })

  it('recordPingStatements: an undefined nextFireAt leaves next_fire_at alone, null clears it', async () => {
    const keep = await insertDevice({ nextFireAt: NEXT_SLOT })
    const clear = await insertDevice({ nextFireAt: NEXT_SLOT })

    await env.DB.batch([
      ...recordPingStatements(env.DB, await mustGetDevice(keep), { result: 'ok', nowMs: NOW }),
      ...recordPingStatements(env.DB, await mustGetDevice(clear), { result: 'ok', nextFireAt: null, nowMs: NOW }),
    ])

    expect((await mustGetDevice(keep)).next_fire_at).toBe(NEXT_SLOT)
    expect((await mustGetDevice(clear)).next_fire_at).toBeNull()
  })

  it('recordPingStatements: a stale result with nothing to advance writes nothing', async () => {
    const id = await insertDevice()

    expect(recordPingStatements(env.DB, await mustGetDevice(id), { result: 'stale', nowMs: NOW })).toEqual([])
  })

  it('recordPingStatements: a failure is added in SQL, so a reset that landed meanwhile is not overwritten', async () => {
    const id = await insertDevice({ failureCount: 8 })
    const read = await mustGetDevice(id)
    const rotated = 'https://fcm.googleapis.com/fcm/send/rotated'
    await updateSubscription(env.DB, id, { endpoint: rotated, keys: { p256dh: 'P2', auth: 'A2' } }, NOW) // failure_count -> 0

    await env.DB.batch(recordPingStatements(env.DB, read, { result: 'retry', nextFireAt: NEXT_SLOT, nowMs: NOW }))

    expect(await mustGetDevice(id)).toMatchObject({ failure_count: 1, endpoint: rotated })
  })

  it('recordPingStatements: two writers working from the same read both count their failure', async () => {
    const id = await insertDevice({ failureCount: 2 })
    const read = await mustGetDevice(id)

    await env.DB.batch(recordPingStatements(env.DB, read, { result: 'retry', nowMs: NOW }))
    await env.DB.batch(recordPingStatements(env.DB, read, { result: 'retry', nowMs: NOW }))

    expect((await mustGetDevice(id)).failure_count).toBe(4)
  })

  it('a failed ping on an endpoint that was rotated meanwhile leaves the reset count (plus this failure) in place', async () => {
    const id = await insertDevice({ failureCount: 8 })
    const rotated = 'https://fcm.googleapis.com/fcm/send/rotated'
    const rotateWhilePinging: FetchFn = async () => {
      await updateSubscription(env.DB, id, { endpoint: rotated, keys: { p256dh: 'P2', auth: 'A2' } }, NOW)
      return new Response(null, { status: 500 })
    }

    await runSweep(env, NOW, rotateWhilePinging)

    expect(await mustGetDevice(id)).toMatchObject({ failure_count: 1, endpoint: rotated })
  })

  it('a phone whose subscription was rotated while its old endpoint answered 410 is kept, and still due on the new endpoint', async () => {
    const id = await insertDevice()
    const rotated = 'https://fcm.googleapis.com/fcm/send/rotated'
    const rotateWhilePinging: FetchFn = async () => {
      await updateSubscription(env.DB, id, { endpoint: rotated, keys: { p256dh: 'P2', auth: 'A2' } }, NOW)
      return new Response(null, { status: 410 })
    }
    const snooze = await insertSnooze(id, NOW + 10 * MINUTE)

    await runSweep(env, NOW, rotateWhilePinging)

    // The slot was not delivered to the new endpoint, so it stays due for the next minute's sweep.
    expect(await mustGetDevice(id)).toMatchObject({ endpoint: rotated, next_fire_at: SLOT })
    expect(await snoozeIds()).toEqual([snooze])
  })
})

describe('runSweep: ping timeout and redirects', () => {
  it('passes an abort signal and redirect: "manual" to every ping', async () => {
    await insertDevice()
    await insertDevice()
    const ping = pings()

    await runSweep(env, NOW, ping.fn)

    expect(ping.calls).toHaveLength(2)
    for (const { init } of ping.calls) {
      expect(init.redirect).toBe('manual')
      expect(init.signal).toBeInstanceOf(AbortSignal)
      expect(init.signal?.aborted).toBe(false)
      expect(init.method).toBe('POST')
      expect(new Headers(init.headers).get('TTL')).toBe('3600')
    }
    expect(ping.calls[0].init.signal).not.toBe(ping.calls[1].init.signal)
  })

  it('a timed-out ping counts as a failure and the phone moves on', async () => {
    const id = await insertDevice()
    const timedOut: FetchFn = async () => {
      throw new DOMException('The operation timed out.', 'TimeoutError')
    }

    const counts = await runSweep(env, NOW, timedOut)

    expect(counts).toMatchObject({ sent: 1, removed: 0 })
    expect(await mustGetDevice(id)).toMatchObject({ failure_count: 1, next_fire_at: NEXT_SLOT })
  })

  it('a redirect answer is a failure, not followed', async () => {
    const id = await insertDevice()
    const redirect = async () => new Response(null, { status: 302, headers: { Location: 'https://elsewhere.example/' } })

    await runSweep(env, NOW, redirect)

    expect((await mustGetDevice(id)).failure_count).toBe(1)
  })
})

describe('runSweep: VAPID configuration errors', () => {
  async function seedWork() {
    const id = await insertDevice()
    const snooze = await insertSnooze(id, NOW - 10_000)
    return { id, snooze }
  }

  async function expectNothingHappened(id: string, snooze: string, ping: { calls: unknown[] }) {
    expect(ping.calls).toHaveLength(0)
    expect(await mustGetDevice(id)).toMatchObject({ next_fire_at: SLOT, failure_count: 0, last_seen_at: 0 })
    expect(await snoozeIds()).toEqual([snooze])
  }

  it('an unparseable private key logs only the error class, sends and writes nothing', async () => {
    const { id, snooze } = await seedWork()
    env.VAPID_PRIVATE_KEY = '{"kty":"EC","d":"SECRET-KEY-BYTES'
    const ping = pings()

    const counts = await runSweep(env, NOW, ping.fn)

    expect(counts.sent).toBe(0)
    expect(logSpy.mock.calls).toEqual([['{"sweep":{"error":"SyntaxError"}}']])
    await expectNothingHappened(id, snooze, ping)
  })

  it('a missing private key logs the error class only', async () => {
    const { id, snooze } = await seedWork()
    env.VAPID_PRIVATE_KEY = ''
    const ping = pings()

    expect((await runSweep(env, NOW, ping.fn)).sent).toBe(0)
    expect(logSpy.mock.calls).toEqual([['{"sweep":{"error":"SyntaxError"}}']])
    await expectNothingHappened(id, snooze, ping)
  })

  it('valid JSON that is not a key logs the error class only', async () => {
    const { id, snooze } = await seedWork()
    env.VAPID_PRIVATE_KEY = '{"note":"not a key"}'
    const ping = pings()

    expect((await runSweep(env, NOW, ping.fn)).sent).toBe(0)
    expect(logSpy.mock.calls).toHaveLength(1)
    expect(String(logSpy.mock.calls[0][0])).toMatch(/^\{"sweep":\{"error":"[A-Za-z]+"\}\}$/)
    expect(String(logSpy.mock.calls[0][0])).not.toContain('not a key')
    await expectNothingHappened(id, snooze, ping)
  })

  it('a missing public key logs the error class only (it would otherwise delete every phone after 10 minutes)', async () => {
    const { id, snooze } = await seedWork()
    env.VAPID_PUBLIC_KEY = ''
    const ping = pings()

    expect((await runSweep(env, NOW, ping.fn)).sent).toBe(0)
    expect(logSpy.mock.calls).toEqual([['{"sweep":{"error":"VapidConfigError"}}']])
    await expectNothingHappened(id, snooze, ping)
  })

  it('a public key that does not belong to the private key logs the error class only', async () => {
    const { id, snooze } = await seedWork()
    env.VAPID_PUBLIC_KEY = (await testVapid()).publicKey
    const ping = pings()

    expect((await runSweep(env, NOW, ping.fn)).sent).toBe(0)
    expect(logSpy.mock.calls).toEqual([['{"sweep":{"error":"VapidConfigError"}}']])
    await expectNothingHappened(id, snooze, ping)
  })
})

describe('runSweep: logging', () => {
  it('the log line contains counts only, no endpoint or time zone', async () => {
    const id = await insertDevice({ timeZone: 'Asia/Manila' })
    await insertSnooze(id, NOW - 10_000)
    await insertDevice()

    const counts = await runSweep(env, NOW, pings((url) => (url.endsWith(id) ? 410 : 500)).fn)

    expect(logSpy).toHaveBeenCalledTimes(1)
    const line = String(logSpy.mock.calls[0][0])
    expect(JSON.parse(line)).toEqual({ sweep: counts })
    expect(Object.keys(counts).sort()).toEqual(['deferred', 'due', 'removed', 'sent', 'skippedStale'])
    for (const secret of ['fcm.googleapis.com', 'Asia/Manila', id, env.VAPID_PUBLIC_KEY, '410', '500']) {
      expect(line).not.toContain(secret)
    }
  })

  it('logs one counts line for an idle run too', async () => {
    await runSweep(env, NOW, pings().fn)

    expect(logSpy.mock.calls).toEqual([[JSON.stringify({ sweep: ALL_ZERO })]])
  })

  it('logs nothing else on a run where a ping throws', async () => {
    await insertDevice()

    await runSweep(env, NOW, pings(() => 'throw').fn)

    expect(logSpy).toHaveBeenCalledTimes(1)
  })
})
