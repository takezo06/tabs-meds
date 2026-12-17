import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../db/db'
import { makeLog, makeMed, makeSnooze, resetDb } from '../test/db'
import { clearLog, hasTakenLog, logAsNeeded, logDose, useLogsBetween } from './logs'
import { deleteMed } from './meds'
import { nothingToUndo } from './snoozes'

const at = (iso: string): number => Date.parse(iso)
const byId = <T extends { id: string }>(rows: T[]): T[] => [...rows].sort((a, b) => a.id.localeCompare(b.id))

const MED = 'med-1'
// Instants on the wall clock of Asia/Manila (+08:00), the zone tests run in.
const SLOT = at('2026-12-05T08:00:00+08:00') // the dose being logged
const EVENING = at('2026-12-05T20:00:00+08:00') // another dose of the same med
const FIRST_TAP = at('2026-12-05T08:02:00+08:00')
const SECOND_TAP = at('2026-12-05T08:03:00+08:00')
const THIRD_TAP = at('2026-12-05T08:04:00+08:00')

beforeEach(async () => {
  await resetDb()
})

describe('logDose', () => {
  it('stores a log for the slot, with a fresh id', async () => {
    await logDose(MED, SLOT, 'taken', FIRST_TAP)

    expect(await db.doseLogs.toArray()).toStrictEqual([
      { id: expect.any(String), medId: MED, slotAt: SLOT, action: 'taken', at: FIRST_TAP },
    ])
  })

  it('keeps one log for the slot when the dose is logged twice (Review Focus 4)', async () => {
    await logDose(MED, SLOT, 'taken', FIRST_TAP)
    const [first] = await db.doseLogs.toArray()

    await logDose(MED, SLOT, 'taken', SECOND_TAP)

    const rows = await db.doseLogs.toArray()
    expect(rows).toStrictEqual([{ id: expect.any(String), medId: MED, slotAt: SLOT, action: 'taken', at: SECOND_TAP }])
    expect(rows[0].id).not.toBe(first.id)
  })

  it('undoes the second log back to the first, and the first back to none (Review Focus 4)', async () => {
    const first = await logDose(MED, SLOT, 'taken', FIRST_TAP)
    const afterFirst = await db.doseLogs.toArray()
    const second = await logDose(MED, SLOT, 'skipped', SECOND_TAP)

    expect(await second.undo()).toStrictEqual([]) // neither call cancelled a snooze
    expect(await db.doseLogs.toArray()).toStrictEqual(afterFirst)

    expect(await first.undo()).toStrictEqual([])
    expect(await db.doseLogs.count()).toBe(0)
  })

  it('keeps one log when Take is tapped twice at once, and each undo reverts only its own write (Review Focus 4)', async () => {
    const snooze = makeSnooze({ medId: MED, slotAt: SLOT })
    await db.snoozes.add(snooze)

    const [first, second] = await Promise.all([
      logDose(MED, SLOT, 'taken', FIRST_TAP),
      logDose(MED, SLOT, 'taken', SECOND_TAP),
    ])

    expect(await db.doseLogs.toArray()).toStrictEqual([
      { id: expect.any(String), medId: MED, slotAt: SLOT, action: 'taken', at: SECOND_TAP },
    ])
    expect(first.cancelled).toStrictEqual([snooze])
    expect(second.cancelled).toStrictEqual([])

    expect(await second.undo()).toStrictEqual([])
    expect(await db.doseLogs.toArray()).toStrictEqual([
      { id: expect.any(String), medId: MED, slotAt: SLOT, action: 'taken', at: FIRST_TAP },
    ])

    expect(await first.undo()).toStrictEqual([snooze])
    expect(await db.doseLogs.count()).toBe(0)
    expect(await db.snoozes.toArray()).toStrictEqual([snooze])
  })

  it('has an undo that leaves a newer log for the slot alone', async () => {
    await logDose(MED, SLOT, 'taken', FIRST_TAP)
    const second = await logDose(MED, SLOT, 'skipped', SECOND_TAP)
    await logDose(MED, SLOT, 'taken', THIRD_TAP)
    const newest = await db.doseLogs.toArray()

    expect(await second.undo()).toStrictEqual([])

    expect(await db.doseLogs.toArray()).toStrictEqual(newest)
  })

  it('has an undo that leaves the slot empty once its log is gone', async () => {
    await logDose(MED, SLOT, 'taken', FIRST_TAP)
    const second = await logDose(MED, SLOT, 'skipped', SECOND_TAP)
    await db.doseLogs.clear()

    expect(await second.undo()).toStrictEqual([])

    expect(await db.doseLogs.count()).toBe(0)
  })

  it("deletes that dose's snoozes and returns them as cancelled", async () => {
    const snoozed = [
      makeSnooze({ medId: MED, slotAt: SLOT }),
      makeSnooze({ medId: MED, slotAt: SLOT, fireAt: at('2026-12-05T08:20:00+08:00') }),
    ]
    const others = [makeSnooze({ medId: MED, slotAt: EVENING }), makeSnooze({ medId: 'med-2', slotAt: SLOT })]
    await db.snoozes.bulkAdd([...snoozed, ...others])

    const { cancelled } = await logDose(MED, SLOT, 'taken', FIRST_TAP)

    expect(byId(cancelled)).toStrictEqual(byId(snoozed))
    expect(byId(await db.snoozes.toArray())).toStrictEqual(byId(others))
  })

  it('has an undo that brings the cancelled snoozes back and resolves to them (R33)', async () => {
    const snooze = makeSnooze({ medId: MED, slotAt: SLOT })
    await db.snoozes.add(snooze)
    const { undo } = await logDose(MED, SLOT, 'taken', FIRST_TAP)

    expect(await undo()).toStrictEqual([snooze])

    expect(await db.snoozes.toArray()).toStrictEqual([snooze])
    expect(await db.doseLogs.count()).toBe(0)
  })

  it('has an undo that keeps the snoozes cancelled once a newer log replaced its own, and resolves to none (R33)', async () => {
    await db.snoozes.add(makeSnooze({ medId: MED, slotAt: SLOT }))
    const first = await logDose(MED, SLOT, 'taken', FIRST_TAP)
    await logDose(MED, SLOT, 'skipped', SECOND_TAP)

    expect(await first.undo()).toStrictEqual([])

    expect(await db.snoozes.count()).toBe(0)
  })
})

describe('logAsNeeded', () => {
  it('logs a taken dose whose slot is the moment it was taken', async () => {
    await logAsNeeded(MED, FIRST_TAP)

    expect(await db.doseLogs.toArray()).toStrictEqual([
      { id: expect.any(String), medId: MED, slotAt: FIRST_TAP, action: 'taken', at: FIRST_TAP },
    ])
  })

  it('returns an undo that removes only that dose, and resolves to no snoozes', async () => {
    const undo = await logAsNeeded(MED, FIRST_TAP)
    await logAsNeeded(MED, SECOND_TAP)

    expect(await undo()).toStrictEqual([])

    expect(await db.doseLogs.toArray()).toStrictEqual([
      { id: expect.any(String), medId: MED, slotAt: SECOND_TAP, action: 'taken', at: SECOND_TAP },
    ])
  })

  it('never replaces a dose logged at the same moment: it writes nothing and gives nothingToUndo (R121)', async () => {
    const first = await logAsNeeded(MED, FIRST_TAP)
    const earlier = await db.doseLogs.toArray()

    const second = await logAsNeeded(MED, FIRST_TAP)
    expect(second).toBe(nothingToUndo)
    expect(await db.doseLogs.toArray()).toStrictEqual(earlier) // the first row, untouched

    expect(await second()).toStrictEqual([])
    expect(await db.doseLogs.toArray()).toStrictEqual(earlier)
    await first() // the first tap's Undo still takes the dose back: none is left
    expect(await db.doseLogs.toArray()).toStrictEqual([])
  })
})

describe('clearLog', () => {
  // The undo of a clear puts the log back only while its med exists, so these meds exist.
  beforeEach(async () => {
    await db.meds.bulkAdd([makeMed({ id: MED }), makeMed({ id: 'med-2' })])
  })

  it("deletes the slot's log and leaves other logs alone", async () => {
    const others = [makeLog({ medId: MED, slotAt: EVENING }), makeLog({ medId: 'med-2', slotAt: SLOT })]
    await db.doseLogs.bulkAdd([makeLog({ medId: MED, slotAt: SLOT }), ...others])

    await clearLog(MED, SLOT)

    expect(byId(await db.doseLogs.toArray())).toStrictEqual(byId(others))
  })

  it('returns an undo that puts the exact log back, and resolves to no snoozes', async () => {
    const log = makeLog({ medId: MED, slotAt: SLOT, action: 'skipped', at: FIRST_TAP })
    await db.doseLogs.add(log)

    const undo = await clearLog(MED, SLOT)
    expect(await undo()).toStrictEqual([])

    expect(await db.doseLogs.toArray()).toStrictEqual([log])
  })

  it('has an undo that leaves the slot alone once it was logged again', async () => {
    await db.doseLogs.add(makeLog({ medId: MED, slotAt: SLOT }))
    const undo = await clearLog(MED, SLOT)
    const relogged = makeLog({ medId: MED, slotAt: SLOT, action: 'skipped', at: SECOND_TAP })
    await db.doseLogs.add(relogged)

    expect(await undo()).toStrictEqual([])

    expect(await db.doseLogs.toArray()).toStrictEqual([relogged])
  })

  it('changes nothing when the slot has no log', async () => {
    const other = makeLog({ medId: MED, slotAt: EVENING })
    await db.doseLogs.add(other)

    const undo = await clearLog(MED, SLOT)
    expect(await undo()).toStrictEqual([])

    expect(await db.doseLogs.toArray()).toStrictEqual([other])
  })

  it('has an undo that brings no log back once the med was deleted, so no log is left without its med', async () => {
    await db.doseLogs.add(makeLog({ medId: MED, slotAt: SLOT }))
    const undo = await clearLog(MED, SLOT)
    await deleteMed(MED)

    expect(await undo()).toStrictEqual([])

    expect(await db.doseLogs.count()).toBe(0)
  })

  it('has an undo that still brings the log back for the other meds, after one med was deleted', async () => {
    const log = makeLog({ medId: 'med-2', slotAt: SLOT })
    await db.doseLogs.add(log)
    const undo = await clearLog('med-2', SLOT)
    await deleteMed(MED)

    expect(await undo()).toStrictEqual([])

    expect(await db.doseLogs.toArray()).toStrictEqual([log])
  })
})

describe('useLogsBetween', () => {
  const DAY_START = at('2026-12-05T00:00:00+08:00')
  const NEXT_DAY = at('2026-12-06T00:00:00+08:00')

  it('gives the logs whose slot is from the start up to, not including, the end, and follows changes', async () => {
    const atStart = makeLog({ medId: MED, slotAt: DAY_START })
    const morning = makeLog({ medId: MED, slotAt: SLOT })
    await db.doseLogs.bulkAdd([
      morning,
      makeLog({ medId: MED, slotAt: NEXT_DAY }),
      makeLog({ medId: MED, slotAt: DAY_START - 1 }),
      atStart,
    ])

    const { result } = renderHook(() => useLogsBetween(DAY_START, NEXT_DAY))
    await waitFor(() => expect(result.current).toStrictEqual([atStart, morning]))

    const evening = makeLog({ medId: 'med-2', slotAt: EVENING })
    await db.doseLogs.add(evening)
    await waitFor(() => expect(result.current).toStrictEqual([atStart, morning, evening]))
  })

  it('follows a new range', async () => {
    const today = makeLog({ medId: MED, slotAt: SLOT })
    const tomorrow = makeLog({ medId: MED, slotAt: at('2026-12-06T08:00:00+08:00') })
    await db.doseLogs.bulkAdd([today, tomorrow])
    const { result, rerender } = renderHook(({ from, to }) => useLogsBetween(from, to), {
      initialProps: { from: DAY_START, to: NEXT_DAY },
    })
    await waitFor(() => expect(result.current).toStrictEqual([today]))

    rerender({ from: NEXT_DAY, to: at('2026-12-07T00:00:00+08:00') })

    await waitFor(() => expect(result.current).toStrictEqual([tomorrow]))
  })
})

describe('hasTakenLog', () => {
  it('is false with no logs at all', async () => {
    expect(await hasTakenLog()).toBe(false)
  })

  it('is false when every log is a skip', async () => {
    await db.doseLogs.add(makeLog({ action: 'skipped' }))

    expect(await hasTakenLog()).toBe(false)
  })

  it('is true once any dose was taken', async () => {
    await db.doseLogs.bulkAdd([makeLog({ action: 'skipped' }), makeLog({ action: 'taken', slotAt: SLOT })])

    expect(await hasTakenLog()).toBe(true)
  })
})
