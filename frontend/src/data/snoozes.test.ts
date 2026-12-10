import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../db/db'
import { makeSnooze, resetDb } from '../test/db'
import { deleteSnooze, snoozeDose, snoozesFor, snoozesForMed, useSnoozes } from './snoozes'

const at = (iso: string): number => Date.parse(iso)
const byId = <T extends { id: string }>(rows: T[]): T[] => [...rows].sort((a, b) => a.id.localeCompare(b.id))

const MED = 'med-1'
// Instants on the wall clock of Asia/Manila (+08:00), the zone tests run in.
const SLOT = at('2026-12-05T08:00:00+08:00')
const EVENING = at('2026-12-05T20:00:00+08:00')

beforeEach(async () => {
  await resetDb()
})

describe('snoozeDose', () => {
  it('stores a snooze that fires 10 minutes from now, and returns it', async () => {
    const snooze = await snoozeDose(MED, SLOT, at('2026-12-05T08:05:00+08:00'))

    expect(snooze).toStrictEqual({ id: expect.any(String), medId: MED, slotAt: SLOT, fireAt: at('2026-12-05T08:15:00+08:00') })
    expect(await db.snoozes.toArray()).toStrictEqual([snooze])
  })

  it('keeps every snooze of a dose, each with its own id', async () => {
    const first = await snoozeDose(MED, SLOT, at('2026-12-05T08:05:00+08:00'))
    const second = await snoozeDose(MED, SLOT, at('2026-12-05T08:15:00+08:00'))

    expect(second.id).not.toBe(first.id)
    expect(byId(await db.snoozes.toArray())).toStrictEqual(byId([first, second]))
  })
})

describe('snoozesFor', () => {
  it("gives that dose's snoozes only", async () => {
    const dose = [
      makeSnooze({ medId: MED, slotAt: SLOT }),
      makeSnooze({ medId: MED, slotAt: SLOT, fireAt: at('2026-12-05T08:20:00+08:00') }),
    ]
    await db.snoozes.bulkAdd([...dose, makeSnooze({ medId: MED, slotAt: EVENING }), makeSnooze({ medId: 'med-2', slotAt: SLOT })])

    expect(byId(await snoozesFor(MED, SLOT))).toStrictEqual(byId(dose))
  })
})

describe('snoozesForMed', () => {
  it("gives every snooze of the med and none of another med's", async () => {
    const med = [makeSnooze({ medId: MED, slotAt: SLOT }), makeSnooze({ medId: MED, slotAt: EVENING })]
    await db.snoozes.bulkAdd([...med, makeSnooze({ medId: 'med-2', slotAt: SLOT })])

    expect(byId(await snoozesForMed(MED))).toStrictEqual(byId(med))
  })
})

describe('deleteSnooze', () => {
  it('deletes that snooze only', async () => {
    const snooze = makeSnooze({ medId: MED, slotAt: SLOT })
    const others = [makeSnooze({ medId: MED, slotAt: SLOT }), makeSnooze({ medId: 'med-2', slotAt: SLOT })]
    await db.snoozes.bulkAdd([snooze, ...others])

    await deleteSnooze(snooze.id)

    expect(byId(await db.snoozes.toArray())).toStrictEqual(byId(others))
  })
})

describe('useSnoozes', () => {
  it('gives every snooze and follows changes', async () => {
    const snoozes = [makeSnooze({ medId: MED, slotAt: SLOT }), makeSnooze({ medId: 'med-2', slotAt: EVENING })]
    await db.snoozes.bulkAdd(snoozes)

    const { result } = renderHook(() => useSnoozes())
    await waitFor(() => expect(byId(result.current ?? [])).toStrictEqual(byId(snoozes)))

    await db.snoozes.delete(snoozes[0].id)
    await waitFor(() => expect(result.current).toStrictEqual([snoozes[1]]))
  })
})
