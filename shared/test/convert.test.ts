import { describe, expect, it } from 'vitest'
import { rulesFor, scheduleToRule } from '../src/convert'
import * as shared from '../src/index'
import type { MedSchedule, Schedule } from '../src/meds'
import { LIMITS } from '../src/rules'
import type { LocalDate, LocalTime, TimeRule } from '../src/rules'
import { slotsOnDate } from '../src/slots'
import { addDays } from '../src/time'
import { validateRules } from '../src/validate'

const START = '2026-12-01'

// Schedule builders. `d` is the brief's helper: a daily schedule from START. `extra` sets or replaces dates.
const d = (times: string[], extra: Partial<MedSchedule> = {}): MedSchedule => ({
  schedule: { kind: 'daily', times },
  startDate: START,
  ...extra,
})
const weekly = (days: number[], times: string[], extra: Partial<MedSchedule> = {}): MedSchedule => ({
  schedule: { kind: 'weekdays', days, times },
  startDate: START,
  ...extra,
})
const every = (everyHours: number, startTime: string, extra: Partial<MedSchedule> = {}): MedSchedule => ({
  schedule: { kind: 'interval', everyHours, startTime },
  startDate: START,
  ...extra,
})
const asNeeded: MedSchedule = { schedule: { kind: 'asNeeded' }, startDate: START }

/** "HH:MM" for a minute of the day (0 to 1439). */
function hhmm(minute: number): LocalTime {
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
}

/** The weekdays (0 = Sunday) whose bit is set in `mask`: masks 1 to 127 give every non-empty set of days. */
function daysOfMask(mask: number): number[] {
  return [0, 1, 2, 3, 4, 5, 6].filter((day) => (mask >> day) & 1)
}

/** `scheduleToRule` for a schedule that has a rule. */
function ruleOf(schedule: MedSchedule): TimeRule {
  const rule = scheduleToRule(schedule)
  if (rule === null) throw new Error('expected a rule')
  return rule
}

/** The arrays inside `rule`. */
function arraysOf(rule: TimeRule): unknown[][] {
  switch (rule.kind) {
    case 'daily':
      return [rule.times]
    case 'weekdays':
      return [rule.days, rule.times]
    case 'interval':
      return []
  }
}

/** The times of every rule that has times, in rule order. */
function timesOf(rules: TimeRule[]): LocalTime[] {
  return rules.flatMap((rule) => (rule.kind === 'interval' ? [] : rule.times))
}

function deepFreeze(value: object): void {
  for (const child of Object.values(value)) {
    if (typeof child === 'object' && child !== null) deepFreeze(child)
  }
  Object.freeze(value)
}

/** `rulesFor`, after checking that the server would take what it returns exactly as it is. */
function acceptedRules(schedules: MedSchedule[]): TimeRule[] {
  const rules = rulesFor(schedules)
  expect(rules.length).toBeLessThanOrEqual(LIMITS.maxRules)
  expect(validateRules(rules)).toStrictEqual({ ok: true, rules })
  return rules
}

/** Days to compare what rules fire: before, during and after every course in these tests. */
const DATES: LocalDate[] = Array.from({ length: 100 }, (_, i) => addDays('2026-11-28', i))

/** The rules each schedule stands for on its own. */
function ownRules(schedules: MedSchedule[]): TimeRule[] {
  return schedules.map(scheduleToRule).filter((rule): rule is TimeRule => rule !== null)
}

/** The times at which `rules` fire on `date`, sorted and without repeats. */
function pings(rules: TimeRule[], date: LocalDate): LocalTime[] {
  return [...new Set(rules.flatMap((rule) => slotsOnDate(rule, date)))].sort()
}

/** Merging added no ping and took none away: `rules` fire exactly as the schedules do on their own. */
function expectSamePings(rules: TimeRule[], schedules: MedSchedule[], dates = DATES): void {
  const own = ownRules(schedules)
  for (const date of dates) expect(pings(rules, date), date).toEqual(pings(own, date))
}

/** Widening may add pings, but an extra ping is better than none: `rules` fire whenever the schedules do. */
function expectNoLostPings(rules: TimeRule[], schedules: MedSchedule[], dates = DATES): void {
  const own = ownRules(schedules)
  for (const date of dates) {
    const fired = new Set(pings(rules, date))
    expect(
      pings(own, date).filter((time) => !fired.has(time)),
      date,
    ).toEqual([])
  }
}

describe('scheduleToRule', () => {
  it('daily, weekdays and interval map one to one; asNeeded is null', () => {
    expect(scheduleToRule(d(['08:00']))).toStrictEqual({ kind: 'daily', times: ['08:00'], startDate: START })
    expect(scheduleToRule(weekly([1, 3, 5], ['09:00', '21:00']))).toStrictEqual({
      kind: 'weekdays',
      days: [1, 3, 5],
      times: ['09:00', '21:00'],
      startDate: START,
    })
    expect(scheduleToRule(every(8, '06:00'))).toStrictEqual({
      kind: 'interval',
      everyHours: 8,
      startTime: '06:00',
      startDate: START,
    })
    expect(scheduleToRule({ schedule: { kind: 'asNeeded' }, startDate: START })).toBeNull()
  })

  it('carries endDate over, and leaves the key out when there is no end', () => {
    const endDate = '2026-12-07'
    expect(scheduleToRule(d(['08:00'], { endDate }))).toStrictEqual({
      kind: 'daily',
      times: ['08:00'],
      startDate: START,
      endDate,
    })
    expect(scheduleToRule(weekly([1], ['09:00'], { endDate }))).toStrictEqual({
      kind: 'weekdays',
      days: [1],
      times: ['09:00'],
      startDate: START,
      endDate,
    })
    expect(scheduleToRule(every(12, '07:30', { endDate }))).toStrictEqual({
      kind: 'interval',
      everyHours: 12,
      startTime: '07:30',
      startDate: START,
      endDate,
    })
    for (const schedule of [d(['08:00']), weekly([1], ['09:00']), every(12, '07:30')]) {
      expect(Object.keys(scheduleToRule({ ...schedule, endDate: undefined })!)).not.toContain('endDate')
    }
    expect(scheduleToRule({ ...asNeeded, endDate })).toBeNull()
  })

  it('copies the arrays: the rule shares none with the schedule', () => {
    const schedules = [d(['08:00']), weekly([1, 3], ['09:00'])]
    for (const schedule of schedules) deepFreeze(schedule)
    for (const schedule of schedules) {
      for (const array of arraysOf(ruleOf(schedule))) expect(Object.isFrozen(array)).toBe(false)
    }
  })

  it('leaves out fields a rule does not have, such as the from and to of a schedule period', () => {
    const period = { ...d(['08:00']), from: 0, to: 1_000 }
    const rule = ruleOf(period)
    expect(rule).toStrictEqual({ kind: 'daily', times: ['08:00'], startDate: START })
    expect(validateRules([rule]).ok).toBe(true)
  })
})

describe('rulesFor: stage 1, the exact merge', () => {
  it('merges daily rules with the same dates into one with sorted unique times', () => {
    expect(acceptedRules([d(['21:00', '08:00']), d(['08:00'])])).toEqual([
      { kind: 'daily', times: ['08:00', '21:00'], startDate: START },
    ])
  })

  it('keeps rules with different end dates apart', () => {
    const rules = acceptedRules([d(['08:00']), d(['08:00'], { endDate: '2026-12-07' })])
    expect(rules).toHaveLength(2)
    // the one with an end first, the open-ended one last
    expect(rules).toEqual([
      { kind: 'daily', times: ['08:00'], startDate: START, endDate: '2026-12-07' },
      { kind: 'daily', times: ['08:00'], startDate: START },
    ])
  })

  it('keeps rules with different start dates apart', () => {
    expect(acceptedRules([d(['08:00'], { startDate: '2026-12-05' }), d(['08:00'])])).toEqual([
      { kind: 'daily', times: ['08:00'], startDate: START },
      { kind: 'daily', times: ['08:00'], startDate: '2026-12-05' },
    ])
  })

  it('merges weekday rules with the same days, in any order and with repeats', () => {
    expect(
      acceptedRules([weekly([5, 1, 3], ['09:00']), weekly([1, 3, 5, 5], ['21:00', '09:00']), weekly([3, 1, 5], ['09:00'])]),
    ).toEqual([{ kind: 'weekdays', days: [1, 3, 5], times: ['09:00', '21:00'], startDate: START }])
  })

  it('keeps weekday rules with different days apart', () => {
    expect(acceptedRules([weekly([1, 3, 5], ['09:00']), weekly([1, 3], ['09:00'])])).toEqual([
      { kind: 'weekdays', days: [1, 3], times: ['09:00'], startDate: START },
      { kind: 'weekdays', days: [1, 3, 5], times: ['09:00'], startDate: START },
    ])
  })

  it('collapses identical interval rules and keeps different ones apart', () => {
    expect(acceptedRules([every(8, '06:00'), every(8, '06:00')])).toEqual([
      { kind: 'interval', everyHours: 8, startTime: '06:00', startDate: START },
    ])
    expect(
      acceptedRules([
        every(8, '06:00'),
        every(6, '06:00'),
        every(8, '07:00'),
        every(8, '06:00', { startDate: '2026-12-05' }),
        every(8, '06:00', { endDate: '2026-12-31' }),
      ]),
    ).toHaveLength(5)
  })

  it('never merges across kinds, and as-needed meds add nothing', () => {
    expect(acceptedRules([every(8, '06:00'), asNeeded, weekly([1], ['08:00']), d(['08:00'])])).toEqual([
      { kind: 'daily', times: ['08:00'], startDate: START },
      { kind: 'weekdays', days: [1], times: ['08:00'], startDate: START },
      { kind: 'interval', everyHours: 8, startTime: '06:00', startDate: START },
    ])
    expect(acceptedRules([asNeeded])).toEqual([])
    expect(acceptedRules([])).toEqual([])
  })

  it('collapses repeated times and days, even past the limits', () => {
    expect(acceptedRules([d(Array.from({ length: 30 }, () => '08:00'))])).toEqual([
      { kind: 'daily', times: ['08:00'], startDate: START },
    ])
    expect(acceptedRules([weekly([1, 1, 1, 1, 1, 1, 1, 1, 1], ['09:00'])])).toEqual([
      { kind: 'weekdays', days: [1], times: ['09:00'], startDate: START },
    ])
  })

  it('merges 200 identical meds into one rule', () => {
    expect(acceptedRules(Array.from({ length: 200 }, () => d(['08:00'])))).toEqual([
      { kind: 'daily', times: ['08:00'], startDate: START },
    ])
  })

  it('fires exactly as the schedules do on their own', () => {
    const schedules = [
      d(['21:00', '08:00']),
      d(['08:00'], { endDate: '2026-12-07' }),
      weekly([1, 3, 5], ['09:00'], { startDate: '2026-12-03' }),
      weekly([5, 3, 1], ['21:00'], { startDate: '2026-12-03' }),
      every(8, '06:00', { endDate: '2026-12-20' }),
      every(8, '06:00', { endDate: '2026-12-20' }),
    ]
    expectSamePings(acceptedRules(schedules), schedules)
  })
})

describe('rulesFor: schedules that cannot make a rule', () => {
  const unusable: [string, MedSchedule][] = [
    ['no times', d([])],
    ['a time without its zero', d(['8:00'])],
    ['hour 25', d(['25:00'])],
    ['a bad start date', d(['08:00'], { startDate: '2026-02-30' })],
    ['an end before the start', d(['08:00'], { endDate: '2026-11-30' })],
    ['weekdays with no days', weekly([], ['08:00'])],
    ['weekday 7', weekly([7], ['08:00'])],
    ['weekdays with no times', weekly([1], [])],
    ['every 0 hours', every(0, '06:00')],
    ['every 25 hours', every(25, '06:00')],
    ['every 2.5 hours', every(2.5, '06:00')],
    ['an interval with a bad start time', every(8, '6:00')],
  ]

  it.each(unusable)('%s contributes nothing, and does not spoil the others', (_label, schedule) => {
    expect(acceptedRules([schedule])).toEqual([])
    expect(acceptedRules([d(['07:00']), schedule, weekly([2], ['10:00'])])).toEqual([
      { kind: 'daily', times: ['07:00'], startDate: START },
      { kind: 'weekdays', days: [2], times: ['10:00'], startDate: START },
    ])
  })

  it('does not let one bad time hide among many good ones', () => {
    const times = [...Array.from({ length: 30 }, (_, i) => hhmm(i * 30)), '24:00']
    expect(acceptedRules([d(times)])).toEqual([])
  })

  it('a med with no times does not stretch the dates of the rules it would merge with', () => {
    // stage 2 would make the merged rule open-ended
    const courses = Array.from({ length: 60 }, (_, i) => d([hhmm((i % 24) * 60)], { endDate: addDays('2026-12-10', i) }))
    expect(acceptedRules([...courses, d([])])).toEqual(acceptedRules(courses))
    // stage 3 would start the merged rule earlier
    const starts = Array.from({ length: 60 }, (_, i) => d([hhmm(i * 20)], { startDate: addDays(START, i) }))
    expect(acceptedRules([...starts, d([], { startDate: '2026-11-01' })])).toEqual(acceptedRules(starts))
  })
})

describe('rulesFor: output', () => {
  const scrambled = [
    d(['08:00'], { startDate: '2026-12-05' }),
    every(8, '06:00'),
    weekly([2], ['09:00']),
    d(['09:00']),
    every(6, '05:00'),
    d(['08:00'], { endDate: '2026-12-31' }),
    weekly([1, 3], ['09:00']),
    every(8, '05:00'),
  ]

  it('is ordered by start date, then kind, then end date (open-ended last), days and interval', () => {
    expect(acceptedRules(scrambled)).toEqual([
      { kind: 'daily', times: ['08:00'], startDate: START, endDate: '2026-12-31' },
      { kind: 'daily', times: ['09:00'], startDate: START },
      { kind: 'weekdays', days: [1, 3], times: ['09:00'], startDate: START },
      { kind: 'weekdays', days: [2], times: ['09:00'], startDate: START },
      { kind: 'interval', everyHours: 6, startTime: '05:00', startDate: START },
      { kind: 'interval', everyHours: 8, startTime: '05:00', startDate: START },
      { kind: 'interval', everyHours: 8, startTime: '06:00', startDate: START },
      { kind: 'daily', times: ['08:00'], startDate: '2026-12-05' },
    ])
  })

  it('does not depend on the order of the schedules', () => {
    const expected = acceptedRules(scrambled)
    expect(acceptedRules(scrambled.slice().reverse())).toStrictEqual(expected)
    expect(acceptedRules([...scrambled.slice(3), ...scrambled.slice(0, 3)])).toStrictEqual(expected)
  })

  it('does not change the schedules it is given, and shares none of their arrays', () => {
    const schedules = [d(['21:00', '08:00']), weekly([3, 1], ['09:00', '08:00'], { endDate: '2026-12-07' }), every(8, '06:00')]
    deepFreeze(schedules) // sorting or editing an input array in place would throw
    const rules = acceptedRules(schedules)
    for (const rule of rules) {
      for (const array of arraysOf(rule)) expect(Object.isFrozen(array)).toBe(false)
    }
  })

  it('accepts schedule periods as they are stored, with their from and to', () => {
    const periods = [
      { ...d(['08:00']), from: 0 },
      { ...d(['20:00']), from: 5, to: 9 },
    ]
    expect(acceptedRules(periods)).toEqual([{ kind: 'daily', times: ['08:00', '20:00'], startDate: START }])
  })
})

describe('rulesFor: cutting rules to 24 times', () => {
  it('a merged daily rule with more than 24 times is split, never rejected', () => {
    const all = Array.from({ length: 30 }, (_, i) => d([`${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`]))
    expect(validateRules(rulesFor(all)).ok).toBe(true)

    const times = Array.from({ length: 30 }, (_, i) => hhmm(i * 30))
    expect(acceptedRules(all)).toEqual([
      { kind: 'daily', times: times.slice(0, 24), startDate: START },
      { kind: 'daily', times: times.slice(24), startDate: START },
    ])
  })

  it('splits at exactly 24: 24 times stay in one rule, 25 make two', () => {
    const minutes = (count: number) => Array.from({ length: count }, (_, i) => d([hhmm(i * 10)]))
    expect(acceptedRules(minutes(24))).toHaveLength(1)
    expect(acceptedRules(minutes(25)).map((rule) => timesOf([rule]).length)).toEqual([24, 1])
  })

  it('splits a weekday rule into rules that keep its days, each with its own array', () => {
    const rules = acceptedRules(Array.from({ length: 30 }, (_, i) => weekly([4, 2], [hhmm(i * 30)], { endDate: '2026-12-31' })))
    expect(rules).toHaveLength(2)
    for (const rule of rules) {
      expect(rule).toMatchObject({ kind: 'weekdays', days: [2, 4], startDate: START, endDate: '2026-12-31' })
    }
    const [first, second] = rules.map((rule) => (rule.kind === 'weekdays' ? rule.days : []))
    expect(first).not.toBe(second)
  })

  it('a single med with a time at every minute is cut to its earliest 50 rules, not dropped', () => {
    const rules = acceptedRules([d(Array.from({ length: 1440 }, (_, minute) => hhmm(minute)))])
    expect(rules).toHaveLength(LIMITS.maxRules)
    expect(timesOf(rules)).toEqual(Array.from({ length: 1200 }, (_, minute) => hhmm(minute)))
  })
})

describe('rulesFor: widening past 50 rules', () => {
  it('keeps 50 rules as they are, and widens as soon as there are 51', () => {
    const courses = (count: number) =>
      Array.from({ length: count }, (_, i) => d(['08:00'], { endDate: addDays('2026-12-10', i) }))

    const fifty = courses(LIMITS.maxRules)
    const kept = acceptedRules(fifty)
    expect(kept.map((rule) => rule.endDate)).toEqual(fifty.map((course) => course.endDate))
    expectSamePings(kept, fifty)

    // one course more and the server would reject the list: the end dates merge, to the latest
    const fiftyOne = courses(LIMITS.maxRules + 1)
    const widened = acceptedRules(fiftyOne)
    expect(widened).toEqual([
      { kind: 'daily', times: ['08:00'], startDate: START, endDate: addDays('2026-12-10', LIMITS.maxRules) },
    ])
    expectNoLostPings(widened, fiftyOne)
  })

  it('counts the rules after they are cut to 24 times: 50 groups that make 51 rules still widen', () => {
    // 49 one-time courses that end on different days, and a course with 30 times that ends last
    const oneTime = Array.from({ length: 49 }, (_, i) => hhmm(i * 15)) // 00:00 to 12:00
    const thirty = Array.from({ length: 30 }, (_, i) => hhmm(13 * 60 + i * 10)) // 13:00 to 17:50
    const lastEnd = addDays('2026-12-10', 49)
    const courses = oneTime.map((time, i) => d([time], { endDate: addDays('2026-12-10', i) }))
    const schedules = [...courses, d(thirty, { endDate: lastEnd })]

    // Without the first course: 49 groups and exactly 50 rules (the 30 times are two). Nothing to widen.
    const fifty = acceptedRules(schedules.slice(1))
    expect(fifty.map((rule) => rule.endDate)).toEqual([
      ...courses.slice(1).map((course) => course.endDate),
      lastEnd,
      lastEnd,
    ])
    expectSamePings(fifty, schedules.slice(1))

    // With it: 50 groups, but 51 rules, which the server would reject. They widen into one group.
    const times = [...oneTime, ...thirty]
    const widened = acceptedRules(schedules)
    expect(widened).toEqual([
      { kind: 'daily', times: times.slice(0, 24), startDate: START, endDate: lastEnd },
      { kind: 'daily', times: times.slice(24, 48), startDate: START, endDate: lastEnd },
      { kind: 'daily', times: times.slice(48, 72), startDate: START, endDate: lastEnd },
      { kind: 'daily', times: times.slice(72), startDate: START, endDate: lastEnd },
    ])
    expectNoLostPings(widened, schedules)
  })

  describe('stage 2: ignore the end date', () => {
    it('60 meds with distinct courses still produce rules that validateRules accepts', () => {
      const many = Array.from({ length: 60 }, (_, i) => d([`${String(i % 24).padStart(2, '0')}:00`], { endDate: addDays('2026-12-10', i) }))
      expect(validateRules(rulesFor(many)).ok).toBe(true)
    })

    it('merges rules that differ only in end date into one that runs to the latest end', () => {
      const many = Array.from({ length: 60 }, (_, i) => d([hhmm((i % 24) * 60)], { endDate: addDays('2026-12-10', i) }))
      const rules = acceptedRules(many)
      expect(rules).toEqual([
        {
          kind: 'daily',
          times: Array.from({ length: 24 }, (_, hour) => hhmm(hour * 60)),
          startDate: START,
          endDate: '2027-02-07',
        },
      ])
      expectNoLostPings(rules, many)
    })

    it('does not give the merged rule an end when any of them has none', () => {
      const many = [
        ...Array.from({ length: 59 }, (_, i) => d(['08:00'], { endDate: addDays('2026-12-10', i) })),
        d(['20:00']),
      ]
      expect(acceptedRules(many)).toEqual([{ kind: 'daily', times: ['08:00', '20:00'], startDate: START }])
    })

    it('merges only rules whose start date, days and interval match', () => {
      const schedules = [
        ...Array.from({ length: 30 }, (_, i) => d(['08:00'], { endDate: addDays('2026-12-05', i) })),
        ...Array.from({ length: 30 }, (_, i) => d(['20:00'], { startDate: '2026-12-03', endDate: addDays('2026-12-05', i) })),
        weekly([1, 3], ['09:00'], { endDate: '2026-12-10' }),
        weekly([1, 3], ['09:00'], { endDate: '2026-12-20' }),
        weekly([2], ['09:00'], { endDate: '2026-12-10' }),
        every(8, '06:00', { endDate: '2026-12-10' }),
        every(8, '06:00', { endDate: '2026-12-20' }),
        every(6, '06:00', { endDate: '2026-12-10' }),
      ]
      const rules = acceptedRules(schedules)
      expect(rules).toEqual([
        { kind: 'daily', times: ['08:00'], startDate: START, endDate: '2027-01-03' },
        // the end date orders rules before their days do
        { kind: 'weekdays', days: [2], times: ['09:00'], startDate: START, endDate: '2026-12-10' },
        { kind: 'weekdays', days: [1, 3], times: ['09:00'], startDate: START, endDate: '2026-12-20' },
        { kind: 'interval', everyHours: 6, startTime: '06:00', startDate: START, endDate: '2026-12-10' },
        { kind: 'interval', everyHours: 8, startTime: '06:00', startDate: START, endDate: '2026-12-20' },
        { kind: 'daily', times: ['20:00'], startDate: '2026-12-03', endDate: '2027-01-03' },
      ])
      expectNoLostPings(rules, schedules)
    })
  })

  describe('stage 3: also ignore the start date', () => {
    it('60 meds with 60 distinct start dates still validate, in at most 50 rules', () => {
      const many = Array.from({ length: 60 }, (_, i) =>
        d([hhmm(i * 20)], { startDate: addDays('2026-12-01', i), endDate: addDays('2026-12-15', i) }),
      )
      const rules = acceptedRules(many)
      const times = Array.from({ length: 60 }, (_, i) => hhmm(i * 20))
      // from the earliest start to the latest end, cut to 24 times a rule
      expect(rules).toEqual([
        { kind: 'daily', times: times.slice(0, 24), startDate: START, endDate: '2027-02-12' },
        { kind: 'daily', times: times.slice(24, 48), startDate: START, endDate: '2027-02-12' },
        { kind: 'daily', times: times.slice(48), startDate: START, endDate: '2027-02-12' },
      ])
      expectNoLostPings(rules, many)
    })

    it('does not give the merged rule an end when any of them has none', () => {
      const many = Array.from({ length: 60 }, (_, i) =>
        d([hhmm(i * 20)], { startDate: addDays('2026-12-01', i), ...(i === 30 ? {} : { endDate: addDays('2026-12-15', i) }) }),
      )
      const rules = acceptedRules(many)
      expect(rules).toHaveLength(3)
      for (const rule of rules) expect(rule).toMatchObject({ startDate: START })
      for (const rule of rules) expect(Object.keys(rule)).not.toContain('endDate')
      expectNoLostPings(rules, many)
    })

    it('keeps weekday sets and interval rules as they are when that is enough', () => {
      const schedules = [
        ...Array.from({ length: 60 }, (_, i) => d([hhmm(i * 15)], { startDate: addDays('2026-12-01', i) })),
        weekly([1, 3, 5], ['09:00'], { startDate: '2026-12-08' }),
        weekly([5, 3, 1], ['21:00'], { startDate: '2026-12-15' }),
        every(8, '06:00', { startDate: '2026-12-08' }),
        every(8, '06:00'),
        every(12, '07:00', { startDate: '2026-12-02' }),
      ]
      const rules = acceptedRules(schedules)
      const times = Array.from({ length: 60 }, (_, i) => hhmm(i * 15))
      expect(rules).toEqual([
        { kind: 'daily', times: times.slice(0, 24), startDate: START },
        { kind: 'daily', times: times.slice(24, 48), startDate: START },
        { kind: 'daily', times: times.slice(48), startDate: START },
        { kind: 'interval', everyHours: 8, startTime: '06:00', startDate: START },
        { kind: 'interval', everyHours: 12, startTime: '07:00', startDate: '2026-12-02' },
        { kind: 'weekdays', days: [1, 3, 5], times: ['09:00', '21:00'], startDate: '2026-12-08' },
      ])
      expectNoLostPings(rules, schedules)
    })
  })

  describe('stage 4: everything becomes daily', () => {
    it('60 interval rules that cannot merge become daily rules that fire at the same times', () => {
      const many = Array.from({ length: 60 }, (_, i) => every(8, hhmm(i)))
      const rules = acceptedRules(many)
      expect(rules.every((rule) => rule.kind === 'daily')).toBe(true)
      expect(rules.map((rule) => timesOf([rule]).length)).toEqual([24, 24, 24, 24, 24, 24, 24, 12]) // 60 start times x 3 slots
      expect(rules.every((rule) => rule.startDate === START && !('endDate' in rule))).toBe(true)
      expectSamePings(rules, many) // interval slots restart every day, so a daily rule is the same thing
    })

    it('keeps intervals as intervals when the earlier stages are enough', () => {
      const many = [...Array.from({ length: 60 }, (_, i) => d([hhmm(i * 15)], { startDate: addDays(START, i) })), every(8, '06:00')]
      expect(acceptedRules(many).map((rule) => rule.kind)).toEqual(['daily', 'daily', 'daily', 'interval'])
    })

    it('60 weekday sets become daily rules, which also fire on the days they skipped', () => {
      const many = Array.from({ length: 60 }, (_, i) => weekly(daysOfMask(i + 1), [hhmm(i * 20)]))
      const rules = acceptedRules(many)
      expect(rules.map((rule) => rule.kind)).toEqual(['daily', 'daily', 'daily'])
      expectNoLostPings(rules, many)
      // the first med is for Sundays only, at 00:00. Now it also fires on Monday 2026-12-07.
      expect(pings(ownRules(many), '2026-12-07')).not.toContain('00:00')
      expect(pings(rules, '2026-12-07')).toContain('00:00')
    })

    const mixed = [
      ...Array.from({ length: 20 }, (_, i) =>
        every(8, hhmm(i), { startDate: addDays(START, i % 3), endDate: addDays('2026-12-20', i % 5) }),
      ),
      ...Array.from({ length: 40 }, (_, i) =>
        weekly(daysOfMask(i + 1), [hhmm(600 + i)], { startDate: addDays('2026-12-04', i % 4), endDate: '2026-12-25' }),
      ),
    ]

    it('merges mixed kinds into daily rules from the earliest start to the latest end', () => {
      const rules = acceptedRules(mixed)
      expect(rules).toHaveLength(5) // 60 interval times and 40 weekday times: 100 in rules of 24
      for (const rule of rules) expect(rule).toMatchObject({ kind: 'daily', startDate: START, endDate: '2026-12-25' })
      expectNoLostPings(rules, mixed)
    })

    it('does not give the merged rules an end when any med has none', () => {
      const withOpenEnd = [...mixed, d(['23:59'], { startDate: '2026-11-30' })]
      const rules = acceptedRules(withOpenEnd)
      expect(rules).toHaveLength(5) // 101 times
      for (const rule of rules) expect(rule).toMatchObject({ kind: 'daily', startDate: '2026-11-30' })
      for (const rule of rules) expect(Object.keys(rule)).not.toContain('endDate')
      expectNoLostPings(rules, withOpenEnd)
    })
  })

  describe('stage 5: more than 1,200 distinct times', () => {
    it.each([
      [1200, 1200],
      [1201, 1200],
      [1300, 1200],
      [1440, 1200],
    ])('%i distinct times keep the earliest %i, in 50 rules', (count, kept) => {
      const many = Array.from({ length: count }, (_, minute) => d([hhmm(minute)]))
      const rules = acceptedRules(many)
      expect(rules).toHaveLength(LIMITS.maxRules)
      expect(timesOf(rules)).toEqual(Array.from({ length: kept }, (_, minute) => hhmm(minute)))
    })
  })
})

describe('rulesFor: random schedules', () => {
  /** A small seeded generator (mulberry32), so a failing seed can be replayed. */
  function seeded(seed: number): () => number {
    let state = seed
    return () => {
      state = (state + 0x6d2b79f5) | 0
      let t = Math.imul(state ^ (state >>> 15), state | 1)
      t = (t + Math.imul(t ^ (t >>> 7), t | 61)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }

  /** Starts within 10 days of START, and ends within 20 days of its start or never. */
  function randomDates(next: () => number): { startDate: LocalDate; endDate?: LocalDate } {
    const startDate = addDays(START, Math.floor(next() * 10))
    return next() < 0.5 ? { startDate } : { startDate, endDate: addDays(startDate, Math.floor(next() * 20)) }
  }

  /** A valid schedule of any kind, with times on the quarter hour. */
  function randomSchedule(next: () => number): MedSchedule {
    const below = (n: number) => Math.floor(next() * n)
    const dates = randomDates(next)
    const time = () => hhmm(below(24) * 60 + below(4) * 15)
    const kind = below(8)
    if (kind < 3) return { schedule: { kind: 'daily', times: Array.from({ length: 1 + below(4) }, time) }, ...dates }
    if (kind < 5) {
      const days = Array.from({ length: 1 + below(7) }, () => below(7))
      return { schedule: { kind: 'weekdays', days, times: Array.from({ length: 1 + below(3) }, time) }, ...dates }
    }
    if (kind < 7) return { schedule: { kind: 'interval', everyHours: 1 + below(24), startTime: time() }, ...dates }
    return { schedule: { kind: 'asNeeded' }, ...dates }
  }

  /** A schedule that cannot make a valid rule, with dates that would let it merge with others if it got in. */
  function randomInvalidSchedule(next: () => number): MedSchedule {
    const schedules: Schedule[] = [
      { kind: 'daily', times: [] },
      { kind: 'daily', times: ['08:00', '24:00'] },
      { kind: 'weekdays', days: [7], times: ['08:00'] },
      { kind: 'weekdays', days: [1], times: [] },
      { kind: 'interval', everyHours: 0, startTime: '06:00' },
      { kind: 'interval', everyHours: 8, startTime: '6:00' },
    ]
    return { schedule: schedules[Math.floor(next() * schedules.length)]!, ...randomDates(next) }
  }

  function shuffled<T>(items: T[], next: () => number): T[] {
    const copy = items.slice()
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1))
      const swap = copy[i]!
      copy[i] = copy[j]!
      copy[j] = swap
    }
    return copy
  }

  const sample = DATES.slice(0, 40)
  const seeds = Array.from({ length: 25 }, (_, i) => i + 1)

  it.each(seeds)('seed %i: up to 150 meds give rules the server accepts that never lose a ping', (seed) => {
    const next = seeded(seed)
    const schedules = Array.from({ length: 1 + Math.floor(next() * 150) }, () => randomSchedule(next))
    expectNoLostPings(acceptedRules(schedules), schedules, sample)
  })

  it.each(seeds)('seed %i: any order, and schedules that cannot make a rule, give the same rules', (seed) => {
    const next = seeded(seed)
    const schedules = Array.from({ length: 1 + Math.floor(next() * 150) }, () => randomSchedule(next))
    const invalid = Array.from({ length: 1 + Math.floor(next() * 10) }, () => randomInvalidSchedule(next))
    expect(acceptedRules(shuffled([...schedules, ...invalid], next))).toStrictEqual(acceptedRules(schedules))
  })

  it.each(seeds)('seed %i: a handful of meds fire exactly as they would on their own', (seed) => {
    const next = seeded(seed)
    const schedules = Array.from({ length: 1 + Math.floor(next() * 8) }, () => randomSchedule(next))
    expectSamePings(acceptedRules(schedules), schedules, sample)
  })
})

describe('package index', () => {
  it('exports both functions', () => {
    expect(shared.scheduleToRule).toBe(scheduleToRule)
    expect(shared.rulesFor).toBe(rulesFor)
  })
})
