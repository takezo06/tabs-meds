import { LIMITS, type TimeRule } from '@tabs-meds/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getSetting, setSetting } from '../data/settings'
import { db } from '../db/db'
import type { OutboxItem } from '../domain/types'
import { makeMed, resetDb } from '../test/db'
import type { FetchFn } from './api'
import { enqueue, flushOutbox, startOutboxTriggers } from './outbox'

const BASE = 'https://api.test'
const NOW = Date.parse('2026-12-11T09:00:00+08:00')
const dev = { deviceId: 'd6f1c0de-0000-4000-8000-000000000001', token: 'tok_SECRET-123', vapidKey: 'vapid' }
const S1 = 'a1b2c3d4-0000-4000-8000-0000000000aa'
const S2 = 'a1b2c3d4-0000-4000-8000-0000000000bb'

interface Call {
  url: string
  method: string | undefined
  authorization: string | null
  body: unknown
}

/** A FetchFn that records each call and answers with the next status from `statuses` (204 once they run out). */
function recorder(...statuses: (number | 'throw')[]) {
  const calls: Call[] = []
  const f: FetchFn = async (input, init) => {
    calls.push({
      url: input,
      method: init.method,
      authorization: new Headers(init.headers).get('Authorization'),
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
    })
    const status = statuses.shift() ?? 204
    if (status === 'throw') throw new TypeError('Failed to fetch')
    return status === 200 ? Response.json({ nextFireAt: null }) : new Response(null, { status })
  }
  return { calls, f }
}

type NewItem = { kind: 'putRules' } | { kind: 'putSubscription' } | { kind: 'createSnooze'; snoozeId: string; fireAt: number } | { kind: 'deleteSnooze'; snoozeId: string }

/** Writes an outbox row directly (no coalescing, no trigger). */
async function seed(item: NewItem, extra: Partial<Pick<OutboxItem, 'attempts' | 'nextAttemptAt'>> = {}): Promise<number> {
  return db.outbox.add({ ...item, createdAt: NOW, attempts: 0, nextAttemptAt: 0, ...extra } as OutboxItem)
}

const outbox = () => db.outbox.orderBy('id').toArray()

let logs: ReturnType<typeof vi.spyOn>[] = []

/** Everything logged so far, as one string. */
const logged = () => JSON.stringify(logs.flatMap((spy) => spy.mock.calls))

beforeEach(async () => {
  await resetDb()
  await setSetting('device', dev)
  vi.stubEnv('VITE_API_BASE', BASE)
  logs = (['log', 'info', 'warn', 'error'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}))
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  Reflect.deleteProperty(navigator, 'serviceWorker')
  // Nothing in these files may log an endpoint, a token, an id or a med name.
  for (const secret of [dev.token, dev.deviceId, S1, S2, 'api.test', 'push.example', 'Metformin']) {
    expect(logged()).not.toContain(secret)
  }
})

describe('enqueue', () => {
  it('does nothing when there is no device', async () => {
    await setSetting('device', null)
    await enqueue({ kind: 'putRules' }, NOW)
    expect(await outbox()).toEqual([])
  })

  it('stores an item due now, with no attempts', async () => {
    await enqueue({ kind: 'createSnooze', snoozeId: S1, fireAt: NOW + 600_000 }, NOW)
    expect(await outbox()).toEqual([
      { id: expect.any(Number), kind: 'createSnooze', snoozeId: S1, fireAt: NOW + 600_000, createdAt: NOW, attempts: 0, nextAttemptAt: NOW },
    ])
  })

  it('keeps one putRules and one putSubscription: a new one replaces the pending one', async () => {
    await enqueue({ kind: 'putRules' }, NOW)
    await enqueue({ kind: 'putSubscription' }, NOW)
    await seed({ kind: 'deleteSnooze', snoozeId: S1 })
    await enqueue({ kind: 'putRules' }, NOW + 1)
    await enqueue({ kind: 'putSubscription' }, NOW + 2)
    expect((await outbox()).map((item) => [item.kind, item.createdAt])).toEqual([
      ['deleteSnooze', NOW],
      ['putRules', NOW + 1],
      ['putSubscription', NOW + 2],
    ])
  })

  it('two quick putRules enqueues leave one', async () => {
    await Promise.all([enqueue({ kind: 'putRules' }, NOW), enqueue({ kind: 'putRules' }, NOW)])
    expect(await outbox()).toHaveLength(1)
  })

  it('a deleteSnooze cancels a pending createSnooze with the same id instead of queuing', async () => {
    await enqueue({ kind: 'createSnooze', snoozeId: S1, fireAt: NOW + 600_000 }, NOW)
    await enqueue({ kind: 'createSnooze', snoozeId: S2, fireAt: NOW + 600_000 }, NOW)
    await enqueue({ kind: 'deleteSnooze', snoozeId: S1 }, NOW)
    expect((await outbox()).map((item) => [item.kind, 'snoozeId' in item ? item.snoozeId : null])).toEqual([['createSnooze', S2]])
  })

  it('a deleteSnooze does not cancel a createSnooze that was already attempted: it queues behind it', async () => {
    await seed({ kind: 'createSnooze', snoozeId: S1, fireAt: NOW + 600_000 }, { attempts: 1, nextAttemptAt: NOW + 60_000 })
    await enqueue({ kind: 'deleteSnooze', snoozeId: S1 }, NOW)
    expect((await outbox()).map((item) => item.kind)).toEqual(['createSnooze', 'deleteSnooze'])

    // Once the create is sent (it may have reached the server before), the delete follows it.
    const { calls, f } = recorder(201, 204)
    expect(await flushOutbox(NOW + 60_000, f)).toEqual({ sent: 2, left: 0 })
    expect(calls.map((call) => call.method)).toEqual(['POST', 'DELETE'])
  })

  it('a deleteSnooze with no pending createSnooze is queued', async () => {
    await enqueue({ kind: 'deleteSnooze', snoozeId: S1 }, NOW)
    expect((await outbox()).map((item) => item.kind)).toEqual(['deleteSnooze'])
  })
})

describe('flushOutbox', () => {
  it('sends items in id order with the bearer token, deleting each on success', async () => {
    await seed({ kind: 'deleteSnooze', snoozeId: S1 })
    await seed({ kind: 'createSnooze', snoozeId: S2, fireAt: NOW + 600_000 })
    const { calls, f } = recorder(204, 201)
    expect(await flushOutbox(NOW, f)).toEqual({ sent: 2, left: 0 })
    expect(calls).toEqual([
      { url: `${BASE}/v1/devices/${dev.deviceId}/snoozes/${S1}`, method: 'DELETE', authorization: `Bearer ${dev.token}`, body: undefined },
      {
        url: `${BASE}/v1/devices/${dev.deviceId}/snoozes`,
        method: 'POST',
        authorization: `Bearer ${dev.token}`,
        body: { snoozeId: S2, fireAt: NOW + 600_000 },
      },
    ])
    expect(await outbox()).toEqual([])
  })

  it('builds putRules at flush time from the active meds current periods', async () => {
    await db.meds.bulkAdd([
      makeMed({
        periods: [
          { schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-11-01', from: 0, to: 1000 },
          { schedule: { kind: 'daily', times: ['21:00', '09:00'] }, startDate: '2026-12-01', endDate: '2026-12-20', from: 1000 },
        ],
      }),
      makeMed({ status: 'finished', periods: [{ schedule: { kind: 'daily', times: ['07:00'] }, startDate: '2026-11-01', from: 0, to: 5 }] }),
      makeMed({ periods: [{ schedule: { kind: 'asNeeded' }, startDate: '2026-12-01', from: 0 }] }),
      makeMed({ periods: [{ schedule: { kind: 'weekdays', days: [3, 1], times: ['10:00'] }, startDate: '2026-12-05', from: 0 }] }),
    ])
    await enqueue({ kind: 'putRules' }, NOW)
    const { calls, f } = recorder(200)
    expect(await flushOutbox(NOW, f)).toEqual({ sent: 1, left: 0 })

    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ url: `${BASE}/v1/devices/${dev.deviceId}/rules`, method: 'PUT', authorization: `Bearer ${dev.token}` })
    const body = calls[0].body as { revision: number; timeZone: string; rules: TimeRule[] }
    expect(body.revision).toBe(NOW)
    expect(body.timeZone).toBe('Asia/Manila')
    expect(body.rules).toHaveLength(2)
    expect(body.rules).toContainEqual({ kind: 'daily', times: ['09:00', '21:00'], startDate: '2026-12-01', endDate: '2026-12-20' })
    // No end date: no endDate key at all (the server rejects unknown or undefined fields).
    const weekdays = body.rules.find((rule) => rule.kind === 'weekdays')
    expect(Object.keys(weekdays ?? {}).sort()).toEqual(['days', 'kind', 'startDate', 'times'])
    expect(weekdays).toEqual({ kind: 'weekdays', days: [1, 3], times: ['10:00'], startDate: '2026-12-05' })
    expect(await getSetting('rulesRevision')).toBe(NOW)
  })

  it('putRules revision is max(now, rulesRevision + 1), stored back only after an ok', async () => {
    await setSetting('rulesRevision', NOW + 500)
    await seed({ kind: 'putRules' })
    const failing = recorder(503)
    await flushOutbox(NOW, failing.f)
    expect((failing.calls[0].body as { revision: number }).revision).toBe(NOW + 501)
    expect(await getSetting('rulesRevision')).toBe(NOW + 500)

    await db.outbox.toCollection().modify({ nextAttemptAt: 0 })
    const ok = recorder(200)
    await flushOutbox(NOW, ok.f)
    expect((ok.calls[0].body as { revision: number }).revision).toBe(NOW + 501)
    expect(await getSetting('rulesRevision')).toBe(NOW + 501)
  })

  it('an empty API base makes no request and keeps the item for later', async () => {
    vi.stubEnv('VITE_API_BASE', '')
    await seed({ kind: 'deleteSnooze', snoozeId: S1 })
    const { calls, f } = recorder()
    expect(await flushOutbox(NOW, f)).toEqual({ sent: 0, left: 1 })
    expect(calls).toHaveLength(0)
    expect(await outbox()).toMatchObject([{ attempts: 1 }])
  })

  it.each([
    [0, 60_000],
    [1, 120_000],
    [2, 240_000],
    [5, 1_920_000],
    [6, 3_600_000], // 30 s x 2^7 = 3,840 s, capped at 1 h
    [40, 3_600_000],
  ])('backs off a retry: after %i attempts, the next try is %i ms later', async (attempts, delay) => {
    await seed({ kind: 'deleteSnooze', snoozeId: S1 }, { attempts })
    const { f } = recorder(503)
    expect(await flushOutbox(NOW, f)).toEqual({ sent: 0, left: 1 })
    expect(await outbox()).toMatchObject([{ attempts: attempts + 1, nextAttemptAt: NOW + delay }])
  })

  it('a retry (429/5xx) backs off that item and goes on to the next', async () => {
    await seed({ kind: 'deleteSnooze', snoozeId: S1 })
    await seed({ kind: 'deleteSnooze', snoozeId: S2 })
    const { calls, f } = recorder(429, 204)
    expect(await flushOutbox(NOW, f)).toEqual({ sent: 1, left: 1 })
    expect(calls).toHaveLength(2)
    expect(await outbox()).toMatchObject([{ snoozeId: S1, attempts: 1, nextAttemptAt: NOW + 60_000 }])
  })

  it('stops at the first network failure, leaving later items untouched', async () => {
    await seed({ kind: 'deleteSnooze', snoozeId: S1 })
    await seed({ kind: 'deleteSnooze', snoozeId: S2 })
    const { calls, f } = recorder('throw')
    expect(await flushOutbox(NOW, f)).toEqual({ sent: 0, left: 2 })
    expect(calls).toHaveLength(1)
    expect(await outbox()).toMatchObject([
      { snoozeId: S1, attempts: 1, nextAttemptAt: NOW + 60_000 },
      { snoozeId: S2, attempts: 0, nextAttemptAt: 0 },
    ])
  })

  it('skips items whose next attempt is still ahead', async () => {
    await seed({ kind: 'deleteSnooze', snoozeId: S1 }, { attempts: 2, nextAttemptAt: NOW + 1 })
    const { calls, f } = recorder()
    expect(await flushOutbox(NOW, f)).toEqual({ sent: 0, left: 1 })
    expect(calls).toHaveLength(0)
  })

  it('Review Focus 5: a 404 turns reminders off: device null and the whole outbox cleared', async () => {
    await seed({ kind: 'deleteSnooze', snoozeId: S1 })
    await seed({ kind: 'deleteSnooze', snoozeId: S2 })
    await seed({ kind: 'putRules' })
    const { calls, f } = recorder(404)
    expect(await flushOutbox(NOW, f)).toEqual({ sent: 0, left: 0 })
    expect(calls).toHaveLength(1)
    expect(await getSetting('device')).toBeNull()
    expect(await outbox()).toEqual([])
    expect(logged()).toContain('gone')
  })

  it('a 401 is gone too', async () => {
    await seed({ kind: 'putSubscription' })
    await seed({ kind: 'deleteSnooze', snoozeId: S1 })
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: workerWith(subscriptionJson) })
    const { f } = recorder(401)
    await flushOutbox(NOW, f)
    expect(await getSetting('device')).toBeNull()
    expect(await outbox()).toEqual([])
  })

  it('a 404 for a device that was replaced meanwhile keeps the new device and the outbox', async () => {
    const newDev = { deviceId: 'd6f1c0de-0000-4000-8000-000000000002', token: 'tok_NEW-456', vapidKey: 'vapid' }
    await seed({ kind: 'deleteSnooze', snoozeId: S1 })
    await seed({ kind: 'deleteSnooze', snoozeId: S2 })
    const f: FetchFn = async () => {
      await setSetting('device', newDev) // the phone registered again while the request was out
      return new Response(null, { status: 404 })
    }
    await flushOutbox(NOW, f)
    expect(await getSetting('device')).toEqual(newDev)
    expect(await outbox()).toHaveLength(2)
    expect(logged()).not.toContain(newDev.token)
    expect(logged()).not.toContain(newDev.deviceId)
  })

  it('Review Focus 5: a 400 drops that item (logging its kind only) and the next item is still sent', async () => {
    await seed({ kind: 'createSnooze', snoozeId: S1, fireAt: NOW + 600_000 })
    await seed({ kind: 'deleteSnooze', snoozeId: S2 })
    const { calls, f } = recorder(400, 204)
    expect(await flushOutbox(NOW, f)).toEqual({ sent: 1, left: 0 })
    expect(calls.map((call) => call.method)).toEqual(['POST', 'DELETE'])
    expect(await outbox()).toEqual([])
    expect(await getSetting('device')).toEqual(dev)
    expect(logged()).toContain('createSnooze')
    expect(logged()).toContain('rejected')
  })

  it.each([
    ['under a minute away', NOW + LIMITS.snoozeMinAheadMs - 1],
    ['already past', NOW - 1],
    ['more than 24 hours away', NOW + LIMITS.snoozeMaxAheadMs + 1],
  ])('drops a createSnooze whose fireAt is %s, without a request', async (_, fireAt) => {
    await seed({ kind: 'createSnooze', snoozeId: S1, fireAt })
    const { calls, f } = recorder()
    expect(await flushOutbox(NOW, f)).toEqual({ sent: 0, left: 0 })
    expect(calls).toHaveLength(0)
  })

  it('sends a createSnooze exactly one minute or exactly 24 hours away', async () => {
    await seed({ kind: 'createSnooze', snoozeId: S1, fireAt: NOW + LIMITS.snoozeMinAheadMs })
    await seed({ kind: 'createSnooze', snoozeId: S2, fireAt: NOW + LIMITS.snoozeMaxAheadMs })
    const { calls, f } = recorder(201, 201)
    expect(await flushOutbox(NOW, f)).toEqual({ sent: 2, left: 0 })
    expect(calls).toHaveLength(2)
  })

  it('putSubscription sends the current push subscription, read at flush time', async () => {
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: workerWith(subscriptionJson) })
    await seed({ kind: 'putSubscription' })
    const { calls, f } = recorder(204)
    expect(await flushOutbox(NOW, f)).toEqual({ sent: 1, left: 0 })
    expect(calls).toEqual([
      {
        url: `${BASE}/v1/devices/${dev.deviceId}/subscription`,
        method: 'PUT',
        authorization: `Bearer ${dev.token}`,
        body: { subscription: { endpoint: subscriptionJson.endpoint, keys: subscriptionJson.keys } },
      },
    ])
  })

  it('R99: inside the service worker, putSubscription reads the subscription from self.registration', async () => {
    vi.stubGlobal(
      'ServiceWorkerGlobalScope',
      class {
        static [Symbol.hasInstance]() {
          return true // this test's global scope plays the worker's
        }
      },
    )
    vi.stubGlobal('registration', { pushManager: { getSubscription: async () => ({ toJSON: () => subscriptionJson }) } })
    // The page's container is not used there (a worker has no navigator.serviceWorker registration of its own).
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: workerWith(null) })
    await seed({ kind: 'putSubscription' })
    const { calls, f } = recorder(204)
    expect(await flushOutbox(NOW, f)).toEqual({ sent: 1, left: 0 })
    expect(calls.map((call) => call.body)).toEqual([{ subscription: { endpoint: subscriptionJson.endpoint, keys: subscriptionJson.keys } }])
  })

  it('drops a putSubscription without a request when there is no service worker or no subscription', async () => {
    await seed({ kind: 'putSubscription' })
    const { calls, f } = recorder()
    expect(await flushOutbox(NOW, f)).toEqual({ sent: 0, left: 0 })

    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: workerWith(null) })
    await seed({ kind: 'putSubscription' })
    expect(await flushOutbox(NOW, f)).toEqual({ sent: 0, left: 0 })
    expect(calls).toHaveLength(0)
  })

  it('overlapping calls never run in parallel: each item is sent once', async () => {
    await seed({ kind: 'deleteSnooze', snoozeId: S1 })
    await seed({ kind: 'deleteSnooze', snoozeId: S2 })
    const { calls, f } = recorder()
    await Promise.all([flushOutbox(NOW, f), flushOutbox(NOW, f), flushOutbox(NOW, f)])
    expect(calls.map((call) => call.url)).toEqual([
      `${BASE}/v1/devices/${dev.deviceId}/snoozes/${S1}`,
      `${BASE}/v1/devices/${dev.deviceId}/snoozes/${S2}`,
    ])
  })

  it('a flush asked for while one runs runs once more after it', async () => {
    await seed({ kind: 'deleteSnooze', snoozeId: S1 })
    let release = () => {}
    const { calls, f: record } = recorder()
    const f: FetchFn = async (input, init) => {
      const response = await record(input, init)
      if (calls.length === 1) await new Promise<void>((resolve) => (release = resolve))
      return response
    }
    const first = flushOutbox(NOW, f)
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    await seed({ kind: 'deleteSnooze', snoozeId: S2 })
    const second = flushOutbox(NOW, f)
    release()
    await Promise.all([first, second])
    expect(calls).toHaveLength(2)
    expect(await outbox()).toEqual([])
  })

  it('a deleteSnooze for a createSnooze already being sent is queued, and sent after it', async () => {
    await enqueue({ kind: 'createSnooze', snoozeId: S1, fireAt: NOW + 600_000 }, NOW)
    let release = () => {}
    const { calls, f: record } = recorder(201, 204)
    const f: FetchFn = async (input, init) => {
      const response = await record(input, init)
      if (calls.length === 1) await new Promise<void>((resolve) => (release = resolve))
      return response
    }
    const flushing = flushOutbox(NOW, f)
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    await enqueue({ kind: 'deleteSnooze', snoozeId: S1 }, NOW)
    expect((await outbox()).map((item) => item.kind)).toEqual(['createSnooze', 'deleteSnooze'])
    release()
    await flushing
    await flushOutbox(NOW, f)
    expect(calls.map((call) => call.method)).toEqual(['POST', 'DELETE'])
    expect(await outbox()).toEqual([])
  })

  it('R99: an item is marked attempted, with its backoff, before its request goes out', async () => {
    await enqueue({ kind: 'createSnooze', snoozeId: S1, fireAt: NOW + 600_000 }, NOW)
    let release = () => {}
    const { calls, f: record } = recorder(201)
    const f: FetchFn = async (input, init) => {
      const response = await record(input, init)
      await new Promise<void>((resolve) => (release = resolve))
      return response
    }
    const flushing = flushOutbox(NOW, f)
    try {
      await vi.waitFor(() => expect(calls).toHaveLength(1))
      // While the request is out (a page killed now keeps this row), the create counts as tried.
      expect(await outbox()).toMatchObject([{ kind: 'createSnooze', attempts: 1, nextAttemptAt: NOW + 60_000 }])
      // So its delete queues behind it instead of cancelling it.
      await enqueue({ kind: 'deleteSnooze', snoozeId: S1 }, NOW)
      expect((await outbox()).map((item) => item.kind)).toEqual(['createSnooze', 'deleteSnooze'])
    } finally {
      release() // a failed expectation must not leave the flush running for the next tests
    }
    expect(await flushing).toEqual({ sent: 1, left: 1 })
  })

  it('R99: a create tried by an earlier page (attempts 1, not being sent) is not cancelled by its delete', async () => {
    // What a page killed mid-request leaves behind: the mark was written before the request.
    await seed({ kind: 'createSnooze', snoozeId: S1, fireAt: NOW + 600_000 }, { attempts: 1, nextAttemptAt: NOW + 60_000 })
    await enqueue({ kind: 'deleteSnooze', snoozeId: S1 }, NOW)
    expect((await outbox()).map((item) => item.kind)).toEqual(['createSnooze', 'deleteSnooze'])
  })

  it('R99: a create cancelled by its delete before the flush reaches it is never sent', async () => {
    await enqueue({ kind: 'createSnooze', snoozeId: S1, fireAt: NOW + 600_000 }, NOW)
    await enqueue({ kind: 'deleteSnooze', snoozeId: S1 }, NOW)
    const { calls, f } = recorder()
    expect(await flushOutbox(NOW, f)).toEqual({ sent: 0, left: 0 })
    expect(calls).toHaveLength(0)
  })

  it('a deleteSnooze waits while an earlier createSnooze for the same id is still queued', async () => {
    await seed({ kind: 'createSnooze', snoozeId: S1, fireAt: NOW + 600_000 }, { attempts: 1, nextAttemptAt: NOW + 1 })
    await seed({ kind: 'deleteSnooze', snoozeId: S1 })
    const { calls, f } = recorder()
    expect(await flushOutbox(NOW, f)).toEqual({ sent: 0, left: 2 })
    expect(calls).toHaveLength(0)
  })

  it('a rerun uses the latest requested now, so an item enqueued at that time is sent by it', async () => {
    await seed({ kind: 'deleteSnooze', snoozeId: S1 })
    let release = () => {}
    const { calls, f: record } = recorder()
    const f: FetchFn = async (input, init) => {
      const response = await record(input, init)
      if (calls.length === 1) await new Promise<void>((resolve) => (release = resolve))
      return response
    }
    const first = flushOutbox(NOW, f)
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    const second = flushOutbox(NOW, f)
    const later = NOW + 5_000
    await enqueue({ kind: 'createSnooze', snoozeId: S2, fireAt: later + 600_000 }, later) // due at `later`
    const third = flushOutbox(later, f)
    release()
    await Promise.all([first, second, third])
    expect(calls.map((call) => call.method)).toEqual(['DELETE', 'POST'])
    expect(await outbox()).toEqual([])
  })

  it('a Dexie error during a flush rejects it, logs the error name only, and the next flush still works', async () => {
    const quota = Object.assign(new Error(`disk full near ${S1}`), { name: 'QuotaExceededError' })
    await seed({ kind: 'createSnooze', snoozeId: S1, fireAt: NOW + 600_000 })
    vi.spyOn(db.outbox, 'update').mockRejectedValueOnce(quota)
    const failing = recorder(503)
    await expect(flushOutbox(NOW, failing.f)).rejects.toBe(quota)

    // `sending` was reset: the never-attempted create can still be cancelled by its delete.
    await enqueue({ kind: 'deleteSnooze', snoozeId: S1 }, NOW)
    expect(await outbox()).toEqual([])

    // `running` was reset: the next flush runs.
    await seed({ kind: 'deleteSnooze', snoozeId: S2 })
    const ok = recorder(204)
    expect(await flushOutbox(NOW, ok.f)).toEqual({ sent: 1, left: 0 })
  })

  it('a trigger flush that fails on a Dexie error logs the error name only', async () => {
    const quota = Object.assign(new Error(`disk full near ${S1}`), { name: 'QuotaExceededError' })
    await seed({ kind: 'createSnooze', snoozeId: S1, fireAt: Date.now() + 600_000 })
    vi.spyOn(db.outbox, 'update').mockRejectedValueOnce(quota)
    vi.stubGlobal('fetch', recorder(503).f)
    const stop = startOutboxTriggers()
    await vi.waitFor(() => expect(console.error).toHaveBeenCalledWith('Outbox flush failed:', 'QuotaExceededError'))
    stop()
  })

  it('does nothing without a device', async () => {
    await seed({ kind: 'deleteSnooze', snoozeId: S1 })
    await setSetting('device', null)
    const { calls, f } = recorder()
    expect(await flushOutbox(NOW, f)).toEqual({ sent: 0, left: 1 })
    expect(calls).toHaveLength(0)
  })
})

describe('one flush across tabs and the service worker', () => {
  it('sends while holding the outbox Web Lock, so two contexts never send the same item at once', async () => {
    let held = false
    const names: string[] = []
    const request = vi.fn(async (name: string, run: () => Promise<unknown>) => {
      names.push(name)
      held = true
      try {
        return await run()
      } finally {
        held = false
      }
    })
    Object.defineProperty(navigator, 'locks', { value: { request }, configurable: true })
    try {
      await seed({ kind: 'deleteSnooze', snoozeId: S1 })
      const heldWhenSent: boolean[] = []
      const f: FetchFn = async () => {
        heldWhenSent.push(held)
        return new Response(null, { status: 204 })
      }

      expect(await flushOutbox(NOW, f)).toEqual({ sent: 1, left: 0 })
      expect(names).toEqual(['tabs-meds-outbox'])
      expect(heldWhenSent).toEqual([true])
    } finally {
      Reflect.deleteProperty(navigator, 'locks')
    }
  })

  it('without Web Locks (an older browser), it still sends', async () => {
    expect('locks' in navigator).toBe(false)
    await seed({ kind: 'deleteSnooze', snoozeId: S1 })
    expect(await flushOutbox(NOW, recorder().f)).toEqual({ sent: 1, left: 0 })
  })
})

describe('startOutboxTriggers', () => {
  it('flushes on start, when online, when visible and after an enqueue, until stopped', async () => {
    const { calls, f } = recorder()
    vi.stubGlobal('fetch', f)
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')

    await seed({ kind: 'deleteSnooze', snoozeId: S1 })
    const stop = startOutboxTriggers()
    await vi.waitFor(() => expect(calls).toHaveLength(1))

    await seed({ kind: 'deleteSnooze', snoozeId: S1 })
    window.dispatchEvent(new Event('online'))
    await vi.waitFor(() => expect(calls).toHaveLength(2))

    await seed({ kind: 'deleteSnooze', snoozeId: S1 })
    visibility.mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    await settle()
    expect(calls).toHaveLength(2)
    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.waitFor(() => expect(calls).toHaveLength(3))

    await enqueue({ kind: 'deleteSnooze', snoozeId: S2 }, Date.now())
    await vi.waitFor(() => expect(calls).toHaveLength(4))
    await vi.waitFor(async () => expect(await outbox()).toEqual([]))

    stop()
    await seed({ kind: 'deleteSnooze', snoozeId: S1 })
    window.dispatchEvent(new Event('online'))
    document.dispatchEvent(new Event('visibilitychange'))
    await enqueue({ kind: 'deleteSnooze', snoozeId: S2 }, Date.now())
    await settle()
    expect(calls).toHaveLength(4)
  })
})

describe('startOutboxTriggers retries', () => {
  it('when the browser comes back online, an item that failed while offline goes out at once, not after its backoff', async () => {
    const { calls, f } = recorder()
    vi.stubGlobal('fetch', f)
    // As a flush while offline leaves it: tried once, its next attempt a minute away.
    await seed({ kind: 'createSnooze', snoozeId: S1, fireAt: Date.now() + 600_000 }, { attempts: 1, nextAttemptAt: Date.now() + 60_000 })
    const stop = startOutboxTriggers()
    try {
      await settle()
      expect(calls).toHaveLength(0) // not due yet

      window.dispatchEvent(new Event('online'))

      await vi.waitFor(() => expect(calls).toHaveLength(1))
      expect(calls[0].url).toBe(`${BASE}/v1/devices/${dev.deviceId}/snoozes`)
      await vi.waitFor(async () => expect(await outbox()).toEqual([]))
    } finally {
      stop()
    }
  })

  it('an item left waiting out its backoff is sent when the backoff ends, with no other trigger', async () => {
    const { calls, f } = recorder()
    vi.stubGlobal('fetch', f)
    await seed({ kind: 'deleteSnooze', snoozeId: S1 }, { attempts: 1, nextAttemptAt: Date.now() + 1_000 })
    const stop = startOutboxTriggers()
    try {
      await settle()
      expect(calls).toHaveLength(0)

      await vi.waitFor(() => expect(calls).toHaveLength(1), { timeout: 4_000 })
      await vi.waitFor(async () => expect(await outbox()).toEqual([]))
    } finally {
      stop()
    }
  })

  it('a deleteSnooze held behind its tried createSnooze goes out right after it, when the create is due', async () => {
    const { calls, f } = recorder()
    vi.stubGlobal('fetch', f)
    await seed({ kind: 'createSnooze', snoozeId: S1, fireAt: Date.now() + 600_000 }, { attempts: 1, nextAttemptAt: Date.now() + 1_000 })
    await seed({ kind: 'deleteSnooze', snoozeId: S1 })
    const stop = startOutboxTriggers()
    try {
      await settle()
      expect(calls).toHaveLength(0) // the delete waits for its create

      await vi.waitFor(() => expect(calls).toHaveLength(2), { timeout: 4_000 })
      expect(calls.map((call) => call.method)).toEqual(['POST', 'DELETE'])
    } finally {
      stop()
    }
  })

  it('after a flush that fails on a Dexie error, it tries again later', async () => {
    const quota = Object.assign(new Error('disk full'), { name: 'QuotaExceededError' })
    vi.spyOn(db.outbox, 'update').mockRejectedValueOnce(quota)
    const timers = vi.spyOn(globalThis, 'setTimeout')
    vi.stubGlobal('fetch', recorder().f)
    await seed({ kind: 'deleteSnooze', snoozeId: S1 })
    const stop = startOutboxTriggers()
    try {
      await vi.waitFor(() => expect(console.error).toHaveBeenCalledWith('Outbox flush failed:', 'QuotaExceededError'))
      expect(timers).toHaveBeenCalledWith(expect.any(Function), 30_000)
    } finally {
      stop()
    }
  })

  it('back online while an item is on its way, a send that then fails for want of a network is due at once and sent again', async () => {
    let fail: (error: Error) => void = () => {}
    const calls: string[] = []
    vi.stubGlobal('fetch', (url: string) => {
      calls.push(url)
      // The first request was made offline: it fails only after the browser is back online.
      if (calls.length === 1) return new Promise<Response>((_, reject) => (fail = reject))
      return Promise.resolve(new Response(null, { status: 204 }))
    })
    await seed({ kind: 'createSnooze', snoozeId: S1, fireAt: Date.now() + 600_000 })
    const stop = startOutboxTriggers()
    try {
      await vi.waitFor(() => expect(calls).toHaveLength(1)) // on its way, its backoff written
      window.dispatchEvent(new Event('online'))
      await settle()
      fail(new TypeError('Failed to fetch'))

      await vi.waitFor(() => expect(calls).toHaveLength(2))
      expect(calls[1]).toBe(`${BASE}/v1/devices/${dev.deviceId}/snoozes`)
      await vi.waitFor(async () => expect(await outbox()).toEqual([]))
      await settle()
      expect(calls).toHaveLength(2) // once more, not in a loop
    } finally {
      stop()
    }
  })

  it('a reconnect gives one immediate retry: if that fails too, with no new online, the item waits out its backoff', async () => {
    let fail: (error: Error) => void = () => {}
    const calls: string[] = []
    vi.stubGlobal('fetch', (url: string) => {
      calls.push(url)
      // The first request is on its way when the browser comes online; the retry fails at once.
      if (calls.length === 1) return new Promise<Response>((_, reject) => (fail = reject))
      return Promise.reject(new TypeError('Failed to fetch'))
    })
    await seed({ kind: 'createSnooze', snoozeId: S1, fireAt: Date.now() + 600_000 })
    const stop = startOutboxTriggers()
    try {
      await vi.waitFor(() => expect(calls).toHaveLength(1))
      window.dispatchEvent(new Event('online'))
      await settle()
      fail(new TypeError('Failed to fetch'))

      await vi.waitFor(() => expect(calls).toHaveLength(2)) // the one immediate retry
      await settle()
      expect(calls).toHaveLength(2)
      const [item] = await outbox()
      expect(item.attempts).toBe(2)
      expect(item.nextAttemptAt).toBeGreaterThan(Date.now() + 60_000) // attempts 2: a 120 s backoff
    } finally {
      stop()
    }
  })

  it('back online leaves the backoff of the item being sent: a send the server then fails (503) is not repeated at once', async () => {
    let release: (response: Response) => void = () => {}
    const calls: string[] = []
    vi.stubGlobal('fetch', (url: string) => {
      calls.push(url)
      return new Promise<Response>((resolve) => (release = resolve))
    })
    await seed({ kind: 'deleteSnooze', snoozeId: S1 })
    const stop = startOutboxTriggers()
    try {
      await vi.waitFor(() => expect(calls).toHaveLength(1)) // on its way, its backoff written
      window.dispatchEvent(new Event('online'))
      await settle()
      release(new Response(null, { status: 503 }))
      await settle()
      await settle()
      expect(calls).toHaveLength(1)
      const [item] = await outbox()
      expect(item.nextAttemptAt).toBeGreaterThan(Date.now() + 30_000)
    } finally {
      stop()
    }
  })

  it('stop cancels a pending retry', async () => {
    const { calls, f } = recorder()
    vi.stubGlobal('fetch', f)
    await seed({ kind: 'deleteSnooze', snoozeId: S1 }, { attempts: 1, nextAttemptAt: Date.now() + 300 })
    const stop = startOutboxTriggers()
    await settle()
    stop()

    await new Promise((resolve) => setTimeout(resolve, 700))
    expect(calls).toHaveLength(0)
    expect(await outbox()).toHaveLength(1)
  })
})

describe('startOutboxTriggers inside a caller transaction', () => {
  it('an enqueue nested in a caller transaction still flushes, outside that transaction', async () => {
    const { calls, f } = recorder(200)
    vi.stubGlobal('fetch', f)
    await db.meds.add(makeMed())
    const stop = startOutboxTriggers()
    try {
      await settle() // the start flush is over: the enqueue's flush starts at once, not as a rerun
      // A caller that stores and queues all or nothing, and goes on working in its transaction
      // after the enqueue (webPush enable()): the flush must not run inside it.
      await db.transaction('rw', db.settings, db.outbox, async () => {
        await enqueue({ kind: 'putRules' }, Date.now())
        await setSetting('lastTimeZone', 'Asia/Manila')
        await db.outbox.count()
      })
      await vi.waitFor(() => expect(calls).toHaveLength(1))
      await vi.waitFor(async () => expect(await outbox()).toEqual([]))
      expect(console.error).not.toHaveBeenCalled()
    } finally {
      stop()
    }
  })
})

const subscriptionJson = { endpoint: 'https://push.example/abc', expirationTime: null, keys: { p256dh: 'p256', auth: 'auth' } }

/** A navigator.serviceWorker whose registration has `json` as its push subscription (or none). */
function workerWith(json: typeof subscriptionJson | null) {
  const registration = {
    pushManager: { getSubscription: async () => (json === null ? null : { toJSON: () => json }) },
  }
  return { getRegistration: async () => registration, ready: Promise.resolve(registration) }
}

/** Lets pending work (timers, IndexedDB callbacks) run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50))
