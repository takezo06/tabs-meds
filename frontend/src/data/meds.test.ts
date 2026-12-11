import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../db/db'
import type { Med, SchedulePeriod } from '../domain/types'
import { makeLog, makeMed, makeSnooze, resetDb } from '../test/db'
import { addMed, deleteMed, finishEndedCourses, finishMed, restartMed, updateMed, useMeds, type MedInput } from './meds'

const at = (iso: string): number => Date.parse(iso)
const byId = <T extends { id: string }>(rows: T[]): T[] => [...rows].sort((a, b) => a.id.localeCompare(b.id))

// Instants on the wall clock of Asia/Manila (+08:00), the zone tests run in.
const ADDED = at('2026-12-01T09:00:00+08:00')
const EDITED = at('2026-12-05T10:00:00+08:00')
const LATER = at('2026-12-06T07:30:00+08:00')

/** What the add form gives for makeMed's Metformin: 1 tablet daily at 08:00 from 2026-12-01. */
const METFORMIN: MedInput = {
  name: 'Metformin',
  amount: 1,
  unit: 'tablet',
  schedule: { kind: 'daily', times: ['08:00'] },
  startDate: '2026-12-01',
}

/** Every med, log and snooze in the database, in a stable order. */
async function snapshot() {
  return {
    meds: byId(await db.meds.toArray()),
    logs: byId(await db.doseLogs.toArray()),
    snoozes: byId(await db.snoozes.toArray()),
  }
}

beforeEach(async () => {
  await resetDb()
})

describe('addMed', () => {
  it('stores an active med with one period from now, and returns it', async () => {
    const med = await addMed(METFORMIN, ADDED)

    expect(med).toStrictEqual({
      id: expect.any(String),
      name: 'Metformin',
      amount: 1,
      unit: 'tablet',
      periods: [{ schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-12-01', from: ADDED }],
      status: 'active',
      createdAt: ADDED,
    })
    expect(await db.meds.get(med.id)).toStrictEqual(med)
  })

  it('keeps the note, look and end date it is given', async () => {
    const med = await addMed(
      { ...METFORMIN, note: 'after breakfast', look: { shape: 'round', color: 'white' }, endDate: '2026-12-07' },
      ADDED,
    )

    expect(await db.meds.get(med.id)).toStrictEqual({
      id: med.id,
      name: 'Metformin',
      amount: 1,
      unit: 'tablet',
      note: 'after breakfast',
      look: { shape: 'round', color: 'white' },
      periods: [
        { schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-12-01', endDate: '2026-12-07', from: ADDED },
      ],
      status: 'active',
      createdAt: ADDED,
    })
  })

  it('stores no key for an optional field given as undefined', async () => {
    const med = await addMed({ ...METFORMIN, note: undefined, look: undefined, endDate: undefined }, ADDED)

    expect(await db.meds.get(med.id)).toStrictEqual({
      id: med.id,
      name: 'Metformin',
      amount: 1,
      unit: 'tablet',
      periods: [{ schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-12-01', from: ADDED }],
      status: 'active',
      createdAt: ADDED,
    })
  })

  it('gives each med its own id', async () => {
    const first = await addMed(METFORMIN, ADDED)
    const second = await addMed(METFORMIN, ADDED)

    expect(second.id).not.toBe(first.id)
    expect(await db.meds.count()).toBe(2)
  })
})

describe('updateMed', () => {
  it('edits the name, amount, unit, note and look in place when the schedule is unchanged', async () => {
    const med = await addMed(METFORMIN, ADDED)

    await updateMed(
      med.id,
      {
        name: 'Metformin XR',
        amount: 0.5,
        unit: 'capsule',
        note: 'with dinner',
        look: { shape: 'oval', color: 'yellow' },
        schedule: { times: ['08:00'], kind: 'daily' }, // the same schedule, built afresh
        startDate: '2026-12-01',
      },
      EDITED,
    )

    expect(await db.meds.get(med.id)).toStrictEqual({
      id: med.id,
      name: 'Metformin XR',
      amount: 0.5,
      unit: 'capsule',
      note: 'with dinner',
      look: { shape: 'oval', color: 'yellow' },
      periods: [{ schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-12-01', from: ADDED }],
      status: 'active',
      createdAt: ADDED,
    })
  })

  it('removes the note and look when the edit leaves them out', async () => {
    const med = await addMed({ ...METFORMIN, note: 'after breakfast', look: { shape: 'round', color: 'white' } }, ADDED)

    await updateMed(med.id, { ...METFORMIN, note: undefined }, EDITED)

    expect(await db.meds.get(med.id)).toStrictEqual({
      id: med.id,
      name: 'Metformin',
      amount: 1,
      unit: 'tablet',
      periods: [{ schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-12-01', from: ADDED }],
      status: 'active',
      createdAt: ADDED,
    })
  })

  it('closes the current period at now and opens one from now when the times change', async () => {
    const med = await addMed(METFORMIN, ADDED)

    await updateMed(med.id, { ...METFORMIN, schedule: { kind: 'daily', times: ['09:00', '20:00'] } }, EDITED)

    expect((await db.meds.get(med.id))?.periods).toStrictEqual([
      { schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-12-01', from: ADDED, to: EDITED },
      { schedule: { kind: 'daily', times: ['09:00', '20:00'] }, startDate: '2026-12-01', from: EDITED },
    ])
  })

  it('also starts a new period when only the start or end date changes', async () => {
    const med = await addMed(METFORMIN, ADDED)

    await updateMed(med.id, { ...METFORMIN, endDate: '2026-12-20' }, EDITED)
    await updateMed(med.id, { ...METFORMIN, startDate: '2026-12-06', endDate: '2026-12-20' }, LATER)

    expect((await db.meds.get(med.id))?.periods).toStrictEqual([
      { schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-12-01', from: ADDED, to: EDITED },
      {
        schedule: { kind: 'daily', times: ['08:00'] },
        startDate: '2026-12-01',
        endDate: '2026-12-20',
        from: EDITED,
        to: LATER,
      },
      { schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-12-06', endDate: '2026-12-20', from: LATER },
    ])
  })

  it('replaces the current period, instead of leaving an empty one, when no time has passed since it began', async () => {
    const med = await addMed(METFORMIN, ADDED)
    await updateMed(med.id, { ...METFORMIN, schedule: { kind: 'daily', times: ['09:00'] } }, EDITED)

    await updateMed(med.id, { ...METFORMIN, schedule: { kind: 'daily', times: ['10:00'] } }, EDITED)

    expect((await db.meds.get(med.id))?.periods).toStrictEqual([
      { schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-12-01', from: ADDED, to: EDITED },
      { schedule: { kind: 'daily', times: ['10:00'] }, startDate: '2026-12-01', from: EDITED },
    ])
  })

  it("edits a finished med's own fields in place and ignores changes to its times and dates (R32)", async () => {
    const med = makeMed({
      status: 'finished',
      periods: [{ schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-12-01', from: 0, to: EDITED }],
    })
    await db.meds.add(med)

    await updateMed(
      med.id,
      {
        ...METFORMIN,
        name: 'Metformin XR',
        schedule: { kind: 'daily', times: ['09:00'] },
        startDate: '2026-12-06',
        endDate: '2026-12-20',
      },
      LATER,
    )

    expect(await db.meds.get(med.id)).toStrictEqual({ ...med, name: 'Metformin XR' })
  })

  it('keeps any field of the med that the edit does not cover', async () => {
    const med = { ...makeMed(), refillAt: LATER } // a field added to Med later, which MedInput lacks
    await db.meds.add(med)

    await updateMed(med.id, { ...METFORMIN, name: 'Metformin XR' }, EDITED)

    expect(await db.meds.get(med.id)).toStrictEqual({ ...med, name: 'Metformin XR' })
  })

  it('leaves an unknown med alone', async () => {
    await updateMed('no-such-med', METFORMIN, EDITED)

    expect(await db.meds.count()).toBe(0)
  })
})

describe('finishMed', () => {
  it('closes the current period at now, marks the med finished and deletes its snoozes, returning them (R35), but keeps its logs', async () => {
    const med = makeMed()
    const other = makeMed({ name: 'Amlodipine' })
    const snooze = makeSnooze({ medId: med.id })
    const otherSnooze = makeSnooze({ medId: other.id })
    const log = makeLog({ medId: med.id })
    await db.meds.bulkAdd([med, other])
    await db.snoozes.bulkAdd([snooze, otherSnooze])
    await db.doseLogs.add(log)

    const { cancelled } = await finishMed(med.id, EDITED)

    expect(cancelled).toStrictEqual([snooze])
    expect(await db.meds.get(med.id)).toStrictEqual({
      ...med,
      periods: [{ schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-12-01', from: 0, to: EDITED }],
      status: 'finished',
    })
    expect(await db.meds.get(other.id)).toStrictEqual(other)
    expect(await db.snoozes.toArray()).toStrictEqual([otherSnooze])
    expect(await db.doseLogs.toArray()).toStrictEqual([log])
  })

  it('returns an undo that puts the med and its snoozes back exactly, and resolves to those snoozes (R33)', async () => {
    const med = makeMed()
    const snooze = makeSnooze({ medId: med.id })
    await db.meds.add(med)
    await db.snoozes.add(snooze)

    const { undo } = await finishMed(med.id, EDITED)
    expect(await undo()).toStrictEqual([snooze])

    expect(await db.meds.toArray()).toStrictEqual([med])
    expect(await db.snoozes.toArray()).toStrictEqual([snooze])
  })

  it('has an undo that leaves the med alone once something else changed it, and resolves to no snoozes', async () => {
    const med = makeMed()
    await db.meds.add(med)
    await db.snoozes.add(makeSnooze({ medId: med.id }))
    const { undo } = await finishMed(med.id, EDITED)
    await db.meds.update(med.id, { name: 'Metformin XR' })
    const changed = await snapshot()

    expect(await undo()).toStrictEqual([])

    expect(await snapshot()).toStrictEqual(changed)
  })

  it('changes nothing for a med that is already finished, and cancels no snoozes', async () => {
    const med = makeMed({
      status: 'finished',
      periods: [{ schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-12-01', from: 0, to: EDITED }],
    })
    await db.meds.add(med)
    await db.snoozes.add(makeSnooze({ medId: med.id }))
    const before = await snapshot()

    const { undo, cancelled } = await finishMed(med.id, LATER)
    expect(cancelled).toStrictEqual([])
    expect(await snapshot()).toStrictEqual(before)

    expect(await undo()).toStrictEqual([])
    expect(await snapshot()).toStrictEqual(before)
  })

  it('changes nothing for an unknown med, not even snoozes left under its id, and cancels none', async () => {
    const other = makeMed()
    await db.meds.add(other)
    await db.snoozes.bulkAdd([makeSnooze({ medId: other.id }), makeSnooze({ medId: 'no-such-med' })])
    const before = await snapshot()

    const { undo, cancelled } = await finishMed('no-such-med', LATER)
    expect(cancelled).toStrictEqual([])
    expect(await snapshot()).toStrictEqual(before)

    expect(await undo()).toStrictEqual([])
    expect(await snapshot()).toStrictEqual(before)
  })

  it('ends the period where it began when the clock reads earlier than that, so it never ends before it starts', async () => {
    // The clock was set back after the period began (EDITED is earlier than LATER).
    const med = makeMed({
      periods: [{ schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-12-06', from: LATER }],
    })
    await db.meds.add(med)

    const { undo } = await finishMed(med.id, EDITED)

    expect(await db.meds.get(med.id)).toStrictEqual({
      ...med,
      periods: [{ schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-12-06', from: LATER, to: LATER }],
      status: 'finished',
    })
    await undo()
    expect(await db.meds.toArray()).toStrictEqual([med])
  })

  it('closes only the current period, and leaves an earlier one as it was, when the clock reads earlier', async () => {
    const earlier: SchedulePeriod = { schedule: { kind: 'daily', times: ['20:00'] }, startDate: '2026-11-01', from: 0, to: ADDED }
    const current: SchedulePeriod = { schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-12-06', from: LATER }
    const med = makeMed({ periods: [earlier, current] })
    await db.meds.add(med)

    await finishMed(med.id, EDITED)

    expect((await db.meds.get(med.id))?.periods).toStrictEqual([earlier, { ...current, to: LATER }])
  })
})

describe('restartMed', () => {
  // 01:00 on 2026-12-10 in Manila is still 2026-12-09 in UTC, so the start date shows which zone was read.
  const RESTARTED = at('2026-12-10T01:00:00+08:00')

  /** An antibiotic course that ended and was finished. */
  const finishedCourse = (): Med =>
    makeMed({
      name: 'Amoxicillin',
      status: 'finished',
      periods: [
        {
          schedule: { kind: 'interval', everyHours: 8, startTime: '06:00' },
          startDate: '2026-12-01',
          endDate: '2026-12-07',
          from: 0,
          to: EDITED,
        },
      ],
    })

  it('opens a period from now with the last schedule, starting today with no end date, and makes the med active', async () => {
    const med = finishedCourse()
    await db.meds.add(med)

    await restartMed(med.id, RESTARTED, 'Asia/Manila')

    expect(await db.meds.get(med.id)).toStrictEqual({
      ...med,
      periods: [
        {
          schedule: { kind: 'interval', everyHours: 8, startTime: '06:00' },
          startDate: '2026-12-01',
          endDate: '2026-12-07',
          from: 0,
          to: EDITED,
        },
        { schedule: { kind: 'interval', everyHours: 8, startTime: '06:00' }, startDate: '2026-12-10', from: RESTARTED },
      ],
      status: 'active',
    })
  })

  it("starts today in the zone it is given, or else in the device's", async () => {
    const inUtc = finishedCourse()
    const onDevice = finishedCourse()
    await db.meds.bulkAdd([inUtc, onDevice])

    await restartMed(inUtc.id, RESTARTED, 'UTC')
    await restartMed(onDevice.id, RESTARTED) // tests pin the device to Asia/Manila

    expect((await db.meds.get(inUtc.id))?.periods[1].startDate).toBe('2026-12-09')
    expect((await db.meds.get(onDevice.id))?.periods[1].startDate).toBe('2026-12-10')
  })

  it('returns an undo that puts the finished med back exactly, and resolves to no snoozes (R33)', async () => {
    const med = finishedCourse()
    await db.meds.add(med)

    const undo = await restartMed(med.id, RESTARTED, 'Asia/Manila')
    expect(await undo()).toStrictEqual([])

    expect(await db.meds.toArray()).toStrictEqual([med])
  })

  it('has an undo that leaves the med alone once something else changed it', async () => {
    const med = finishedCourse()
    await db.meds.add(med)
    const undo = await restartMed(med.id, RESTARTED, 'Asia/Manila')
    await db.meds.update(med.id, { name: 'Amoxicillin 500' })
    const changed = await snapshot()

    expect(await undo()).toStrictEqual([])

    expect(await snapshot()).toStrictEqual(changed)
  })

  it('changes nothing for a med that is already active', async () => {
    const med = makeMed()
    await db.meds.add(med)

    const undo = await restartMed(med.id, RESTARTED, 'Asia/Manila')
    expect(await db.meds.get(med.id)).toStrictEqual(med)

    expect(await undo()).toStrictEqual([])
    expect(await db.meds.get(med.id)).toStrictEqual(med)
  })

  it('changes nothing for an unknown med', async () => {
    await db.meds.add(finishedCourse())
    const before = await snapshot()

    const undo = await restartMed('no-such-med', RESTARTED, 'Asia/Manila')
    expect(await snapshot()).toStrictEqual(before)

    expect(await undo()).toStrictEqual([])
    expect(await snapshot()).toStrictEqual(before)
  })
})

describe('deleteMed', () => {
  /** Metformin with two logs and a snooze, next to Amlodipine with its own. */
  async function seed() {
    const med = makeMed()
    const logs = [makeLog({ medId: med.id }), makeLog({ medId: med.id, slotAt: at('2026-12-02T08:00:00+08:00') })]
    const snooze = makeSnooze({ medId: med.id, slotAt: at('2026-12-03T08:00:00+08:00') })
    const other = makeMed({ name: 'Amlodipine' })
    await db.meds.bulkAdd([med, other])
    await db.doseLogs.bulkAdd([...logs, makeLog({ medId: other.id })])
    await db.snoozes.bulkAdd([snooze, makeSnooze({ medId: other.id })])
    return { med, logs, snooze, other }
  }

  it('deletes the med with its logs and snoozes, returning the snoozes (R35), and leaves other meds alone', async () => {
    const { med, snooze, other } = await seed()
    const before = await snapshot()

    const { cancelled } = await deleteMed(med.id)

    expect(cancelled).toStrictEqual([snooze])
    expect(await snapshot()).toStrictEqual({
      meds: [other],
      logs: before.logs.filter((log) => log.medId === other.id),
      snoozes: before.snoozes.filter((snooze) => snooze.medId === other.id),
    })
  })

  it("returns an undo that puts the med, its logs and its snoozes back exactly, and resolves to the med's snoozes (R33)", async () => {
    const { med, snooze } = await seed()
    const before = await snapshot()

    const { undo } = await deleteMed(med.id)
    expect(await undo()).toStrictEqual([snooze])

    expect(await snapshot()).toStrictEqual(before)
  })

  it('has an undo that changes nothing the second time, and then resolves to no snoozes', async () => {
    const { med } = await seed()
    const { undo } = await deleteMed(med.id)
    await undo()
    await db.meds.update(med.id, { name: 'Metformin XR' })
    const changed = await snapshot()

    expect(await undo()).toStrictEqual([])

    expect(await snapshot()).toStrictEqual(changed)
  })

  it('changes nothing for an unknown med, not even logs and snoozes left under its id, and cancels no snoozes', async () => {
    await seed()
    await db.doseLogs.add(makeLog({ medId: 'gone-med' }))
    await db.snoozes.add(makeSnooze({ medId: 'gone-med' }))
    const before = await snapshot()

    const { undo, cancelled } = await deleteMed('gone-med')
    expect(cancelled).toStrictEqual([])
    expect(await snapshot()).toStrictEqual(before)

    expect(await undo()).toStrictEqual([])
    expect(await snapshot()).toStrictEqual(before)
  })

  it('has an undo that keeps a log written for the med after it was deleted', async () => {
    const { med, logs } = await seed()
    const { undo } = await deleteMed(med.id)
    const newer = makeLog({ medId: med.id, slotAt: logs[0].slotAt, action: 'skipped' })
    await db.doseLogs.add(newer)

    await undo()

    expect(await db.meds.get(med.id)).toStrictEqual(med)
    expect(byId(await db.doseLogs.where('medId').equals(med.id).toArray())).toStrictEqual(byId([newer, logs[1]]))
  })

  it('has an undo that puts back only the snoozes that are missing, and resolves to those', async () => {
    const { med, snooze } = await seed()
    const returned = makeSnooze({ medId: med.id, slotAt: at('2026-12-04T08:00:00+08:00') })
    await db.snoozes.add(returned)
    const { undo } = await deleteMed(med.id)
    await db.snoozes.add(returned) // another write put this one back first

    expect(await undo()).toStrictEqual([snooze])

    expect(byId(await db.snoozes.where('medId').equals(med.id).toArray())).toStrictEqual(byId([snooze, returned]))
  })
})

describe('finishEndedCourses', () => {
  // 01:00 on 2026-12-10 in Manila is 17:00 on 2026-12-09 in UTC.
  const NOW = at('2026-12-10T01:00:00+08:00')

  /** An active daily med from 2026-12-01, ending on `endDate` if given. */
  const course = (name: string, endDate?: string): Med =>
    makeMed({
      name,
      periods: [
        {
          schedule: { kind: 'daily', times: ['08:00'] },
          startDate: '2026-12-01',
          ...(endDate === undefined ? {} : { endDate }),
          from: 0,
        },
      ],
    })

  it('finishes each active med whose course ended before today, as finishMed does, and returns their names and snoozes (R35)', async () => {
    const ended = course('Amoxicillin', '2026-12-09')
    const lastDay = course('Prednisone', '2026-12-10')
    const ongoing = course('Metformin')
    const finishedEarlier = makeMed({
      name: 'Cetirizine',
      status: 'finished',
      periods: [
        {
          schedule: { kind: 'daily', times: ['21:00'] },
          startDate: '2026-11-20',
          endDate: '2026-11-25',
          from: 0,
          to: EDITED,
        },
      ],
    })
    const endedSnooze = makeSnooze({ medId: ended.id })
    const otherSnooze = makeSnooze({ medId: ongoing.id })
    await db.meds.bulkAdd([ended, lastDay, ongoing, finishedEarlier])
    await db.snoozes.bulkAdd([endedSnooze, otherSnooze])

    expect(await finishEndedCourses(NOW, 'Asia/Manila')).toStrictEqual({
      names: ['Amoxicillin'],
      cancelled: [endedSnooze],
    })

    expect(await db.meds.get(ended.id)).toStrictEqual({
      ...ended,
      periods: [
        { schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-12-01', endDate: '2026-12-09', from: 0, to: NOW },
      ],
      status: 'finished',
    })
    for (const med of [lastDay, ongoing, finishedEarlier]) expect(await db.meds.get(med.id)).toStrictEqual(med)
    expect(await db.snoozes.toArray()).toStrictEqual([otherSnooze])
  })

  it('returns the snoozes of every med it finishes', async () => {
    const first = course('Amoxicillin', '2026-12-09')
    const second = course('Cefalexin', '2026-12-08')
    const snoozes = [makeSnooze({ medId: first.id }), makeSnooze({ medId: second.id })]
    await db.meds.bulkAdd([first, second])
    await db.snoozes.bulkAdd(snoozes)

    const { names, cancelled } = await finishEndedCourses(NOW, 'Asia/Manila')

    expect([...names].sort()).toStrictEqual(['Amoxicillin', 'Cefalexin'])
    expect(byId(cancelled)).toStrictEqual(byId(snoozes))
    expect(await db.snoozes.count()).toBe(0)
  })

  it("reads today's date in the zone it is given", async () => {
    await db.meds.add(course('Amoxicillin', '2026-12-09'))

    // Still 2026-12-09 in UTC: its last day.
    expect(await finishEndedCourses(NOW, 'UTC')).toStrictEqual({ names: [], cancelled: [] })
    expect(await finishEndedCourses(NOW, 'Asia/Manila')).toStrictEqual({ names: ['Amoxicillin'], cancelled: [] })
  })

  it('ends a period where it began, as finishMed does, when the clock reads earlier than that', async () => {
    // Today is 2026-12-05, so the course that ended on the 4th is over, but its period began on the 6th (the clock was set back).
    const med = makeMed({
      periods: [{ schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-12-01', endDate: '2026-12-04', from: LATER }],
    })
    await db.meds.add(med)

    await finishEndedCourses(EDITED, 'Asia/Manila')

    expect((await db.meds.get(med.id))?.periods).toStrictEqual([{ ...med.periods[0], to: LATER }])
  })
})

describe('useMeds', () => {
  it('gives every med, oldest first, and follows changes', async () => {
    // The ids sort the other way round, so only createdAt gives this order.
    const older = makeMed({ id: 'med-b', name: 'Metformin', createdAt: ADDED })
    const newer = makeMed({ id: 'med-a', name: 'Amlodipine', status: 'finished', createdAt: EDITED })
    await db.meds.bulkAdd([newer, older])

    const { result } = renderHook(() => useMeds())
    await waitFor(() => expect(result.current).toStrictEqual([older, newer]))

    const newest = makeMed({ id: 'med-0', name: 'Cetirizine', createdAt: LATER })
    await db.meds.add(newest)
    await waitFor(() => expect(result.current).toStrictEqual([older, newer, newest]))
  })
})
