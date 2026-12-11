// @vitest-environment node
// Worker code: no DOM, as in a service worker.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { logDose } from '../data/logs'
import { getSetting, setSetting } from '../data/settings'
import { snoozeDose } from '../data/snoozes'
import { db } from '../db/db'
import { enqueue, flushOutbox } from '../sync/outbox'
import { makeLog, makeMed, makeSnooze, resetDb } from '../test/db'
import { followTimeZone, noteData, renewSubscription, snoozeDoses, takeDoses } from './handlers'

// What the service worker does when a reminder is tapped, or when the browser renews the push
// subscription. The outbox runs for real (no API base in tests, so nothing is sent); spied on to
// see what each handler queues and that it flushes.
vi.mock('../sync/outbox', { spy: true })
// Real data calls, spied on so a test can make one dose's write fail.
vi.mock('../data/logs', { spy: true })
vi.mock('../data/snoozes', { spy: true })

/** A failed write as IndexedDB reports it: only its name may be logged. */
const quotaError = () => Object.assign(new Error('Metformin did not fit'), { name: 'QuotaExceededError' })

const at = (iso: string): number => Date.parse(iso)
const SLOT = at('2026-12-05T08:00:00+08:00')
const NOW = at('2026-12-05T08:01:00+08:00')
const DEVICE = { deviceId: 'device-1', token: 'token-1', vapidKey: 'BAAB_w' } // bytes 04 00 01 ff, base64url

beforeEach(async () => {
  await resetDb()
  vi.clearAllMocks()
})

describe('noteData', () => {
  it("reads the doses and the page from a notification's data", () => {
    const data = { doses: [{ medId: 'a', slotAt: SLOT }], url: '/missed' }

    expect(noteData(data)).toStrictEqual(data)
  })

  it('reads anything else as no doses and Today', () => {
    for (const data of [null, undefined, 'x', { doses: 'x', url: '/elsewhere' }, { doses: [{ medId: 1, slotAt: 'x' }] }]) {
      expect(noteData(data)).toStrictEqual({ doses: [], url: '/today' })
    }
  })
})

describe('takeDoses', () => {
  it('logs each dose as taken now and flushes the outbox', async () => {
    const metformin = makeMed()
    const vitaminD = makeMed({ name: 'Vitamin D' })
    await db.meds.bulkAdd([metformin, vitaminD])

    await takeDoses(
      [
        { medId: metformin.id, slotAt: SLOT },
        { medId: vitaminD.id, slotAt: SLOT },
      ],
      NOW,
    )

    const logs = await db.doseLogs.toArray()
    expect(logs.map(({ medId, slotAt, action, at }) => ({ medId, slotAt, action, at }))).toEqual(
      expect.arrayContaining([
        { medId: metformin.id, slotAt: SLOT, action: 'taken', at: NOW },
        { medId: vitaminD.id, slotAt: SLOT, action: 'taken', at: NOW },
      ]),
    )
    expect(logs).toHaveLength(2)
    expect(flushOutbox).toHaveBeenCalledWith(NOW)
  })

  it('leaves alone a dose the app logged meanwhile', async () => {
    const med = makeMed()
    const skipped = makeLog({ medId: med.id, slotAt: SLOT, action: 'skipped', at: SLOT + 30_000 })
    await db.meds.add(med)
    await db.doseLogs.add(skipped)

    await takeDoses([{ medId: med.id, slotAt: SLOT }], NOW)

    expect(await db.doseLogs.toArray()).toStrictEqual([skipped])
  })

  it('logs nothing for a med deleted since the reminder', async () => {
    await takeDoses([{ medId: 'gone', slotAt: SLOT }], NOW)

    expect(await db.doseLogs.count()).toBe(0)
  })

  it("cancels the dose's snoozes on the server too", async () => {
    const med = makeMed()
    const snooze = makeSnooze({ medId: med.id, slotAt: SLOT })
    await db.meds.add(med)
    await db.snoozes.add(snooze)
    await setSetting('device', DEVICE)

    await takeDoses([{ medId: med.id, slotAt: SLOT }], NOW)

    expect(await db.snoozes.count()).toBe(0)
    expect(enqueue).toHaveBeenCalledWith({ kind: 'deleteSnooze', snoozeId: snooze.id }, NOW)
    expect((await db.outbox.toArray()).map((item) => item.kind)).toStrictEqual(['deleteSnooze'])
    expect(vi.mocked(flushOutbox).mock.invocationCallOrder[0]).toBeGreaterThan(vi.mocked(enqueue).mock.invocationCallOrder[0])
  })

  it('still logs the other doses, and flushes, when one dose fails to save', async () => {
    const metformin = makeMed()
    const vitaminD = makeMed({ name: 'Vitamin D' })
    await db.meds.bulkAdd([metformin, vitaminD])
    vi.mocked(logDose).mockRejectedValueOnce(quotaError())
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})

    await takeDoses(
      [
        { medId: metformin.id, slotAt: SLOT },
        { medId: vitaminD.id, slotAt: SLOT },
      ],
      NOW,
    )

    expect((await db.doseLogs.toArray()).map(({ medId }) => medId)).toStrictEqual([vitaminD.id])
    expect(flushOutbox).toHaveBeenCalledWith(NOW)
    expect(logged.mock.calls).toStrictEqual([['Reminder action failed:', 'taken', 'QuotaExceededError']])
    logged.mockRestore()
  })

  it('logs each dose once when Taken is pressed twice at the same time', async () => {
    const metformin = makeMed()
    const vitaminD = makeMed({ name: 'Vitamin D' })
    await db.meds.bulkAdd([metformin, vitaminD])
    const doses = [
      { medId: metformin.id, slotAt: SLOT },
      { medId: vitaminD.id, slotAt: SLOT },
    ]

    await Promise.all([takeDoses(doses, NOW), takeDoses(doses, NOW)])

    const logs = await db.doseLogs.toArray()
    expect(logs.map(({ medId }) => medId).sort()).toStrictEqual([metformin.id, vitaminD.id].sort())
    expect(vi.mocked(logDose)).toHaveBeenCalledTimes(2)
  })
})

describe('snoozeDoses', () => {
  it('snoozes each dose for 10 minutes and tells the server', async () => {
    const metformin = makeMed()
    const vitaminD = makeMed({ name: 'Vitamin D' })
    await db.meds.bulkAdd([metformin, vitaminD])
    await setSetting('device', DEVICE)

    await snoozeDoses(
      [
        { medId: metformin.id, slotAt: SLOT },
        { medId: vitaminD.id, slotAt: SLOT },
      ],
      NOW,
    )

    const snoozes = await db.snoozes.toArray()
    expect(snoozes.map(({ medId, slotAt, fireAt }) => ({ medId, slotAt, fireAt }))).toEqual(
      expect.arrayContaining([
        { medId: metformin.id, slotAt: SLOT, fireAt: NOW + 10 * 60_000 },
        { medId: vitaminD.id, slotAt: SLOT, fireAt: NOW + 10 * 60_000 },
      ]),
    )
    for (const snooze of snoozes) {
      expect(enqueue).toHaveBeenCalledWith({ kind: 'createSnooze', snoozeId: snooze.id, fireAt: snooze.fireAt }, NOW)
    }
    expect(flushOutbox).toHaveBeenCalledWith(NOW)
  })

  it('leaves alone a dose already logged, and a med deleted since', async () => {
    const med = makeMed()
    await db.meds.add(med)
    await db.doseLogs.add(makeLog({ medId: med.id, slotAt: SLOT }))

    await snoozeDoses(
      [
        { medId: med.id, slotAt: SLOT },
        { medId: 'gone', slotAt: SLOT },
      ],
      NOW,
    )

    expect(await db.snoozes.count()).toBe(0)
    expect(enqueue).not.toHaveBeenCalled()
  })

  it('still snoozes the other doses, and flushes, when one dose fails to save', async () => {
    const metformin = makeMed()
    const vitaminD = makeMed({ name: 'Vitamin D' })
    await db.meds.bulkAdd([metformin, vitaminD])
    vi.mocked(snoozeDose).mockRejectedValueOnce(quotaError())
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})

    await snoozeDoses(
      [
        { medId: metformin.id, slotAt: SLOT },
        { medId: vitaminD.id, slotAt: SLOT },
      ],
      NOW,
    )

    expect((await db.snoozes.toArray()).map(({ medId }) => medId)).toStrictEqual([vitaminD.id])
    expect(flushOutbox).toHaveBeenCalledWith(NOW)
    expect(logged.mock.calls).toStrictEqual([['Reminder action failed:', 'snooze', 'QuotaExceededError']])
    logged.mockRestore()
  })
})

describe('renewSubscription', () => {
  it('subscribes again with the stored key when the browser dropped the subscription, then sends it', async () => {
    await setSetting('device', DEVICE)
    const subscribe = vi.fn(async () => ({}) as PushSubscription)

    await renewSubscription({ subscribe }, null, NOW)

    expect(subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: new Uint8Array([4, 0, 1, 255]) })
    expect(enqueue).toHaveBeenCalledWith({ kind: 'putSubscription' }, NOW)
    expect(flushOutbox).toHaveBeenCalledWith(NOW)
  })

  it('sends the new subscription the browser made itself', async () => {
    await setSetting('device', DEVICE)
    const subscribe = vi.fn(async () => ({}) as PushSubscription)

    await renewSubscription({ subscribe }, {} as PushSubscription, NOW)

    expect(subscribe).not.toHaveBeenCalled()
    expect(enqueue).toHaveBeenCalledWith({ kind: 'putSubscription' }, NOW)
    expect(flushOutbox).toHaveBeenCalledWith(NOW)
  })

  it('does nothing while reminders are off', async () => {
    const subscribe = vi.fn(async () => ({}) as PushSubscription)

    await renewSubscription({ subscribe }, null, NOW)

    expect(subscribe).not.toHaveBeenCalled()
    expect(enqueue).not.toHaveBeenCalled()
  })
})

describe('followTimeZone', () => {
  // The phone moved to another zone while the app stayed closed: the pings still come at the old
  // zone's times, so the first one makes the worker send the rules again (DESIGN 6.9.5).
  it('in a new zone: queues the rules, stores the zone and flushes', async () => {
    await setSetting('device', DEVICE)
    await setSetting('lastTimeZone', 'Europe/Berlin')

    await followTimeZone(NOW)

    expect(enqueue).toHaveBeenCalledWith({ kind: 'putRules' }, NOW)
    expect(await getSetting('lastTimeZone')).toBe('Asia/Manila')
    expect(flushOutbox).toHaveBeenCalledWith(NOW)
  })

  it('in the zone last seen: does nothing', async () => {
    await setSetting('device', DEVICE)
    await setSetting('lastTimeZone', 'Asia/Manila')

    await followTimeZone(NOW)

    expect(enqueue).not.toHaveBeenCalled()
    expect(flushOutbox).not.toHaveBeenCalled()
  })
})
