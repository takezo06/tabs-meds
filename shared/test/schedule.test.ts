import { describe, expect, it } from 'vitest'
import type { LocalDate, TimeRule } from '../src/rules'
import { nextFireAfter } from '../src/schedule'
import { slotsOnDate } from '../src/slots'
import { addDays, localToUtc, zonedParts } from '../src/time'

const tz = 'Asia/Manila'
const at = (iso: string) => Date.parse(iso)
const daily = (times: string[], extra: { startDate?: string; endDate?: string } = {}): TimeRule => ({
  kind: 'daily',
  times,
  startDate: '2026-12-01',
  ...extra,
})

describe('nextFireAfter', () => {
  it('returns the next slot later today', () => {
    expect(nextFireAfter([daily(['08:00', '21:00'])], tz, at('2026-12-05T08:30:00+08:00'))).toBe(
      at('2026-12-05T21:00:00+08:00'),
    )
  })

  it('is strictly after: a slot exactly at afterMs is skipped', () => {
    expect(nextFireAfter([daily(['08:00', '21:00'])], tz, at('2026-12-05T08:00:00+08:00'))).toBe(
      at('2026-12-05T21:00:00+08:00'),
    )
    // a slot a millisecond ahead is not
    expect(nextFireAfter([daily(['08:00', '21:00'])], tz, at('2026-12-05T08:00:00+08:00') - 1)).toBe(
      at('2026-12-05T08:00:00+08:00'),
    )
    // and 30 seconds past the minute still counts as past it
    expect(nextFireAfter([daily(['08:00', '21:00'])], tz, at('2026-12-05T08:00:30+08:00'))).toBe(
      at('2026-12-05T21:00:00+08:00'),
    )
  })

  it('rolls over to tomorrow', () => {
    expect(nextFireAfter([daily(['08:00'])], tz, at('2026-12-05T22:00:00+08:00'))).toBe(
      at('2026-12-06T08:00:00+08:00'),
    )
  })

  it('takes the earliest across several rules', () => {
    const rules: TimeRule[] = [
      daily(['21:00']),
      { kind: 'interval', everyHours: 8, startTime: '06:00', startDate: '2026-12-01' },
    ]
    expect(nextFireAfter(rules, tz, at('2026-12-05T12:00:00+08:00'))).toBe(at('2026-12-05T14:00:00+08:00'))
  })

  it('finds a weekly slot up to 7 days ahead', () => {
    const rules: TimeRule[] = [{ kind: 'weekdays', days: [5], times: ['09:00'], startDate: '2026-12-01' }] // Fridays
    expect(nextFireAfter(rules, tz, at('2026-12-05T10:00:00+08:00'))).toBe(at('2026-12-11T09:00:00+08:00'))
    // a full week away: Friday's slot has just passed, the next one is 7 days later
    expect(nextFireAfter(rules, tz, at('2026-12-11T09:00:00+08:00'))).toBe(at('2026-12-18T09:00:00+08:00'))
  })

  it('waits for a future startDate', () => {
    expect(nextFireAfter([daily(['08:00'], { startDate: '2027-01-10' })], tz, at('2026-12-05T10:00:00+08:00'))).toBe(
      at('2027-01-10T08:00:00+08:00'),
    )
  })

  it('returns null after the course ends', () => {
    expect(nextFireAfter([daily(['08:00'], { endDate: '2026-12-05' })], tz, at('2026-12-05T09:00:00+08:00'))).toBeNull()
  })

  it('still fires on the last day of a course, before the slot', () => {
    expect(nextFireAfter([daily(['08:00'], { endDate: '2026-12-05' })], tz, at('2026-12-05T07:00:00+08:00'))).toBe(
      at('2026-12-05T08:00:00+08:00'),
    )
  })

  it('returns null for no rules', () => {
    expect(nextFireAfter([], tz, Date.now())).toBeNull()
  })

  it('returns null when every rule has ended', () => {
    const rules = [
      daily(['08:00'], { endDate: '2026-12-04' }),
      daily(['09:00'], { startDate: '2026-11-01', endDate: '2026-12-02' }),
    ]
    expect(nextFireAfter(rules, tz, at('2026-12-05T09:00:00+08:00'))).toBeNull()
  })

  it('keeps firing a later rule after an earlier one ended, even when it starts far ahead', () => {
    const rules = [
      daily(['08:00'], { startDate: '2026-12-01', endDate: '2026-12-05' }),
      daily(['09:00'], { startDate: '2027-01-04' }),
    ]
    expect(nextFireAfter(rules, 'Asia/Manila', at('2026-12-05T08:30:00+08:00'))).toBe(at('2027-01-04T09:00:00+08:00'))
  })

  it('skips ended rules and answers from the rest', () => {
    const rules = [daily(['06:00'], { endDate: '2026-12-04' }), daily(['21:00'])]
    expect(nextFireAfter(rules, tz, at('2026-12-05T05:00:00+08:00'))).toBe(at('2026-12-05T21:00:00+08:00'))
  })

  it('uses the local date, not the UTC date', () => {
    // 2026-12-05T20:00Z is already 04:00 on 2026-12-06 in Manila
    expect(nextFireAfter([daily(['08:00'])], tz, at('2026-12-05T20:00:00Z'))).toBe(at('2026-12-06T08:00:00+08:00'))
    // and 2026-12-06T03:00Z is still the evening of 2026-12-05 in Los Angeles
    expect(nextFireAfter([daily(['21:00'])], 'America/Los_Angeles', at('2026-12-06T03:00:00Z'))).toBe(
      at('2026-12-06T05:00:00Z'), // 21:00 PST on 2026-12-05
    )
  })

  it('never fires a weekly rule with no weekdays, and does not scan forever', () => {
    const rules: TimeRule[] = [{ kind: 'weekdays', days: [], times: ['09:00'], startDate: '2026-12-01' }]
    expect(nextFireAfter(rules, tz, at('2026-12-05T10:00:00+08:00'))).toBeNull()
  })

  it('does not change or retain the rules', () => {
    const rules = [daily(['21:00', '08:00', '08:00'])]
    const copy: unknown = JSON.parse(JSON.stringify(rules))
    nextFireAfter(rules, tz, at('2026-12-05T10:00:00+08:00'))
    expect(rules).toEqual(copy)
  })
})

describe('nextFireAfter across daylight saving time', () => {
  const ny = 'America/New_York'
  // the default start date is in December, after the March and November changes tested here
  const dst = (times: string[]) => daily(times, { startDate: '2026-01-01' })

  it('fires a gap time at 03:00 on the New York spring-forward day', () => {
    expect(nextFireAfter([dst(['02:30'])], ny, Date.UTC(2026, 2, 8, 5, 0))).toBe(Date.UTC(2026, 2, 8, 7, 0))
  })

  it('fires a gap time once and moves on the next minute', () => {
    const rules = [dst(['02:30', '09:00'])]
    const gap = nextFireAfter(rules, ny, Date.UTC(2026, 2, 8, 6, 59, 59, 999))
    expect(gap).toBe(Date.UTC(2026, 2, 8, 7, 0)) // 03:00 EDT
    expect(nextFireAfter(rules, ny, gap!)).toBe(Date.UTC(2026, 2, 8, 13, 0)) // 09:00 EDT
    expect(nextFireAfter(rules, ny, Date.UTC(2026, 2, 8, 13, 0))).toBe(Date.UTC(2026, 2, 9, 6, 30)) // 02:30 EDT next day
  })

  it('fires a repeated fall-back time only once', () => {
    const rules = [dst(['01:30'])]
    const first = nextFireAfter(rules, ny, Date.UTC(2026, 10, 1, 4, 0))!
    expect(first).toBe(Date.UTC(2026, 10, 1, 5, 30))
    expect(nextFireAfter(rules, ny, first)).toBe(Date.UTC(2026, 10, 2, 6, 30)) // next day, EST
  })

  it('does not fire the second pass of a repeated hour, even when asked from inside it', () => {
    // 06:10Z is 01:10 EST, the second time round: both 01:15 and 01:30 already fired in the first pass
    expect(nextFireAfter([dst(['01:15', '01:30'])], ny, Date.UTC(2026, 10, 1, 6, 10))).toBe(
      Date.UTC(2026, 10, 2, 6, 15),
    )
    // a time after the repeated hour is still ahead
    expect(nextFireAfter([dst(['01:30', '03:00'])], ny, Date.UTC(2026, 10, 1, 6, 10))).toBe(
      Date.UTC(2026, 10, 1, 8, 0), // 03:00 EST
    )
  })

  it('fires an interval rule once per slot across the fall-back day', () => {
    const rules: TimeRule[] = [{ kind: 'interval', everyHours: 1, startTime: '00:00', startDate: '2026-11-01' }]
    const fired: number[] = []
    let t = Date.UTC(2026, 10, 1, 3, 59) // 23:59 EDT the evening before
    for (;;) {
      const next = nextFireAfter(rules, ny, t)!
      if (next >= Date.UTC(2026, 10, 2, 5, 0)) break // midnight at the start of Nov 2 (EST)
      fired.push(next)
      t = next
    }
    // the day has 25 hours but 24 slots: the repeated 01:00 does not fire a second time
    expect(fired).toHaveLength(24)
    expect(new Set(fired).size).toBe(24)
    expect(fired.every((ms, i) => i === 0 || ms > fired[i - 1])).toBe(true)
  })
})

/**
 * Brute force: convert every slot of every rule on every date around `afterMs`
 * and keep the smallest instant strictly after it. nextFireAfter's shortcuts
 * (skipping passed slots by local time, pruning at the best date, per-rule
 * windows) must never change the answer.
 */
function reference(rules: readonly TimeRule[], zone: string, afterMs: number): number | null {
  const today = zonedParts(afterMs, zone).date
  let best: number | null = null
  for (const rule of rules) {
    for (let d = -1; d <= 9; d++) {
      const date: LocalDate = addDays(today, d)
      for (const slot of slotsOnDate(rule, date)) {
        const instant = localToUtc(date, slot, zone)
        if (instant > afterMs && (best === null || instant < best)) best = instant
      }
    }
  }
  return best
}

describe('nextFireAfter matches a brute-force reference around DST changes', () => {
  const rulesets: Record<string, TimeRule[]> = {
    'times around the changes': [
      daily(['00:30', '01:15', '01:30', '01:45', '02:00', '02:30', '03:00', '03:30', '12:00'], { startDate: '2026-01-01' }),
    ],
    'weekly rule beside a daily one': [
      { kind: 'weekdays', days: [0, 6], times: ['02:30', '08:00'], startDate: '2026-01-01' },
      daily(['23:30'], { startDate: '2026-01-01' }),
    ],
    'hourly interval': [{ kind: 'interval', everyHours: 1, startTime: '00:00', startDate: '2026-01-01' }],
    'interval from 00:30 every 5h with a course end': [
      { kind: 'interval', everyHours: 5, startTime: '00:30', startDate: '2026-01-01', endDate: '2026-03-08' },
      daily(['04:00'], { startDate: '2026-03-15' }),
    ],
  }
  const windows: [string, number][] = [
    ['America/New_York', Date.UTC(2026, 2, 7, 3, 0)], // spring forward 2026-03-08
    ['America/New_York', Date.UTC(2026, 9, 31, 3, 0)], // fall back 2026-11-01
    ['Europe/Paris', Date.UTC(2026, 2, 28, 0, 0)], // 2026-03-29
    ['Europe/Paris', Date.UTC(2026, 9, 24, 0, 0)], // 2026-10-25
    ['Australia/Lord_Howe', Date.UTC(2026, 9, 2, 0, 0)], // 30-minute change 2026-10-04
    ['Asia/Manila', Date.UTC(2026, 11, 4, 0, 0)], // no DST
  ]

  for (const [zone, from] of windows) {
    for (const [name, rules] of Object.entries(rulesets)) {
      it(`${zone} from ${new Date(from).toISOString().slice(0, 10)}: ${name}`, () => {
        // every 41 min 13 s for three days: lands at a different minute and second each time
        for (let afterMs = from; afterMs < from + 3 * 86_400_000; afterMs += 41 * 60_000 + 13_000) {
          const actual = nextFireAfter(rules, zone, afterMs)
          expect(actual).toBe(reference(rules, zone, afterMs))
          if (actual !== null) expect(actual).toBeGreaterThan(afterMs)
        }
      })
    }
  }

  it('agrees exactly on every slot instant and one millisecond either side', () => {
    const rules = rulesets['times around the changes']
    const zone = 'America/New_York'
    for (const date of ['2026-03-07', '2026-03-08', '2026-03-09', '2026-10-31', '2026-11-01', '2026-11-02']) {
      for (const slot of slotsOnDate(rules[0], date)) {
        const instant = localToUtc(date, slot, zone)
        for (const afterMs of [instant - 1, instant, instant + 1]) {
          expect(nextFireAfter(rules, zone, afterMs)).toBe(reference(rules, zone, afterMs))
        }
      }
    }
  })
})
