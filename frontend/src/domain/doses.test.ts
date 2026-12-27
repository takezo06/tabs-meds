import { describe, expect, it } from 'vitest'
import { makeLog, makeMed, makeSnooze } from '../test/db'
import {
  dayProgress,
  dosesOnDate,
  isAsNeededLog,
  lastDayOfCourse,
  missedToReview,
  nextGroup,
  sameSchedule,
  showsSlotTime,
  statusOf,
  todayDate,
} from './doses'
import type { Dose, DoseStatus, LocalTime, Med, Schedule, SchedulePeriod } from './types'

// Tests run in Asia/Manila (src/test/setup.ts), but every call passes its zone and every instant is
// written with its offset, so nothing depends on the machine. makeMed's med is Metformin, daily at 08:00
// from 2026-12-01, with one period that has always applied.

const TZ = 'Asia/Manila'
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const at = (iso: string) => Date.parse(iso)

type Span = Partial<Omit<SchedulePeriod, 'schedule'>>

/** A period starting 2026-12-01 that counts slots from `from` (default: always) up to `to` (default: never). */
function period(schedule: Schedule, span: Span = {}): SchedulePeriod {
  return { schedule, startDate: '2026-12-01', from: 0, ...span }
}

const daily = (times: LocalTime[], span: Span = {}) => period({ kind: 'daily', times }, span)
const asNeeded = (span: Span = {}) => period({ kind: 'asNeeded' }, span)

/** What most tests check about a list of doses: whose, when, and in what state, in order. */
function summary(doses: Dose[]): { med: string; slotAt: number; status: DoseStatus }[] {
  return doses.map((dose) => ({ med: dose.med.name, slotAt: dose.slotAt, status: dose.status }))
}

/** A dose built by hand, for the functions that only read doses. */
function doseAt(med: Med, iso: string, status: DoseStatus): Dose {
  return { med, slotAt: at(iso), status }
}

describe('showsSlotTime', () => {
  const taken = (slot: string, takenAt: string): Dose => {
    const med = makeMed()
    return { ...doseAt(med, slot, 'taken'), log: makeLog({ medId: med.id, slotAt: at(slot), at: at(takenAt) }) }
  }

  it.each([
    ['on time', '2026-12-05T08:02:00+08:00', false],
    ['exactly 60 minutes late', '2026-12-05T09:00:00+08:00', false],
    ['more than 60 minutes late', '2026-12-05T09:01:00+08:00', true],
    ['exactly 60 minutes early', '2026-12-05T07:00:00+08:00', false],
    ['more than 60 minutes early', '2026-12-05T06:59:00+08:00', true],
  ])('a dose taken %s', (_when, takenAt, shows) => {
    expect(showsSlotTime(taken('2026-12-05T08:00:00+08:00', takenAt), TZ)).toBe(shows)
  })

  it('shows for a dose taken past midnight, on another date than its own', () => {
    expect(showsSlotTime(taken('2026-12-05T23:50:00+08:00', '2026-12-06T00:10:00+08:00'), TZ)).toBe(true)
  })

  it.each(['due', 'later', 'missed', 'skipped'] as const)('always shows for a %s dose', (status) => {
    expect(showsSlotTime(doseAt(makeMed(), '2026-12-05T08:00:00+08:00', status), TZ)).toBe(true)
  })
})

describe('statusOf', () => {
  const slot = at('2026-12-05T08:00+08:00')

  it('is Later before the slot', () => {
    expect(statusOf(slot, undefined, undefined, slot - MINUTE)).toBe('later')
    expect(statusOf(slot, undefined, undefined, slot - 1)).toBe('later')
  })

  it('is Due now from the slot until exactly 60 minutes after it', () => {
    expect(statusOf(slot, undefined, undefined, slot)).toBe('due')
    expect(statusOf(slot, undefined, undefined, slot + 59 * MINUTE)).toBe('due')
    expect(statusOf(slot, undefined, undefined, slot + 60 * MINUTE)).toBe('due')
  })

  it('is Missed once more than 60 minutes have passed', () => {
    expect(statusOf(slot, undefined, undefined, slot + 60 * MINUTE + 1)).toBe('missed')
    expect(statusOf(slot, undefined, undefined, slot + 61 * MINUTE)).toBe('missed')
  })

  it("takes any log's action, whatever the time and any snooze", () => {
    const taken = makeLog({ slotAt: slot, action: 'taken', at: slot - 30 * MINUTE })
    const skipped = makeLog({ slotAt: slot, action: 'skipped', at: slot + 2 * HOUR })
    for (const now of [slot - HOUR, slot, slot + 30 * MINUTE, slot + 5 * HOUR]) {
      expect(statusOf(slot, taken, undefined, now)).toBe('taken')
      expect(statusOf(slot, skipped, undefined, now)).toBe('skipped')
      expect(statusOf(slot, taken, slot + 10 * MINUTE, now)).toBe('taken')
    }
  })

  // Review Focus 1: a snoozed dose must not turn Missed while snoozed.
  it('keeps a snoozed dose Due now until 60 minutes after its snooze time', () => {
    const snoozedUntil = at('2026-12-05T09:30+08:00')
    expect(statusOf(slot, undefined, snoozedUntil, at('2026-12-05T10:00+08:00'))).toBe('due')
    expect(statusOf(slot, undefined, snoozedUntil, at('2026-12-05T10:30+08:00'))).toBe('due')
    expect(statusOf(slot, undefined, snoozedUntil, at('2026-12-05T10:31+08:00'))).toBe('missed')
  })

  it('never lets a snooze shorten the window or open it before the slot', () => {
    const early = slot - 10 * MINUTE
    expect(statusOf(slot, undefined, early, slot + 60 * MINUTE)).toBe('due')
    expect(statusOf(slot, undefined, early, slot + 61 * MINUTE)).toBe('missed')
    expect(statusOf(slot, undefined, slot + 30 * MINUTE, slot - MINUTE)).toBe('later')
  })
})

describe('todayDate', () => {
  it("is the date on the zone's wall clock", () => {
    expect(todayDate(at('2026-12-05T23:59:59.999+08:00'), TZ)).toBe('2026-12-05')
    expect(todayDate(at('2026-12-06T00:00+08:00'), TZ)).toBe('2026-12-06')
    expect(todayDate(at('2026-12-06T00:00+08:00'), 'UTC')).toBe('2026-12-05')
  })
})

describe('dosesOnDate', () => {
  it("lists the day's slots with their status, by time and then med name", () => {
    const vitaminD = makeMed({ name: 'Vitamin D', periods: [daily(['20:00', '08:00'])] })
    const amlodipine = makeMed({ name: 'Amlodipine' })
    const log = makeLog({
      medId: amlodipine.id,
      slotAt: at('2026-12-05T08:00+08:00'),
      at: at('2026-12-05T08:05+08:00'),
    })
    const doses = dosesOnDate([vitaminD, amlodipine], [log], [], '2026-12-05', TZ, at('2026-12-05T08:30+08:00'))

    expect(summary(doses)).toEqual([
      { med: 'Amlodipine', slotAt: at('2026-12-05T08:00+08:00'), status: 'taken' },
      { med: 'Vitamin D', slotAt: at('2026-12-05T08:00+08:00'), status: 'due' },
      { med: 'Vitamin D', slotAt: at('2026-12-05T20:00+08:00'), status: 'later' },
    ])
    expect(doses[0]).toStrictEqual({ med: amlodipine, slotAt: at('2026-12-05T08:00+08:00'), status: 'taken', log })
    expect(doses[1]).toStrictEqual({ med: vitaminD, slotAt: at('2026-12-05T08:00+08:00'), status: 'due' })
  })

  it('orders meds of the same name by id', () => {
    const b = makeMed({ id: 'med-b' })
    const a = makeMed({ id: 'med-a' })
    const doses = dosesOnDate([b, a], [], [], '2026-12-05', TZ, at('2026-12-05T07:00+08:00'))
    expect(doses.map((dose) => dose.med.id)).toEqual(['med-a', 'med-b'])
  })

  it('handles weekday and every-N-hours schedules', () => {
    // 2026-12-05 is a Saturday.
    const weekdays = makeMed({
      name: 'Weekdays',
      periods: [period({ kind: 'weekdays', days: [1, 3, 6], times: ['09:00'] })],
    })
    const weekend = makeMed({
      name: 'Weekend off',
      periods: [period({ kind: 'weekdays', days: [1, 2, 3, 4, 5], times: ['09:00'] })],
    })
    const interval = makeMed({
      name: 'Interval',
      periods: [period({ kind: 'interval', everyHours: 8, startTime: '06:00' })],
    })
    const doses = dosesOnDate([weekdays, weekend, interval], [], [], '2026-12-05', TZ, at('2026-12-05T05:00+08:00'))
    expect(summary(doses)).toEqual([
      { med: 'Interval', slotAt: at('2026-12-05T06:00+08:00'), status: 'later' },
      { med: 'Weekdays', slotAt: at('2026-12-05T09:00+08:00'), status: 'later' },
      { med: 'Interval', slotAt: at('2026-12-05T14:00+08:00'), status: 'later' },
      { med: 'Interval', slotAt: at('2026-12-05T22:00+08:00'), status: 'later' },
    ])
  })

  it('starts a med added mid-day at its next slot, so it is never born Missed', () => {
    const created = at('2026-12-05T14:00+08:00')
    const med = makeMed({
      createdAt: created,
      periods: [daily(['08:00', '21:00'], { startDate: '2026-12-05', from: created })],
    })

    expect(summary(dosesOnDate([med], [], [], '2026-12-05', TZ, created))).toEqual([
      { med: 'Metformin', slotAt: at('2026-12-05T21:00+08:00'), status: 'later' },
    ])
    expect(summary(dosesOnDate([med], [], [], '2026-12-06', TZ, at('2026-12-06T08:30+08:00')))).toEqual([
      { med: 'Metformin', slotAt: at('2026-12-06T08:00+08:00'), status: 'due' },
      { med: 'Metformin', slotAt: at('2026-12-06T21:00+08:00'), status: 'later' },
    ])
  })

  describe('after a schedule edit at 10:00 from 08:00 to 09:00 and 20:00', () => {
    const edit = at('2026-12-05T10:00+08:00')
    const med = makeMed({
      periods: [daily(['08:00'], { to: edit }), daily(['09:00', '20:00'], { startDate: '2026-12-05', from: edit })],
    })
    const now = at('2026-12-05T10:30+08:00')

    // R53, from the spec: "Past unlogged slots of the old schedule today drop out."
    it('drops the unlogged old 08:00 on the day of the edit but keeps it on the days before', () => {
      // The new 09:00 came before the edit, so it is no slot that day either: only 20:00 is.
      expect(summary(dosesOnDate([med], [], [], '2026-12-05', TZ, now))).toEqual([
        { med: 'Metformin', slotAt: at('2026-12-05T20:00+08:00'), status: 'later' },
      ])
      expect(summary(dosesOnDate([med], [], [], '2026-12-04', TZ, now))).toEqual([
        { med: 'Metformin', slotAt: at('2026-12-04T08:00+08:00'), status: 'missed' },
      ])
      expect(summary(dosesOnDate([med], [], [], '2026-12-06', TZ, now))).toEqual([
        { med: 'Metformin', slotAt: at('2026-12-06T09:00+08:00'), status: 'later' },
        { med: 'Metformin', slotAt: at('2026-12-06T20:00+08:00'), status: 'later' },
      ])
    })

    it('still shows the 08:00 dose logged under the old schedule as taken', () => {
      const log = makeLog({ medId: med.id, slotAt: at('2026-12-05T08:00+08:00'), at: at('2026-12-05T08:02+08:00') })
      const doses = dosesOnDate([med], [log], [], '2026-12-05', TZ, now)
      expect(summary(doses)).toEqual([
        { med: 'Metformin', slotAt: at('2026-12-05T08:00+08:00'), status: 'taken' },
        { med: 'Metformin', slotAt: at('2026-12-05T20:00+08:00'), status: 'later' },
      ])
      expect(doses[0].log).toBe(log)
    })

    it('does not send the dropped 08:00 to the missed-dose screen', () => {
      expect(missedToReview([med], [], [], TZ, at('2026-12-05T11:00+08:00'), 0)).toEqual([])
    })
  })

  it('keeps the unlogged slots of a med finished and restarted the same day', () => {
    // A finish is no edit, even when a restart follows: the restarted period starts later than the old one ends.
    const finished = at('2026-12-05T10:00+08:00')
    const restarted = at('2026-12-05T10:30+08:00')
    const med = makeMed({
      periods: [daily(['08:00'], { to: finished }), daily(['08:00'], { startDate: '2026-12-05', from: restarted })],
    })
    const now = at('2026-12-05T11:00+08:00')
    const missed = [{ med: 'Metformin', slotAt: at('2026-12-05T08:00+08:00'), status: 'missed' }]
    expect(summary(dosesOnDate([med], [], [], '2026-12-05', TZ, now))).toEqual(missed)
    expect(summary(missedToReview([med], [], [], TZ, now, 0))).toEqual(missed)
  })

  it("keeps a finished period's slots when the restarted med is edited later that day", () => {
    // Finished at 10:00, restarted at 10:30 with the same schedule, edited at 14:00 to 12:00 and 18:00. The edit
    // ends the restarted schedule only, so the finished period keeps its 08:00.
    const finished = at('2026-12-05T10:00+08:00')
    const restarted = at('2026-12-05T10:30+08:00')
    const edit = at('2026-12-05T14:00+08:00')
    const med = makeMed({
      periods: [
        daily(['08:00'], { to: finished }),
        daily(['08:00'], { startDate: '2026-12-05', from: restarted, to: edit }),
        daily(['12:00', '18:00'], { startDate: '2026-12-05', from: edit }),
      ],
    })
    expect(summary(dosesOnDate([med], [], [], '2026-12-05', TZ, at('2026-12-05T14:30+08:00')))).toEqual([
      { med: 'Metformin', slotAt: at('2026-12-05T08:00+08:00'), status: 'missed' },
      { med: 'Metformin', slotAt: at('2026-12-05T18:00+08:00'), status: 'later' },
    ])
  })

  it('drops old slots on the date of the edit, so an edit just after midnight drops nothing the day before', () => {
    const edit = at('2026-12-06T00:05+08:00')
    const med = makeMed({ periods: [daily(['00:00', '23:30'], { to: edit }), daily(['09:00'], { from: edit })] })
    const now = at('2026-12-06T00:10+08:00')
    expect(summary(dosesOnDate([med], [], [], '2026-12-05', TZ, now))).toEqual([
      { med: 'Metformin', slotAt: at('2026-12-05T00:00+08:00'), status: 'missed' },
      { med: 'Metformin', slotAt: at('2026-12-05T23:30+08:00'), status: 'due' },
    ])
    // The old 00:00 on the 6th came before the edit, unlogged: it drops out like any other.
    expect(summary(dosesOnDate([med], [], [], '2026-12-06', TZ, now))).toEqual([
      { med: 'Metformin', slotAt: at('2026-12-06T09:00+08:00'), status: 'later' },
    ])
  })

  it('counts a slot at the exact moment a period ends under what comes after', () => {
    const moment = at('2026-12-05T20:00+08:00')
    // Finished at 20:00: its 20:00 is past the end; a finish keeps its 08:00.
    const finished = makeMed({
      name: 'Finished',
      status: 'finished',
      periods: [daily(['08:00', '20:00'], { to: moment })],
    })
    // Edited at 20:00: the new period's first slot is at its start; the old 08:00 dropped out with the edit.
    const edited = makeMed({
      name: 'Edited',
      periods: [daily(['08:00'], { to: moment }), daily(['20:00'], { from: moment })],
    })
    expect(summary(dosesOnDate([finished, edited], [], [], '2026-12-05', TZ, moment))).toEqual([
      { med: 'Finished', slotAt: at('2026-12-05T08:00+08:00'), status: 'missed' },
      { med: 'Edited', slotAt: at('2026-12-05T20:00+08:00'), status: 'due' },
    ])
  })

  // R60: a slot of the old schedule snoozed before the edit. Snoozed at 09:00 for 10 minutes, the 08:00 waits
  // until 09:10, so it stays Due now until 10:10 (Review Focus 1). The edit comes at 09:30.
  describe('with the 08:00 snoozed at 09:00 and an edit at 09:30', () => {
    const edit = at('2026-12-05T09:30+08:00')
    const slot = at('2026-12-05T08:00+08:00')
    const snoozedUntil = at('2026-12-05T09:10+08:00')

    it('drops it all the same when the edit brings new times (R53)', () => {
      const med = makeMed({ periods: [daily(['08:00'], { to: edit }), daily(['12:00'], { from: edit })] })
      const snoozes = [makeSnooze({ medId: med.id, slotAt: slot, fireAt: snoozedUntil })]
      // Kept, it would be Due now at 09:45 and Missed at 10:15.
      expect(summary(dosesOnDate([med], [], snoozes, '2026-12-05', TZ, at('2026-12-05T09:45+08:00')))).toEqual([
        { med: 'Metformin', slotAt: at('2026-12-05T12:00+08:00'), status: 'later' },
      ])
      expect(missedToReview([med], [], snoozes, TZ, at('2026-12-05T10:15+08:00'), 0)).toEqual([])
    })

    it('keeps it Due now while snoozed, and Missed after, when only the end date changes (R58)', () => {
      const med = makeMed({
        periods: [
          daily(['08:00'], { endDate: '2026-12-10', to: edit }),
          daily(['08:00'], { endDate: '2026-12-20', from: edit }),
        ],
      })
      const snoozes = [makeSnooze({ medId: med.id, slotAt: slot, fireAt: snoozedUntil })]
      expect(dosesOnDate([med], [], snoozes, '2026-12-05', TZ, at('2026-12-05T09:45+08:00'))).toStrictEqual([
        { med, slotAt: slot, status: 'due', snoozedUntil },
      ])
      expect(summary(missedToReview([med], [], snoozes, TZ, at('2026-12-05T10:15+08:00'), 0))).toEqual([
        { med: 'Metformin', slotAt: slot, status: 'missed' },
      ])
    })
  })

  // R60: two edits on one date. Each real edit drops the unlogged slots of the schedule it ends (R53), and a
  // change of dates alone ends none (R58), wherever it falls.
  describe('with two edits on one date, at 10:00 and 14:00', () => {
    const first = at('2026-12-05T10:00+08:00')
    const second = at('2026-12-05T14:00+08:00')
    const now = at('2026-12-05T14:30+08:00')

    it('drops the unlogged slots of both old schedules that day, and keeps a logged one', () => {
      // 08:00 until 10:00, then 12:00 until 14:00, then 18:00.
      const med = makeMed({
        periods: [
          daily(['08:00'], { to: first }),
          daily(['12:00'], { from: first, to: second }),
          daily(['18:00'], { from: second }),
        ],
      })
      expect(summary(dosesOnDate([med], [], [], '2026-12-05', TZ, now))).toEqual([
        { med: 'Metformin', slotAt: at('2026-12-05T18:00+08:00'), status: 'later' },
      ])
      const log = makeLog({ medId: med.id, slotAt: at('2026-12-05T12:00+08:00'), at: at('2026-12-05T12:05+08:00') })
      expect(summary(dosesOnDate([med], [log], [], '2026-12-05', TZ, now))).toEqual([
        { med: 'Metformin', slotAt: at('2026-12-05T12:00+08:00'), status: 'taken' },
        { med: 'Metformin', slotAt: at('2026-12-05T18:00+08:00'), status: 'later' },
      ])
      expect(summary(dosesOnDate([med], [], [], '2026-12-04', TZ, now))).toEqual([
        { med: 'Metformin', slotAt: at('2026-12-04T08:00+08:00'), status: 'missed' },
      ])
    })

    it('drops the old 08:00 at the change of times, though a change of the end date came between', () => {
      // 08:00 until 10:00, the same 08:00 with a later end date until 14:00, then 12:00 and 18:00.
      const med = makeMed({
        periods: [
          daily(['08:00'], { endDate: '2026-12-10', to: first }),
          daily(['08:00'], { endDate: '2026-12-20', from: first, to: second }),
          daily(['12:00', '18:00'], { endDate: '2026-12-20', from: second }),
        ],
      })
      expect(summary(dosesOnDate([med], [], [], '2026-12-05', TZ, now))).toEqual([
        { med: 'Metformin', slotAt: at('2026-12-05T18:00+08:00'), status: 'later' },
      ])
      expect(missedToReview([med], [], [], TZ, now, 0)).toEqual([])
    })

    it('keeps the new 12:00 when the second edit changes only the end date', () => {
      // 08:00 until 10:00, then 12:00 until 14:00, then the same 12:00 with a later end date.
      const med = makeMed({
        periods: [
          daily(['08:00'], { to: first }),
          daily(['12:00'], { endDate: '2026-12-10', from: first, to: second }),
          daily(['12:00'], { endDate: '2026-12-20', from: second }),
        ],
      })
      const missed = [{ med: 'Metformin', slotAt: at('2026-12-05T12:00+08:00'), status: 'missed' }]
      expect(summary(dosesOnDate([med], [], [], '2026-12-05', TZ, now))).toEqual(missed)
      expect(summary(missedToReview([med], [], [], TZ, now, 0))).toEqual(missed)
    })
  })

  // R58: C1 also opens a new period when only the start or end date changes. That brings no new schedule,
  // so the old period keeps its slots before the change, as after a finish.
  describe('after a change of the course dates at 10:00 (R58)', () => {
    const edit = at('2026-12-05T10:00+08:00')
    const now = at('2026-12-05T10:30+08:00')
    const slot = at('2026-12-05T08:00+08:00')
    const missed = [{ med: 'Metformin', slotAt: slot, status: 'missed' }]

    it('keeps the unlogged 08:00 Missed when only the end date changes', () => {
      const med = makeMed({
        periods: [
          daily(['08:00'], { endDate: '2026-12-10', to: edit }),
          daily(['08:00'], { endDate: '2026-12-20', from: edit }),
        ],
      })
      expect(summary(dosesOnDate([med], [], [], '2026-12-05', TZ, now))).toEqual(missed)
      expect(summary(missedToReview([med], [], [], TZ, now, 0))).toEqual(missed)
    })

    it('keeps it when only the start date changes', () => {
      const med = makeMed({
        periods: [daily(['08:00'], { to: edit }), daily(['08:00'], { startDate: '2026-11-20', from: edit })],
      })
      expect(summary(dosesOnDate([med], [], [], '2026-12-05', TZ, now))).toEqual(missed)
      expect(summary(missedToReview([med], [], [], TZ, now, 0))).toEqual(missed)
    })

    it('keeps it when the times change on a later day', () => {
      // The times change at 10:00 on the 6th: that edit drops the 6th's unlogged 08:00, not the 5th's.
      const later = at('2026-12-06T10:00+08:00')
      const med = makeMed({
        periods: [
          daily(['08:00'], { endDate: '2026-12-10', to: edit }),
          daily(['08:00'], { endDate: '2026-12-20', from: edit, to: later }),
          daily(['12:00'], { endDate: '2026-12-20', from: later }),
        ],
      })
      expect(summary(dosesOnDate([med], [], [], '2026-12-05', TZ, now))).toEqual(missed)
      expect(summary(dosesOnDate([med], [], [], '2026-12-06', TZ, at('2026-12-06T10:30+08:00')))).toEqual([
        { med: 'Metformin', slotAt: at('2026-12-06T12:00+08:00'), status: 'later' },
      ])
    })

    // Schedules compare as values, with times and days as sets. The end date changes in every row, so the rows
    // that keep the 08:00 are changes of dates alone. 2026-12-05 is a Saturday (6), and every old schedule has
    // an 08:00 slot that day.
    it.each<{ change: string; before: Schedule; after: Schedule; kept: boolean }>([
      {
        change: 'the same times in another order',
        before: { kind: 'daily', times: ['08:00', '20:00'] },
        after: { kind: 'daily', times: ['20:00', '08:00'] },
        kept: true,
      },
      {
        change: 'the same times with one repeated',
        before: { kind: 'daily', times: ['08:00', '20:00'] },
        after: { kind: 'daily', times: ['20:00', '08:00', '20:00'] },
        kept: true,
      },
      {
        change: 'the same weekdays in another order',
        before: { kind: 'weekdays', days: [6, 1, 3], times: ['08:00'] },
        after: { kind: 'weekdays', days: [1, 3, 6], times: ['08:00'] },
        kept: true,
      },
      {
        change: 'the same interval',
        before: { kind: 'interval', everyHours: 12, startTime: '08:00' },
        after: { kind: 'interval', everyHours: 12, startTime: '08:00' },
        kept: true,
      },
      {
        change: 'new times',
        before: { kind: 'daily', times: ['08:00', '20:00'] },
        after: { kind: 'daily', times: ['08:00', '21:00'] },
        kept: false,
      },
      {
        change: 'one time fewer',
        before: { kind: 'daily', times: ['08:00', '20:00'] },
        after: { kind: 'daily', times: ['08:00'] },
        kept: false,
      },
      {
        change: 'new weekdays',
        before: { kind: 'weekdays', days: [1, 3, 6], times: ['08:00'] },
        after: { kind: 'weekdays', days: [1, 3, 5, 6], times: ['08:00'] },
        kept: false,
      },
      {
        change: 'new times on the same weekdays',
        before: { kind: 'weekdays', days: [1, 3, 6], times: ['08:00'] },
        after: { kind: 'weekdays', days: [1, 3, 6], times: ['08:00', '20:00'] },
        kept: false,
      },
      {
        change: 'a new interval',
        before: { kind: 'interval', everyHours: 12, startTime: '08:00' },
        after: { kind: 'interval', everyHours: 6, startTime: '08:00' },
        kept: false,
      },
      {
        change: 'a new interval start',
        before: { kind: 'interval', everyHours: 12, startTime: '08:00' },
        after: { kind: 'interval', everyHours: 12, startTime: '02:00' },
        kept: false,
      },
      {
        change: 'a new kind at the same times',
        before: { kind: 'daily', times: ['08:00'] },
        after: { kind: 'weekdays', days: [0, 1, 2, 3, 4, 5, 6], times: ['08:00'] },
        kept: false,
      },
    ])('with $change, keeps the unlogged 08:00: $kept', ({ before, after, kept }) => {
      const med = makeMed({
        periods: [
          period(before, { endDate: '2026-12-10', to: edit }),
          period(after, { endDate: '2026-12-20', from: edit }),
        ],
      })
      const at0800 = (doses: Dose[]) => summary(doses.filter((dose) => dose.slotAt === slot))
      expect(at0800(dosesOnDate([med], [], [], '2026-12-05', TZ, now))).toEqual(kept ? missed : [])
      expect(at0800(missedToReview([med], [], [], TZ, now, 0))).toEqual(kept ? missed : [])
    })
  })

  it('gives a finished med no doses after it was finished', () => {
    const finished = at('2026-12-05T12:00+08:00')
    const med = makeMed({ status: 'finished', periods: [daily(['08:00', '20:00'], { to: finished })] })
    const now = at('2026-12-06T09:00+08:00')
    expect(summary(dosesOnDate([med], [], [], '2026-12-05', TZ, now))).toEqual([
      { med: 'Metformin', slotAt: at('2026-12-05T08:00+08:00'), status: 'missed' },
    ])
    expect(dosesOnDate([med], [], [], '2026-12-06', TZ, now)).toEqual([])
  })

  it('ends a course after its end date', () => {
    const med = makeMed({ periods: [daily(['08:00'], { endDate: '2026-12-07' })] })
    const now = at('2026-12-07T07:00+08:00')
    expect(summary(dosesOnDate([med], [], [], '2026-12-07', TZ, now))).toEqual([
      { med: 'Metformin', slotAt: at('2026-12-07T08:00+08:00'), status: 'later' },
    ])
    expect(dosesOnDate([med], [], [], '2026-12-08', TZ, now)).toEqual([])
  })

  describe('never drops a logged dose', () => {
    it('keeps a dose logged early for a slot the med was then finished before', () => {
      // The 20:00 dose was skipped in the morning, then the med was finished at noon: no period covers 20:00 now.
      const finished = at('2026-12-05T12:00+08:00')
      const med = makeMed({ status: 'finished', periods: [daily(['08:00', '20:00'], { to: finished })] })
      const log = makeLog({
        medId: med.id,
        slotAt: at('2026-12-05T20:00+08:00'),
        action: 'skipped',
        at: at('2026-12-05T09:00+08:00'),
      })
      const doses = dosesOnDate([med], [log], [], '2026-12-05', TZ, at('2026-12-05T12:30+08:00'))
      expect(summary(doses)).toEqual([
        { med: 'Metformin', slotAt: at('2026-12-05T08:00+08:00'), status: 'missed' },
        { med: 'Metformin', slotAt: at('2026-12-05T20:00+08:00'), status: 'skipped' },
      ])
      expect(doses[1].log).toBe(log)
    })

    it('keeps a dose logged for a time the new schedule no longer has', () => {
      // The 20:00 dose was taken early, then the evening dose moved to 21:00. The unlogged 08:00 of the
      // old schedule drops out that day (R53); the logged 20:00 stays.
      const edit = at('2026-12-05T10:00+08:00')
      const med = makeMed({
        periods: [daily(['08:00', '20:00'], { to: edit }), daily(['08:00', '21:00'], { from: edit })],
      })
      const log = makeLog({ medId: med.id, slotAt: at('2026-12-05T20:00+08:00'), at: at('2026-12-05T09:00+08:00') })
      expect(summary(dosesOnDate([med], [log], [], '2026-12-05', TZ, at('2026-12-05T10:30+08:00')))).toEqual([
        { med: 'Metformin', slotAt: at('2026-12-05T20:00+08:00'), status: 'taken' },
        { med: 'Metformin', slotAt: at('2026-12-05T21:00+08:00'), status: 'later' },
      ])
    })
  })

  describe('as-needed logs (R9)', () => {
    it("never lists an as-needed med's logs", () => {
      const med = makeMed({ name: 'Paracetamol', periods: [asNeeded()] })
      const log = makeLog({ medId: med.id, slotAt: at('2026-12-05T15:00+08:00'), at: at('2026-12-05T15:00+08:00') })
      expect(dosesOnDate([med], [log], [], '2026-12-05', TZ, at('2026-12-05T16:00+08:00'))).toEqual([])
    })

    it('leaves out a log from while the med was as needed, now that it is scheduled', () => {
      const change = at('2026-12-05T12:00+08:00')
      const med = makeMed({ periods: [asNeeded({ to: change }), daily(['20:00'], { from: change })] })
      const log = makeLog({ medId: med.id, slotAt: at('2026-12-05T09:00+08:00'), at: at('2026-12-05T09:00+08:00') })
      expect(summary(dosesOnDate([med], [log], [], '2026-12-05', TZ, at('2026-12-05T13:00+08:00')))).toEqual([
        { med: 'Metformin', slotAt: at('2026-12-05T20:00+08:00'), status: 'later' },
      ])
    })

    it("goes by the period covering the log's slot, not the current one", () => {
      // Scheduled until noon, as needed after. 07:00 is not a slot of the old schedule (say it was logged in
      // another zone) but falls in the scheduled period, so it shows; 15:00 falls in the as-needed one. The
      // switch is an edit, so the unlogged 08:00 drops out that day (R53).
      const change = at('2026-12-05T12:00+08:00')
      const med = makeMed({ periods: [daily(['08:00'], { to: change }), asNeeded({ from: change })] })
      const logs = [
        makeLog({ medId: med.id, slotAt: at('2026-12-05T07:00+08:00'), at: at('2026-12-05T07:00+08:00') }),
        makeLog({ medId: med.id, slotAt: at('2026-12-05T15:00+08:00'), at: at('2026-12-05T15:00+08:00') }),
      ]
      expect(summary(dosesOnDate([med], logs, [], '2026-12-05', TZ, at('2026-12-05T16:00+08:00')))).toEqual([
        { med: 'Metformin', slotAt: at('2026-12-05T07:00+08:00'), status: 'taken' },
      ])
    })

    // R59: an as-needed log is one written at its slot (logAsNeeded writes at === slotAt) under an as-needed
    // period. A scheduled dose taken early, with Take on a Later dose, has at < slotAt. The late row pins that
    // the rule reads equality, not order.
    it.each([
      { when: 'early (10:00)', loggedAt: '2026-12-05T10:00+08:00' },
      { when: 'late (20:10)', loggedAt: '2026-12-05T20:10+08:00' },
    ])('keeps the 20:00 dose logged $when, though the med became as needed at noon', ({ loggedAt }) => {
      const change = at('2026-12-05T12:00+08:00')
      const med = makeMed({ periods: [daily(['08:00', '20:00'], { to: change }), asNeeded({ from: change })] })
      const dose = makeLog({ medId: med.id, slotAt: at('2026-12-05T20:00+08:00'), at: at(loggedAt) })
      const fifteen = at('2026-12-05T15:00+08:00')
      const asNeededDose = makeLog({ medId: med.id, slotAt: fifteen, at: fifteen })
      const doses = dosesOnDate([med], [dose, asNeededDose], [], '2026-12-05', TZ, at('2026-12-05T21:00+08:00'))
      // The unlogged 08:00 dropped out with the switch (R53); the as-needed 15:00 is History's.
      expect(summary(doses)).toEqual([{ med: 'Metformin', slotAt: at('2026-12-05T20:00+08:00'), status: 'taken' }])
      expect(doses[0].log).toBe(dose)
    })
  })

  it('snoozes a dose until the latest fireAt among its own snoozes', () => {
    const slot = at('2026-12-05T08:00+08:00')
    const snoozed = makeMed({ name: 'Amlodipine' })
    const other = makeMed({ name: 'Losartan' })
    const snoozes = [
      // Each tap adds a row; the latest time counts, wherever it sits in the list.
      makeSnooze({ medId: snoozed.id, slotAt: slot, fireAt: at('2026-12-05T08:10+08:00') }),
      makeSnooze({ medId: snoozed.id, slotAt: slot, fireAt: at('2026-12-05T09:30+08:00') }),
      makeSnooze({ medId: snoozed.id, slotAt: slot, fireAt: at('2026-12-05T08:20+08:00') }),
      // Not this dose: the same med the day before, and a med not in the list at the same time.
      makeSnooze({ medId: snoozed.id, slotAt: at('2026-12-04T08:00+08:00'), fireAt: at('2026-12-05T11:00+08:00') }),
      makeSnooze({ medId: 'another-med', slotAt: slot, fireAt: at('2026-12-05T11:00+08:00') }),
    ]
    const doses = dosesOnDate([snoozed, other], [], snoozes, '2026-12-05', TZ, at('2026-12-05T10:15+08:00'))
    expect(doses).toStrictEqual([
      { med: snoozed, slotAt: slot, status: 'due', snoozedUntil: at('2026-12-05T09:30+08:00') },
      { med: other, slotAt: slot, status: 'missed' },
    ])
  })

  // Review Focus 2: a 23:30 dose logged at 00:10 belongs to yesterday's slot.
  describe('at midnight', () => {
    const med = makeMed({ periods: [daily(['23:30'])] })
    const slot = at('2026-12-05T23:30+08:00')

    it('keeps a 23:30 dose logged at 00:10 on the day of its slot', () => {
      const log = makeLog({ medId: med.id, slotAt: slot, at: at('2026-12-06T00:10+08:00') })
      const now = at('2026-12-06T00:15+08:00')
      expect(summary(dosesOnDate([med], [log], [], '2026-12-06', TZ, now))).toEqual([
        { med: 'Metformin', slotAt: at('2026-12-06T23:30+08:00'), status: 'later' },
      ])
      const yesterday = dosesOnDate([med], [log], [], '2026-12-05', TZ, now)
      expect(summary(yesterday)).toEqual([{ med: 'Metformin', slotAt: slot, status: 'taken' }])
      expect(yesterday[0].log).toBe(log)
    })

    it('keeps an unlogged 23:30 dose Due now past midnight, on its own day only', () => {
      const now = at('2026-12-06T00:20+08:00')
      expect(summary(dosesOnDate([med], [], [], '2026-12-05', TZ, now))).toEqual([
        { med: 'Metformin', slotAt: slot, status: 'due' },
      ])
      expect(summary(dosesOnDate([med], [], [], '2026-12-06', TZ, now))).toEqual([
        { med: 'Metformin', slotAt: at('2026-12-06T23:30+08:00'), status: 'later' },
      ])
    })
  })

  it('gives one dose when two times land on the same instant (a daylight saving gap)', () => {
    // New York jumps from 02:00 to 03:00 on 14 March 2027, so 02:30 moves to 03:00, which is also a slot.
    const tz = 'America/New_York'
    const med = makeMed({ periods: [daily(['02:30', '03:00'], { startDate: '2027-03-01' })] })
    const now = at('2027-03-14T01:00-05:00')
    expect(summary(dosesOnDate([med], [], [], '2027-03-14', tz, now))).toEqual([
      { med: 'Metformin', slotAt: at('2027-03-14T03:00-04:00'), status: 'later' },
    ])
    expect(dosesOnDate([med], [], [], '2027-03-15', tz, now)).toHaveLength(2)
  })

  it.each([
    ['Pacific/Kiritimati', '+14:00'],
    ['Pacific/Pago_Pago', '-11:00'],
  ])('finds periods and logs at both ends of the day in %s, far from UTC', (tz, offset) => {
    const local = (date: string, time: string) => at(`${date}T${time}${offset}`)
    const day = (time: string) => local('2026-12-05', time)
    // One med finished just after its 00:30, one for the whole day, one added just before its 23:30.
    const early = makeMed({ name: 'Early', status: 'finished', periods: [daily(['00:30'], { to: day('00:45') })] })
    const allDay = makeMed({ name: 'All day', periods: [daily(['12:00'])] })
    const late = makeMed({ name: 'Late', periods: [daily(['23:30'], { from: day('23:00') })] })
    // Doses taken at times no schedule has: those on the day show, those just before or after it do not.
    const logs = [
      local('2026-12-04', '23:45'),
      day('00:15'),
      day('23:45'),
      local('2026-12-06', '00:15'),
    ].map((slotAt) => makeLog({ medId: allDay.id, slotAt, at: slotAt }))
    expect(summary(dosesOnDate([early, allDay, late], logs, [], '2026-12-05', tz, day('12:00')))).toEqual([
      { med: 'All day', slotAt: day('00:15'), status: 'taken' },
      { med: 'Early', slotAt: day('00:30'), status: 'missed' },
      { med: 'All day', slotAt: day('12:00'), status: 'due' },
      { med: 'Late', slotAt: day('23:30'), status: 'later' },
      { med: 'All day', slotAt: day('23:45'), status: 'taken' },
    ])
  })
})

describe('nextGroup', () => {
  const metformin = makeMed({ name: 'Metformin' })
  const amlodipine = makeMed({ name: 'Amlodipine' })
  const losartan = makeMed({ name: 'Losartan' })

  // Review Focus 3: two meds at the same minute make one Next card.
  it('puts two meds at the same minute in one group', () => {
    const lunch = ['Losartan', 'Amlodipine'].map((name) => makeMed({ name, periods: [daily(['13:00'])] }))
    const doses = dosesOnDate(lunch, [], [], '2026-12-05', TZ, at('2026-12-05T12:00+08:00'))
    const group = nextGroup(doses)
    expect(group).toEqual({ slotAt: at('2026-12-05T13:00+08:00'), doses })
    expect(group?.doses.map((dose) => dose.med.name)).toEqual(['Amlodipine', 'Losartan'])
  })

  it('prefers the earliest due slot to a later one', () => {
    const doses = [
      doseAt(losartan, '2026-12-05T13:00+08:00', 'later'),
      doseAt(metformin, '2026-12-05T08:00+08:00', 'due'),
    ]
    expect(nextGroup(doses)).toEqual({ slotAt: at('2026-12-05T08:00+08:00'), doses: [doses[1]] })

    const twoDue = [...doses, doseAt(amlodipine, '2026-12-05T07:30+08:00', 'due')]
    expect(nextGroup(twoDue)).toEqual({ slotAt: at('2026-12-05T07:30+08:00'), doses: [twoDue[2]] })
  })

  it('leaves missed and logged doses at that minute out of the group', () => {
    // At 10:15: Amlodipine was snoozed to 09:30 and is still due, Losartan was not and is missed, Metformin is taken.
    const doses = [
      doseAt(amlodipine, '2026-12-05T08:00+08:00', 'due'),
      doseAt(losartan, '2026-12-05T08:00+08:00', 'missed'),
      doseAt(metformin, '2026-12-05T08:00+08:00', 'taken'),
      doseAt(metformin, '2026-12-05T20:00+08:00', 'later'),
    ]
    expect(nextGroup(doses)).toEqual({ slotAt: at('2026-12-05T08:00+08:00'), doses: [doses[0]] })
  })

  it('takes the earliest later slot when nothing is due', () => {
    const doses = [
      doseAt(metformin, '2026-12-05T08:00+08:00', 'missed'),
      doseAt(metformin, '2026-12-05T20:00+08:00', 'later'),
      doseAt(amlodipine, '2026-12-05T13:00+08:00', 'later'),
    ]
    expect(nextGroup(doses)).toEqual({ slotAt: at('2026-12-05T13:00+08:00'), doses: [doses[2]] })
  })

  it('is null when no dose is due or later', () => {
    expect(nextGroup([])).toBeNull()
    const done = [
      doseAt(metformin, '2026-12-05T08:00+08:00', 'taken'),
      doseAt(amlodipine, '2026-12-05T08:00+08:00', 'skipped'),
      doseAt(losartan, '2026-12-05T08:00+08:00', 'missed'),
    ]
    expect(nextGroup(done)).toBeNull()
  })
})

describe('dayProgress', () => {
  const med = makeMed()
  const dose = (status: DoseStatus) => doseAt(med, '2026-12-05T08:00+08:00', status)

  it("counts taken doses out of all the day's doses", () => {
    expect(dayProgress([dose('taken'), dose('taken'), dose('skipped'), dose('later')])).toEqual({
      taken: 2,
      total: 4,
      allDone: false,
    })
  })

  it('is all done once every dose is taken or skipped', () => {
    expect(dayProgress([dose('taken'), dose('skipped'), dose('taken')])).toEqual({ taken: 2, total: 3, allDone: true })
    expect(dayProgress([dose('skipped')])).toEqual({ taken: 0, total: 1, allDone: true })
  })

  it('is not done while a dose is due, later or missed', () => {
    for (const status of ['due', 'later', 'missed'] as const) {
      expect(dayProgress([dose('taken'), dose(status)])).toEqual({ taken: 1, total: 2, allDone: false })
    }
  })

  it('is not done on a day without doses', () => {
    expect(dayProgress([])).toEqual({ taken: 0, total: 0, allDone: false })
  })
})

describe('missedToReview', () => {
  // Review Focus 2: the missed screen's 24-hour window covers yesterday's late dose until it is logged.
  it('shows a 23:30 dose still unlogged at 00:40 the next day', () => {
    const med = makeMed({ periods: [daily(['23:30'])] })
    const slot = at('2026-12-05T23:30+08:00')
    expect(summary(missedToReview([med], [], [], TZ, at('2026-12-06T00:40+08:00'), 0))).toEqual([
      { med: 'Metformin', slotAt: slot, status: 'missed' },
    ])
    expect(missedToReview([med], [], [], TZ, at('2026-12-06T00:20+08:00'), 0)).toEqual([])

    const log = makeLog({ medId: med.id, slotAt: slot, at: at('2026-12-06T00:10+08:00') })
    expect(missedToReview([med], [log], [], TZ, at('2026-12-06T00:40+08:00'), 0)).toEqual([])
  })

  describe('at 10:30, with doses daily at 08:00, 09:30, 10:30 and 11:00', () => {
    const med = makeMed({ periods: [daily(['08:00', '09:30', '10:30', '11:00'])] })
    const now = at('2026-12-06T10:30+08:00')

    it('keeps the misses of the last 24 hours, oldest first', () => {
      // Yesterday's 08:00 and 09:30 (25 h ago) are too old; today's 09:30 is exactly 60 min ago, so still due.
      expect(summary(missedToReview([med], [], [], TZ, now, 0))).toEqual([
        { med: 'Metformin', slotAt: at('2026-12-05T10:30+08:00'), status: 'missed' },
        { med: 'Metformin', slotAt: at('2026-12-05T11:00+08:00'), status: 'missed' },
        { med: 'Metformin', slotAt: at('2026-12-06T08:00+08:00'), status: 'missed' },
      ])
    })

    it('leaves out the misses at or before reviewedUntil', () => {
      expect(summary(missedToReview([med], [], [], TZ, now, at('2026-12-05T11:00+08:00')))).toEqual([
        { med: 'Metformin', slotAt: at('2026-12-06T08:00+08:00'), status: 'missed' },
      ])
    })
  })

  it('orders misses at the same time by med name', () => {
    const zinc = makeMed({ name: 'Zinc', periods: [daily(['22:00'])] })
    const aspirin = makeMed({ name: 'Aspirin', periods: [daily(['22:00'])] })
    const metformin = makeMed({ name: 'Metformin', periods: [daily(['07:00'])] })
    expect(summary(missedToReview([metformin, zinc, aspirin], [], [], TZ, at('2026-12-06T09:00+08:00'), 0))).toEqual([
      { med: 'Aspirin', slotAt: at('2026-12-05T22:00+08:00'), status: 'missed' },
      { med: 'Zinc', slotAt: at('2026-12-05T22:00+08:00'), status: 'missed' },
      { med: 'Metformin', slotAt: at('2026-12-06T07:00+08:00'), status: 'missed' },
    ])
  })

  // Review Focus 1
  it('leaves out a snoozed dose until 60 minutes after its snooze time', () => {
    const med = makeMed()
    const slot = at('2026-12-05T08:00+08:00')
    const snooze = makeSnooze({ medId: med.id, slotAt: slot, fireAt: at('2026-12-05T09:30+08:00') })
    expect(missedToReview([med], [], [snooze], TZ, at('2026-12-05T10:00+08:00'), 0)).toEqual([])
    expect(missedToReview([med], [], [snooze], TZ, at('2026-12-05T10:30+08:00'), 0)).toEqual([])
    expect(summary(missedToReview([med], [], [snooze], TZ, at('2026-12-05T10:31+08:00'), 0))).toEqual([
      { med: 'Metformin', slotAt: slot, status: 'missed' },
    ])
  })

  it('never shows a taken or skipped dose', () => {
    const slot = at('2026-12-05T08:00+08:00')
    const taken = makeMed({ name: 'Taken' })
    const skipped = makeMed({ name: 'Skipped' })
    const logs = [
      makeLog({ medId: taken.id, slotAt: slot, action: 'taken', at: at('2026-12-05T11:00+08:00') }),
      makeLog({ medId: skipped.id, slotAt: slot, action: 'skipped', at: at('2026-12-05T11:00+08:00') }),
    ]
    expect(missedToReview([taken, skipped], logs, [], TZ, at('2026-12-05T12:00+08:00'), 0)).toEqual([])
  })

  it('looks back over every date of the last 24 hours, even across a short daylight saving day', () => {
    // New York loses an hour on 14 March 2027, so at 00:30 on the 15th, 24 hours ago is 23:30 on the 13th.
    // 23:45 on the 13th is 23 h 45 min ago; 23:45 on the 14th is 45 min ago, so still due.
    const med = makeMed({ periods: [daily(['23:45'], { startDate: '2027-03-01' })] })
    expect(summary(missedToReview([med], [], [], 'America/New_York', at('2027-03-15T00:30-04:00'), 0))).toEqual([
      { med: 'Metformin', slotAt: at('2027-03-13T23:45-05:00'), status: 'missed' },
    ])
  })
})

describe('lastDayOfCourse', () => {
  it("is true on the current period's end date only", () => {
    const med = makeMed({ periods: [daily(['08:00'], { endDate: '2026-12-07' })] })
    expect(lastDayOfCourse(med, '2026-12-07')).toBe(true)
    expect(lastDayOfCourse(med, '2026-12-06')).toBe(false)
    expect(lastDayOfCourse(med, '2026-12-08')).toBe(false)
  })

  it('is false for a med without an end date', () => {
    expect(lastDayOfCourse(makeMed(), '2026-12-07')).toBe(false)
  })

  it('reads the current period, not an earlier one', () => {
    const edit = at('2026-12-05T10:00+08:00')
    const extended = makeMed({
      periods: [
        daily(['08:00'], { endDate: '2026-12-07', to: edit }),
        daily(['08:00'], { endDate: '2026-12-10', from: edit }),
      ],
    })
    expect(lastDayOfCourse(extended, '2026-12-07')).toBe(false)
    expect(lastDayOfCourse(extended, '2026-12-10')).toBe(true)
  })
})

// R62: the med form (D2) asks this whether a save changed the schedule itself (R56, R58).
describe('sameSchedule', () => {
  it.each<{ pair: string; a: Schedule; b: Schedule; same: boolean }>([
    {
      pair: 'daily times in another order',
      a: { kind: 'daily', times: ['08:00', '20:00'] },
      b: { kind: 'daily', times: ['20:00', '08:00'] },
      same: true,
    },
    {
      pair: 'daily times with a repeat',
      a: { kind: 'daily', times: ['08:00', '20:00'] },
      b: { kind: 'daily', times: ['08:00', '20:00', '20:00'] },
      same: true,
    },
    {
      pair: 'weekdays in another order',
      a: { kind: 'weekdays', days: [1, 3, 5], times: ['08:00'] },
      b: { kind: 'weekdays', days: [5, 1, 3], times: ['08:00'] },
      same: true,
    },
    {
      pair: 'the same interval',
      a: { kind: 'interval', everyHours: 8, startTime: '06:00' },
      b: { kind: 'interval', everyHours: 8, startTime: '06:00' },
      same: true,
    },
    { pair: 'as needed and as needed', a: { kind: 'asNeeded' }, b: { kind: 'asNeeded' }, same: true },
    {
      pair: 'another time',
      a: { kind: 'daily', times: ['08:00'] },
      b: { kind: 'daily', times: ['09:00'] },
      same: false,
    },
    {
      pair: 'one time more',
      a: { kind: 'daily', times: ['08:00'] },
      b: { kind: 'daily', times: ['08:00', '20:00'] },
      same: false,
    },
    {
      pair: 'another day set',
      a: { kind: 'weekdays', days: [1, 3, 5], times: ['08:00'] },
      b: { kind: 'weekdays', days: [1, 3, 6], times: ['08:00'] },
      same: false,
    },
    {
      pair: 'one day more',
      a: { kind: 'weekdays', days: [1, 3, 5], times: ['08:00'] },
      b: { kind: 'weekdays', days: [1, 3, 5, 6], times: ['08:00'] },
      same: false,
    },
    {
      pair: 'other times on the same days',
      a: { kind: 'weekdays', days: [1, 3, 5], times: ['08:00'] },
      b: { kind: 'weekdays', days: [1, 3, 5], times: ['09:00'] },
      same: false,
    },
    {
      pair: 'another kind at the same times',
      a: { kind: 'daily', times: ['08:00'] },
      b: { kind: 'weekdays', days: [0, 1, 2, 3, 4, 5, 6], times: ['08:00'] },
      same: false,
    },
    {
      pair: 'a daily schedule and as needed',
      a: { kind: 'daily', times: ['08:00'] },
      b: { kind: 'asNeeded' },
      same: false,
    },
    {
      pair: 'an interval and the daily times it gives',
      a: { kind: 'interval', everyHours: 12, startTime: '08:00' },
      b: { kind: 'daily', times: ['08:00', '20:00'] },
      same: false,
    },
    {
      pair: 'an interval with other hours',
      a: { kind: 'interval', everyHours: 12, startTime: '08:00' },
      b: { kind: 'interval', everyHours: 6, startTime: '08:00' },
      same: false,
    },
    {
      pair: 'an interval with another start',
      a: { kind: 'interval', everyHours: 12, startTime: '08:00' },
      b: { kind: 'interval', everyHours: 12, startTime: '09:00' },
      same: false,
    },
  ])('$pair: $same, either way round', ({ a, b, same }) => {
    expect(sameSchedule(a, b)).toBe(same)
    expect(sameSchedule(b, a)).toBe(same)
  })
})

// R62: History (F2) classifies logs with this, so each log shows there once, as a dose or as an as-needed log.
describe('isAsNeededLog', () => {
  // Daily at 08:00 and 20:00 until noon, as needed from then on.
  const change = at('2026-12-05T12:00+08:00')
  const med = makeMed({ periods: [daily(['08:00', '20:00'], { to: change }), asNeeded({ from: change })] })
  const log = (slotAt: number, loggedAt = slotAt) => makeLog({ medId: med.id, slotAt, at: loggedAt })

  it('is true for a log written at its slot under an as-needed period, as logAsNeeded writes it', () => {
    expect(isAsNeededLog(med, log(at('2026-12-05T15:00+08:00')))).toBe(true)
    expect(isAsNeededLog(med, log(change))).toBe(true) // from the instant the period starts
  })

  it('is false for a log written before or after its slot under an as-needed period', () => {
    const slot = at('2026-12-05T20:00+08:00')
    expect(isAsNeededLog(med, log(slot, at('2026-12-05T10:00+08:00')))).toBe(false)
    expect(isAsNeededLog(med, log(slot, at('2026-12-05T20:10+08:00')))).toBe(false)
  })

  it('is false for a log written at its slot under a daily period', () => {
    expect(isAsNeededLog(med, log(at('2026-12-05T08:00+08:00')))).toBe(false)
  })

  it('is false for a log no period covers', () => {
    // As needed until it was finished at noon: no period covers 15:00.
    const finished = makeMed({ status: 'finished', periods: [asNeeded({ to: change })] })
    const slot = at('2026-12-05T15:00+08:00')
    expect(isAsNeededLog(finished, makeLog({ medId: finished.id, slotAt: slot, at: slot }))).toBe(false)
  })
})
