// @vitest-environment node
// Worker code: no DOM, as in a service worker.
import { beforeEach, describe, expect, it } from 'vitest'
import { copy } from '../copy'
import { setSetting } from '../data/settings'
import { db } from '../db/db'
import { formatTime } from '../domain/format'
import type { Med } from '../domain/types'
import { makeLog, makeMed, makeSnooze, resetDb } from '../test/db'
import { buildReminder, type ReminderNote } from './reminder'

// Instants on the wall clock of Asia/Manila (+08:00). makeMed's med is Metformin, 1 tablet, daily at
// 08:00 from 2026-12-01. The server pings at the minute, so a ping can land a little early or late.

const TZ = 'Asia/Manila'
const at = (iso: string): number => Date.parse(iso)
const SLOT = at('2026-12-05T08:00:00+08:00')

function daily(times: string[], overrides: Partial<Med> = {}): Med {
  return makeMed({ periods: [{ schedule: { kind: 'daily', times }, startDate: '2026-12-01', from: 0 }], ...overrides })
}

/** What every "check your meds" note reads: no dose named, no buttons. */
const CHECK_MEDS: Omit<ReminderNote, 'url'> = {
  title: copy.push.checkMeds,
  body: '',
  tag: 'tabs-dose',
  doses: [],
  actions: false,
}

beforeEach(async () => {
  await resetDb()
})

/** Marks misses up to 08:00 as reviewed: yesterday's 08:00 Metformin is a miss of the last 24 hours at 08:00 and before. */
const reviewed = () => setSetting('missedReviewedUntil', SLOT)

describe('buildReminder', () => {
  it('names the one dose due now, with its amount, and the note as the body', async () => {
    const med = makeMed({ note: 'after breakfast' })
    await db.meds.add(med)

    expect(await buildReminder(SLOT + 30_000, TZ, '12h')).toStrictEqual({
      title: 'Time for Metformin, 1 tablet.',
      body: 'after breakfast',
      tag: 'tabs-dose',
      doses: [{ medId: med.id, slotAt: SLOT }],
      url: '/today',
      actions: true,
    })
  })

  it('leaves the body empty when the med has no note', async () => {
    const med = makeMed({ amount: 1.5 })
    await db.meds.add(med)

    const note = await buildReminder(SLOT, TZ, '12h')

    expect(note.title).toBe('Time for Metformin, 1½ tablets.')
    expect(note.body).toBe('')
  })

  it('makes one note for two meds at the same minute, listing both (Review Focus 3)', async () => {
    const metformin = daily(['08:00'], { id: 'metformin' })
    const vitaminD = daily(['08:00'], { id: 'vitamin-d', name: 'Vitamin D', unit: 'capsule' })
    await db.meds.bulkAdd([vitaminD, metformin])

    expect(await buildReminder(SLOT + 45_000, TZ, '12h')).toStrictEqual({
      title: copy.push.timeForGroup(formatTime(SLOT, TZ, '12h')),
      body: 'Metformin 1 tablet · Vitamin D 1 capsule',
      tag: 'tabs-dose',
      doses: [
        { medId: 'metformin', slotAt: SLOT },
        { medId: 'vitamin-d', slotAt: SLOT },
      ],
      url: '/today',
      actions: true,
    })
    expect(copy.push.timeForGroup(formatTime(SLOT, TZ, '12h'))).toBe(`Time for your 8:00${String.fromCharCode(0xa0)}AM meds`)
  })

  it('writes the group time in the time format setting', async () => {
    await db.meds.bulkAdd([daily(['20:00']), daily(['20:00'], { name: 'Losartan' })])
    const evening = at('2026-12-05T20:00:00+08:00')

    expect((await buildReminder(evening, TZ, '24h')).title).toBe('Time for your 20:00 meds')
  })

  it('titles a group with the earliest time matched, a snooze firing or a slot', async () => {
    const snoozed = daily(['07:50'], { id: 'amlodipine', name: 'Amlodipine' })
    const late = daily(['08:01'], { id: 'losartan', name: 'Losartan' })
    const snoozedSlot = at('2026-12-05T07:50:00+08:00')
    await db.meds.bulkAdd([snoozed, late])
    await db.snoozes.add(makeSnooze({ medId: snoozed.id, slotAt: snoozedSlot, fireAt: at('2026-12-05T08:00:20+08:00') }))

    const note = await buildReminder(at('2026-12-05T08:00:40+08:00'), TZ, '12h')

    // Not 7:50 (the snoozed dose's slot) and not 8:01 (the later slot).
    expect(note.title).toBe(copy.push.timeForGroup(formatTime(SLOT, TZ, '12h')))
    expect(note.doses).toStrictEqual([
      { medId: 'amlodipine', slotAt: snoozedSlot },
      { medId: 'losartan', slotAt: at('2026-12-05T08:01:00+08:00') },
    ])
  })

  it('reminds of a snoozed dose when its snooze fires', async () => {
    const med = daily(['07:30'])
    const slotAt = at('2026-12-05T07:30:00+08:00')
    await db.meds.add(med)
    await db.snoozes.bulkAdd([
      makeSnooze({ medId: med.id, slotAt, fireAt: at('2026-12-05T07:45:00+08:00') }),
      makeSnooze({ medId: med.id, slotAt, fireAt: SLOT }), // the latest one
    ])

    const note = await buildReminder(SLOT + 20_000, TZ, '12h')

    expect(note.title).toBe('Time for Metformin, 1 tablet.')
    expect(note.doses).toStrictEqual([{ medId: med.id, slotAt }])
    expect(note.actions).toBe(true)
  })

  it('leaves out a dose snoozed past the ping that its slot would match', async () => {
    const med = makeMed()
    await db.meds.add(med)
    await db.snoozes.add(makeSnooze({ medId: med.id, slotAt: SLOT, fireAt: SLOT + 10 * 60_000 }))

    expect(await buildReminder(SLOT + 60_000, TZ, '12h')).toStrictEqual({ ...CHECK_MEDS, url: '/today' })
  })

  it('says only "Time to check your meds." when the dose was already logged in the app', async () => {
    const med = makeMed()
    await db.meds.add(med)
    await db.doseLogs.add(makeLog({ medId: med.id, slotAt: SLOT, at: SLOT - 60_000 }))
    await reviewed()

    expect(await buildReminder(SLOT, TZ, '12h')).toStrictEqual({ ...CHECK_MEDS, url: '/today' })
  })

  it('matches a dose up to 2 minutes either side of the ping, and not 5 minutes off', async () => {
    const med = makeMed()
    await db.meds.add(med)
    await reviewed()

    expect((await buildReminder(SLOT - 2 * 60_000, TZ, '12h')).doses).toStrictEqual([{ medId: med.id, slotAt: SLOT }])
    expect((await buildReminder(SLOT + 2 * 60_000, TZ, '12h')).doses).toStrictEqual([{ medId: med.id, slotAt: SLOT }])
    expect(await buildReminder(SLOT + 5 * 60_000, TZ, '12h')).toStrictEqual({ ...CHECK_MEDS, url: '/today' })
    expect(await buildReminder(SLOT - 5 * 60_000, TZ, '12h')).toStrictEqual({ ...CHECK_MEDS, url: '/today' })
  })

  it('matches a dose across midnight', async () => {
    const med = daily(['23:59'])
    await db.meds.add(med)
    const slotAt = at('2026-12-05T23:59:00+08:00')

    const afterMidnight = await buildReminder(at('2026-12-06T00:00:30+08:00'), TZ, '12h')
    const beforeMidnight = await buildReminder(at('2026-12-05T23:58:00+08:00'), TZ, '12h')

    expect(afterMidnight.doses).toStrictEqual([{ medId: med.id, slotAt }])
    expect(beforeMidnight.doses).toStrictEqual([{ medId: med.id, slotAt }])
  })

  it('opens the missed-dose screen when a miss is waiting for review', async () => {
    const early = daily(['06:00'], { name: 'Amlodipine' })
    const med = makeMed()
    await db.meds.bulkAdd([early, med])

    const note = await buildReminder(SLOT, TZ, '12h')

    expect(note.url).toBe('/missed')
    expect(note.doses).toStrictEqual([{ medId: med.id, slotAt: SLOT }])
  })

  it('opens Today once the misses were reviewed', async () => {
    await db.meds.bulkAdd([daily(['06:00'], { name: 'Amlodipine' })])
    await setSetting('missedReviewedUntil', at('2026-12-05T07:00:00+08:00'))

    expect(await buildReminder(SLOT, TZ, '12h')).toStrictEqual({ ...CHECK_MEDS, url: '/today' })
  })

  it('says "Time to check your meds." with no meds at all', async () => {
    expect(await buildReminder(SLOT, TZ, '12h')).toStrictEqual({ ...CHECK_MEDS, url: '/today' })
  })
})
