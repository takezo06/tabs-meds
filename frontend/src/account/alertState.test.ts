// @vitest-environment node
// Worker code: no DOM, as in a service worker.
import type { PutAlertsRequest } from '@tabs-meds/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setSetting } from '../data/settings'
import { db } from '../db/db'
import type { Med } from '../domain/types'
import { encodePiece, MEDS_PIECE } from '../sync/pieces'
import { makeLinkView, seedAccount } from '../test/account'
import { makeLog, makeMed, makeSnooze, resetDb } from '../test/db'
import { linkDevice, reportAlerts } from './alertState'
import { putAlerts, putSessionDevice } from './api'
import { getAccount, patchAccount } from './store'

vi.mock('./api', () => ({ putAlerts: vi.fn(), putSessionDevice: vi.fn() }))

const at = (iso: string): number => Date.parse(iso)
const SLOT = at('2026-12-05T08:00:00+08:00')
const YESTERDAY = SLOT - 86_400_000
const HOUR = 3_600_000

function daily(times: string[], overrides: Partial<Med> = {}): Med {
  return makeMed({ periods: [{ schedule: { kind: 'daily', times }, startDate: '2026-12-01', from: 0 }], ...overrides })
}

async function watched(meds: Med[] = [daily(['08:00'])]) {
  await db.meds.bulkPut(meds)
  await db.syncPieces.put({ id: MEDS_PIECE, version: 1, base: encodePiece({ v: 1, timeZone: 'Asia/Manila', meds }) })
  await db.links.put(makeLinkView({ role: 'caretaker', alerts: true }))
  await seedAccount()
}

const sent = (): PutAlertsRequest => vi.mocked(putAlerts).mock.calls.at(-1)![1]
const slot = (slotAt: number) => sent().slots.find((s) => s.slotAt === slotAt)

beforeEach(async () => {
  await resetDb()
  vi.mocked(putAlerts).mockReset().mockResolvedValue({ ok: true, data: null })
  vi.mocked(putSessionDevice).mockReset().mockResolvedValue({ ok: true, data: null })
})
afterEach(() => vi.restoreAllMocks())

describe('reportAlerts', () => {
  it('sends the synced zone and the rules, and no entry for an unlogged dose', async () => {
    await watched()
    await reportAlerts(SLOT + HOUR)
    expect(sent()).toEqual({
      timeZone: 'Asia/Manila',
      rules: [{ kind: 'daily', times: ['08:00'], startDate: '2026-12-01' }],
      slots: [],
      seq: 0,
    })
  })

  it('says nothing before the first full sync, and marks nothing sent for an account signed in meanwhile', async () => {
    await watched()
    await patchAccount({ seen: undefined })
    await reportAlerts(SLOT + HOUR)
    expect(putAlerts).not.toHaveBeenCalled()
    await patchAccount({ seen: 4 })
    vi.mocked(putAlerts).mockImplementation(async () => {
      await seedAccount({ accountId: 'account-new', token: 'token-new' })
      return { ok: true, data: null }
    })
    await reportAlerts(SLOT + HOUR)
    expect(sent().seq).toBe(4)
    expect((await getAccount())?.alertsSent).toBeNull()
  })

  it('never contains a med name, amount or note', async () => {
    await watched([daily(['08:00'], { note: 'after breakfast' })])
    await db.doseLogs.put(makeLog({ slotAt: SLOT, at: SLOT }))
    await reportAlerts(SLOT + HOUR)
    expect(JSON.stringify(sent())).not.toMatch(/Metformin|breakfast|tablet|med-/i)
  })

  it('is done only when every dose at the slot is logged, early ones too', async () => {
    await watched([daily(['08:00'], { id: 'a' }), daily(['08:00'], { id: 'b' })])
    await db.doseLogs.put(makeLog({ id: 'l1', medId: 'a', slotAt: SLOT, at: SLOT - HOUR }))
    await reportAlerts(SLOT - HOUR)
    expect(slot(SLOT)).toEqual({ slotAt: SLOT, done: false })
    await db.doseLogs.put(makeLog({ id: 'l2', medId: 'b', slotAt: SLOT, at: SLOT - HOUR, action: 'skipped' }))
    await reportAlerts(SLOT - HOUR)
    expect(slot(SLOT)).toEqual({ slotAt: SLOT, done: true })
  })

  it('holds a snoozed slot until an hour after the latest snooze', async () => {
    await watched([daily(['08:00'], { id: 'a' })])
    await db.snoozes.bulkPut([
      makeSnooze({ id: 's1', medId: 'a', slotAt: SLOT, fireAt: SLOT + HOUR }),
      makeSnooze({ id: 's2', medId: 'a', slotAt: SLOT, fireAt: SLOT + 4 * HOUR }),
    ])
    await reportAlerts(SLOT + HOUR)
    expect(slot(SLOT)).toEqual({ slotAt: SLOT, done: false, holdUntil: SLOT + 5 * HOUR })
  })

  it('marks done a time with no dose, as for a med added at 8:30 for 8:00', async () => {
    const added = SLOT + HOUR / 2
    await watched([makeMed({ createdAt: added, periods: [{ schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-12-05', from: added }] })])
    await reportAlerts(added)
    expect(slot(SLOT)).toEqual({ slotAt: SLOT, done: true })
    expect(slot(SLOT + 86_400_000)).toBeUndefined()
  })

  it('keeps the 60 slots nearest now', async () => {
    // Two meds, every hour and every half hour between: 96 slots in the two days.
    const hours = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'))
    await watched([daily(hours.map((h) => `${h}:00`), { id: 'a' }), daily(hours.map((h) => `${h}:30`), { id: 'b' })])
    await db.doseLogs.bulkPut(
      Array.from({ length: 96 }, (_, i) => YESTERDAY + i * (HOUR / 2)).map((slotAt, i) =>
        makeLog({ medId: i % 2 ? 'b' : 'a', slotAt, at: slotAt }),
      ),
    )
    await reportAlerts(SLOT)
    expect(sent().slots).toHaveLength(60)
    expect(slot(SLOT)).toBeDefined()
    expect(slot(YESTERDAY)).toBeUndefined()
  })

  it('does not send the same report twice, but does again the next day', async () => {
    await watched()
    await reportAlerts(SLOT)
    await reportAlerts(SLOT + HOUR)
    expect(putAlerts).toHaveBeenCalledTimes(1)
    await reportAlerts(SLOT + 86_400_000)
    expect(putAlerts).toHaveBeenCalledTimes(2)
  })

  it('tries again after a failed send', async () => {
    await watched()
    vi.mocked(putAlerts).mockResolvedValueOnce({ ok: false, kind: 'network' })
    await reportAlerts(SLOT)
    await reportAlerts(SLOT)
    expect(putAlerts).toHaveBeenCalledTimes(2)
  })

  it('stops with alerts off, and reports again when they are back on', async () => {
    await watched()
    await reportAlerts(SLOT)
    const link = (await db.links.toArray())[0]
    for (const off of [{ alerts: false }, { status: 'pending' as const }, { role: 'person' as const }]) {
      await db.links.put({ ...link, ...off })
      await reportAlerts(SLOT)
      expect((await getAccount())?.alertsSent).toBeNull()
    }
    expect(putAlerts).toHaveBeenCalledTimes(1)
    await db.links.put(link)
    await reportAlerts(SLOT)
    expect(putAlerts).toHaveBeenCalledTimes(2)
  })
})

describe('linkDevice', () => {
  it('sends the push device once', async () => {
    await seedAccount()
    await linkDevice()
    expect(putSessionDevice).not.toHaveBeenCalled()
    await setSetting('device', { deviceId: 'd1', token: 't1', vapidKey: 'v' })
    await linkDevice()
    await linkDevice()
    expect(putSessionDevice).toHaveBeenCalledTimes(1)
    expect(putSessionDevice).toHaveBeenCalledWith('token-ana', { deviceId: 'd1', deviceToken: 't1' })
  })
})
