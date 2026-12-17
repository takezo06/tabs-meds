import { afterEach, describe, expect, it, vi } from 'vitest'
import { copy } from '../copy'
import {
  formatAmount,
  formatDay,
  formatFullDate,
  formatLocalTime,
  formatShortDate,
  formatTime,
  lookLabel,
  scheduleSummary,
} from './format'
import { COLORS, SHAPES, UNITS } from '../domain/types'
import type { LocalDate, MedSchedule, Settings, Unit } from '../domain/types'

// Words come from copy.format. Digits, signs and punctuation are written out here, so each test shows the
// shape of the string it expects. Tests run in Asia/Manila (src/test/setup.ts) but pass every zone explicitly.

const words = copy.format
type TimeFormat = Settings['timeFormat']

const NARROW_NBSP = String.fromCharCode(0x202f)
// A no-break space looks like a plain one in a failure message ("expected '9:00 PM' to be '9:00 PM'"):
// when two strings look equal, compare their spaces. Both characters are built from their code points on purpose.
const NBSP = String.fromCharCode(0xa0)

afterEach(() => {
  vi.restoreAllMocks()
})

const one = (unit: Unit) => words.units[unit].one
const many = (unit: Unit) => words.units[unit].other
const capitalised = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)

/** A time as it has to read: each plain, narrow or no-break space inside it is one no-break space. */
const noBreakSpaces = (text: string) => text.replace(new RegExp(`[ ${NARROW_NBSP}${NBSP}]`, 'g'), NBSP)

/** What this device's own locale makes of an instant: the 'device' setting has to give exactly that. */
function deviceTime(ms: number, timeZone: string): string {
  return noBreakSpaces(new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZone }).format(ms))
}

/** The same, for a wall time such as "08:00". */
function deviceLocalTime(hour: number, minute: number): string {
  return deviceTime(Date.UTC(1970, 0, 1, hour, minute), 'UTC')
}

/** "HH:MM" for a time of day: a LocalTime, and exactly what the 24-hour style has to print. */
const hhmm = (hour: number, minute: number) => `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`

/** The 12-hour style as an independent check computes it: "9:05", a no-break space, "PM". */
function clock12(hour: number, minute: number): string {
  return `${hour % 12 || 12}:${String(minute).padStart(2, '0')}${NBSP}${hour < 12 ? 'AM' : 'PM'}`
}

const EVERY_MINUTE = Array.from({ length: 24 * 60 }, (_, i) => ({ hour: Math.floor(i / 60), minute: i % 60 }))

/** The instant at which the wall clock in Manila (UTC+8, no daylight saving) reads this time on 5 Dec 2026. */
const manila = (hour: number, minute: number) => Date.UTC(2026, 11, 5, hour - 8, minute)

/** Runs `fn` while every Intl.DateTimeFormat answers `text`: an engine that puts special spaces before AM or PM. */
function whileIntlSays(text: string, fn: () => void): void {
  const original = Object.getOwnPropertyDescriptor(Intl.DateTimeFormat.prototype, 'format')
  Object.defineProperty(Intl.DateTimeFormat.prototype, 'format', { configurable: true, get: () => () => text })
  try {
    fn()
  } finally {
    if (original !== undefined) Object.defineProperty(Intl.DateTimeFormat.prototype, 'format', original)
  }
}

describe('formatAmount', () => {
  it('writes a whole amount as the number and the unit', () => {
    expect(formatAmount(1, 'tablet')).toBe(`1 ${one('tablet')}`)
    expect(formatAmount(2, 'tablet')).toBe(`2 ${many('tablet')}`)
    expect(formatAmount(12, 'capsule')).toBe(`12 ${many('capsule')}`)
  })

  it('writes halves with the ½ sign', () => {
    expect(formatAmount(0.5, 'tablet')).toBe(`½ ${one('tablet')}`)
    expect(formatAmount(1.5, 'tablet')).toBe(`1½ ${many('tablet')}`)
    expect(formatAmount(2.5, 'capsule')).toBe(`2½ ${many('capsule')}`)
    expect(formatAmount(10.5, 'drop')).toBe(`10½ ${many('drop')}`)
  })

  it('uses the singular up to and including 1 and the plural above it', () => {
    expect(formatAmount(0.5, 'puff')).toBe(`½ ${one('puff')}`)
    expect(formatAmount(1, 'puff')).toBe(`1 ${one('puff')}`)
    expect(formatAmount(1.5, 'puff')).toBe(`1½ ${many('puff')}`)
    expect(formatAmount(2, 'puff')).toBe(`2 ${many('puff')}`)
  })

  it('never changes ml', () => {
    expect(formatAmount(1, 'ml')).toBe(`1 ${one('ml')}`)
    expect(formatAmount(5, 'ml')).toBe(`5 ${one('ml')}`)
    expect(formatAmount(0.5, 'ml')).toBe(`½ ${one('ml')}`)
    expect(formatAmount(2.5, 'ml')).toBe(`2½ ${one('ml')}`)
  })

  it('knows every unit: singular for 1, plural for 2', () => {
    for (const unit of UNITS) {
      expect(formatAmount(1, unit), `1 ${unit}`).toBe(`1 ${one(unit)}`)
      expect(formatAmount(2, unit), `2 ${unit}`).toBe(`2 ${many(unit)}`)
      expect(formatAmount(3, unit), `3 ${unit}`).toBe(`3 ${many(unit)}`)
    }
  })

  it('prints an amount that is not a multiple of ½ as a plain decimal', () => {
    expect(formatAmount(0.3, 'tablet')).toBe(`0.3 ${one('tablet')}`)
    expect(formatAmount(1.25, 'tablet')).toBe(`1.25 ${many('tablet')}`)
    expect(formatAmount(2.75, 'ml')).toBe(`2.75 ${one('ml')}`)
  })
})

describe('formatTime', () => {
  const NINE_PM_IN_MANILA = Date.UTC(2026, 11, 5, 13, 0)

  it('writes 12-hour time with AM or PM', () => {
    expect(formatTime(NINE_PM_IN_MANILA, 'Asia/Manila', '12h')).toBe(`9:00${NBSP}PM`)
    expect(formatTime(manila(8, 5), 'Asia/Manila', '12h')).toBe(`8:05${NBSP}AM`)
  })

  it('writes 24-hour time with two digits for the hour', () => {
    expect(formatTime(NINE_PM_IN_MANILA, 'Asia/Manila', '24h')).toBe('21:00')
    expect(formatTime(manila(8, 5), 'Asia/Manila', '24h')).toBe('08:05')
  })

  it('reads midnight and noon as 12:00 AM, 12:00 PM, 00:00 and 12:00', () => {
    expect(formatTime(manila(0, 0), 'Asia/Manila', '12h')).toBe(`12:00${NBSP}AM`)
    expect(formatTime(manila(0, 5), 'Asia/Manila', '12h')).toBe(`12:05${NBSP}AM`)
    expect(formatTime(manila(12, 0), 'Asia/Manila', '12h')).toBe(`12:00${NBSP}PM`)
    expect(formatTime(manila(0, 0), 'Asia/Manila', '24h')).toBe('00:00')
    expect(formatTime(manila(0, 5), 'Asia/Manila', '24h')).toBe('00:05')
    expect(formatTime(manila(12, 0), 'Asia/Manila', '24h')).toBe('12:00')
  })

  it('reads the wall clock exactly in 12-hour style, every minute of the day', () => {
    for (const { hour, minute } of EVERY_MINUTE) {
      expect(formatTime(manila(hour, minute), 'Asia/Manila', '12h'), hhmm(hour, minute)).toBe(clock12(hour, minute))
    }
  })

  it('reads the wall clock exactly in 24-hour style, every minute of the day', () => {
    for (const { hour, minute } of EVERY_MINUTE) {
      expect(formatTime(manila(hour, minute), 'Asia/Manila', '24h'), hhmm(hour, minute)).toBe(hhmm(hour, minute))
    }
  })

  it('follows the zone it is given, not the zone of the device', () => {
    // 13:00 UTC on 5 Dec 2026: 21:00 in Manila, 08:00 in New York (UTC-5), 18:30 in Kolkata, 18:45 in Kathmandu.
    expect(formatTime(NINE_PM_IN_MANILA, 'America/New_York', '12h')).toBe(`8:00${NBSP}AM`)
    expect(formatTime(NINE_PM_IN_MANILA, 'America/New_York', '24h')).toBe('08:00')
    expect(formatTime(NINE_PM_IN_MANILA, 'Asia/Kolkata', '12h')).toBe(`6:30${NBSP}PM`)
    expect(formatTime(NINE_PM_IN_MANILA, 'Asia/Kathmandu', '24h')).toBe('18:45')
  })

  it('follows daylight saving in the zone it is given', () => {
    // 12:00 UTC on 1 Jul 2026 is 08:00 in New York (UTC-4 in summer); 13:00 UTC on 5 Dec is 08:00 too (UTC-5).
    expect(formatTime(Date.UTC(2026, 6, 1, 12, 0), 'America/New_York', '12h')).toBe(`8:00${NBSP}AM`)
    expect(formatTime(Date.UTC(2026, 11, 5, 13, 0), 'America/New_York', '12h')).toBe(`8:00${NBSP}AM`)
  })

  it('throws for a zone that does not exist, as Intl does, and keeps working afterwards', () => {
    expect(() => formatTime(NINE_PM_IN_MANILA, 'Not/AZone', '12h')).toThrow(RangeError)
    expect(() => formatTime(NINE_PM_IN_MANILA, 'Not/AZone', '12h')).toThrow(RangeError) // nothing bad was cached
    expect(formatTime(NINE_PM_IN_MANILA, 'Asia/Manila', '12h')).toBe(`9:00${NBSP}PM`)
  })

  it('gives the device setting exactly what the device locale gives', () => {
    const instants = [NINE_PM_IN_MANILA, manila(0, 5), manila(12, 0), manila(8, 5), Date.UTC(2026, 6, 1, 12, 30)]
    for (const ms of instants) {
      for (const zone of ['Asia/Manila', 'America/New_York', 'Asia/Kolkata']) {
        expect(formatTime(ms, zone, 'device'), `${ms} in ${zone}`).toBe(deviceTime(ms, zone))
      }
    }
  })

  it('makes every space an engine puts inside a time one no-break space: plain, narrow or no-break', () => {
    const prefs: TimeFormat[] = ['12h', '24h', 'device']
    const says = (text: string, expected: string) => {
      for (const pref of prefs) {
        whileIntlSays(text, () => expect(formatTime(NINE_PM_IN_MANILA, 'Asia/Manila', pref), pref).toBe(expected))
      }
    }
    says(`9:00${NARROW_NBSP}PM`, `9:00${NBSP}PM`) // the narrow space some engines write before AM or PM
    says(`9:00${NBSP}PM`, `9:00${NBSP}PM`) // already no-break: left as it is
    says('9:00 PM', `9:00${NBSP}PM`) // a plain space, as this Node writes it
    says(`21 h${NARROW_NBSP}00`, `21${NBSP}h${NBSP}00`) // each space becomes one, whatever its kind
    says('21:00', '21:00') // no space: nothing to change
  })

  it('asks Intl for en-US in the 12-hour and 24-hour styles, and for the device locale in the device style', () => {
    // The answers match on a device whose locale is en-US, so only the request shows the difference.
    const made = vi.spyOn(Intl, 'DateTimeFormat')
    const zone = 'Pacific/Fiji' // no other test uses this zone, so nothing is cached for it yet

    formatTime(NINE_PM_IN_MANILA, zone, '12h')
    formatTime(NINE_PM_IN_MANILA, zone, '24h')
    formatTime(NINE_PM_IN_MANILA, zone, 'device')

    const [twelve, twentyFour, device] = made.mock.calls
    expect(twelve[0]).toBe('en-US')
    expect(twelve[1]).toEqual({ hour: 'numeric', minute: '2-digit', hour12: true, timeZone: zone })
    expect(twentyFour[0]).toBe('en-US')
    expect(twentyFour[1]).toEqual({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: zone })
    expect(device[0]).toBeUndefined()
    expect(device[1]).toEqual({ hour: 'numeric', minute: '2-digit', timeZone: zone })
  })

  it('builds one formatter for each zone and style, then reuses it', () => {
    const made = vi.spyOn(Intl, 'DateTimeFormat')
    const ms = NINE_PM_IN_MANILA
    const zone = 'America/Sao_Paulo' // no other test uses this zone, so nothing is cached for it yet
    const otherZone = 'America/Argentina/Buenos_Aires' // nor this one

    formatTime(ms, zone, '12h')
    expect(made).toHaveBeenCalledTimes(1)
    formatTime(ms + 60_000, zone, '12h')
    formatTime(ms + 120_000, zone, '12h')
    expect(made).toHaveBeenCalledTimes(1)

    formatTime(ms, zone, '24h') // another style in the same zone: one more
    expect(made).toHaveBeenCalledTimes(2)
    formatTime(ms, zone, 'device')
    expect(made).toHaveBeenCalledTimes(3)
    formatTime(ms, otherZone, '12h') // the same style in another zone: one more
    expect(made).toHaveBeenCalledTimes(4)

    formatTime(ms, zone, '12h')
    formatTime(ms, zone, '24h')
    formatTime(ms, zone, 'device')
    formatTime(ms, otherZone, '12h')
    expect(made).toHaveBeenCalledTimes(4)
  })

  it('keeps the styles apart in the cache: the same zone gives each style its own answer', () => {
    expect(formatTime(NINE_PM_IN_MANILA, 'Asia/Manila', '12h')).toBe(`9:00${NBSP}PM`)
    expect(formatTime(NINE_PM_IN_MANILA, 'Asia/Manila', '24h')).toBe('21:00')
    expect(formatTime(NINE_PM_IN_MANILA, 'Asia/Manila', '12h')).toBe(`9:00${NBSP}PM`)
    expect(formatTime(NINE_PM_IN_MANILA, 'Asia/Manila', 'device')).toBe(deviceTime(NINE_PM_IN_MANILA, 'Asia/Manila'))
    expect(formatTime(NINE_PM_IN_MANILA, 'America/New_York', '12h')).toBe(`8:00${NBSP}AM`)
    expect(formatTime(NINE_PM_IN_MANILA, 'Asia/Manila', '12h')).toBe(`9:00${NBSP}PM`)
  })

  it('reads a time format it does not know (a damaged setting) as the device style, never throwing', () => {
    for (const pref of ['13h', '', undefined, null, 12] as unknown as TimeFormat[]) {
      expect(formatTime(NINE_PM_IN_MANILA, 'Asia/Manila', pref), String(pref)).toBe(deviceTime(NINE_PM_IN_MANILA, 'Asia/Manila'))
      expect(formatLocalTime('21:00', pref), String(pref)).toBe(formatLocalTime('21:00', 'device'))
    }
  })
})

describe('formatLocalTime', () => {
  it('writes a wall time in 12-hour style', () => {
    expect(formatLocalTime('08:00', '12h')).toBe(`8:00${NBSP}AM`)
    expect(formatLocalTime('21:00', '12h')).toBe(`9:00${NBSP}PM`)
    expect(formatLocalTime('00:00', '12h')).toBe(`12:00${NBSP}AM`)
    expect(formatLocalTime('12:00', '12h')).toBe(`12:00${NBSP}PM`)
    expect(formatLocalTime('13:05', '12h')).toBe(`1:05${NBSP}PM`)
    expect(formatLocalTime('23:59', '12h')).toBe(`11:59${NBSP}PM`)
  })

  it('writes a wall time in 24-hour style', () => {
    expect(formatLocalTime('08:00', '24h')).toBe('08:00')
    expect(formatLocalTime('21:05', '24h')).toBe('21:05')
    expect(formatLocalTime('00:00', '24h')).toBe('00:00')
    expect(formatLocalTime('23:59', '24h')).toBe('23:59')
  })

  it('gives the device setting what the device locale gives for that wall time', () => {
    for (const [hour, minute] of [[0, 0], [8, 0], [12, 0], [13, 5], [21, 30], [23, 59]]) {
      expect(formatLocalTime(hhmm(hour, minute), 'device'), hhmm(hour, minute)).toBe(deviceLocalTime(hour, minute))
    }
  })

  it('reads every minute of the day as written, in either style, though the device is not on UTC', () => {
    for (const { hour, minute } of EVERY_MINUTE) {
      const time = hhmm(hour, minute)
      expect(formatLocalTime(time, '12h'), time).toBe(clock12(hour, minute))
      expect(formatLocalTime(time, '24h'), time).toBe(time)
    }
  })

  it('makes the space of a time one no-break space, as formatTime does', () => {
    whileIntlSays(`9:00${NARROW_NBSP}PM`, () => expect(formatLocalTime('21:00', '12h')).toBe(`9:00${NBSP}PM`))
    whileIntlSays(`9:00${NBSP}PM`, () => expect(formatLocalTime('21:00', '12h')).toBe(`9:00${NBSP}PM`))
    whileIntlSays('9:00 PM', () => expect(formatLocalTime('21:00', '12h')).toBe(`9:00${NBSP}PM`))
  })
})

describe('a time stays on one line', () => {
  /** How many times `part` occurs in `text`. */
  const count = (text: string, part: string) => text.split(part).length - 1
  /** A time with its no-break spaces made visible, for the message of a failed check. */
  const shown = (time: string) => time.replaceAll(NBSP, '<nbsp>')

  /** Every 12-hour time this file formats with the real engine: each minute of the day, and other zones. */
  function samples12h(): string[] {
    const zones = ['America/New_York', 'Asia/Kolkata', 'Asia/Kathmandu', 'UTC']
    return [
      ...EVERY_MINUTE.map(({ hour, minute }) => formatTime(manila(hour, minute), 'Asia/Manila', '12h')),
      ...EVERY_MINUTE.map(({ hour, minute }) => formatLocalTime(hhmm(hour, minute), '12h')),
      ...zones.map((zone) => formatTime(manila(21, 0), zone, '12h')),
    ]
  }

  it('joins the clock digits and AM or PM with exactly one no-break space, and has no other space', () => {
    const samples = samples12h()
    expect(samples).toHaveLength(2 * EVERY_MINUTE.length + 4)
    for (const time of samples) {
      expect(time.includes(' '), `${shown(time)} has a plain space`).toBe(false)
      expect(time.includes(NARROW_NBSP), `${shown(time)} has a narrow no-break space`).toBe(false)
      expect(count(time, NBSP), `${shown(time)} has this many no-break spaces`).toBe(1)
      expect(time, shown(time)).toMatch(new RegExp(`^\\d{1,2}:\\d{2}${NBSP}(AM|PM)$`))
    }
  })

  it('leaves no plain or narrow space in a time of the device style, whatever the device locale', () => {
    const times = [
      ...EVERY_MINUTE.map(({ hour, minute }) => formatTime(manila(hour, minute), 'Asia/Manila', 'device')),
      ...EVERY_MINUTE.map(({ hour, minute }) => formatLocalTime(hhmm(hour, minute), 'device')),
    ]
    for (const time of times) {
      expect(time.includes(' '), `${shown(time)} has a plain space`).toBe(false)
      expect(time.includes(NARROW_NBSP), `${shown(time)} has a narrow no-break space`).toBe(false)
    }
  })
})

describe('formatDay', () => {
  const TODAY: LocalDate = '2026-12-11'

  it('says Today for today', () => {
    expect(formatDay(TODAY, TODAY)).toBe(words.today)
  })

  it('says Yesterday for the day before, across the ends of months and years', () => {
    expect(formatDay('2026-12-10', TODAY)).toBe(words.yesterday)
    expect(formatDay('2026-11-30', '2026-12-01')).toBe(words.yesterday)
    expect(formatDay('2025-12-31', '2026-01-01')).toBe(words.yesterday)
    expect(formatDay('2026-02-28', '2026-03-01')).toBe(words.yesterday)
    expect(formatDay('2028-02-29', '2028-03-01')).toBe(words.yesterday)
  })

  it('writes any other day as weekday, day and month', () => {
    // 4 Dec 2026 is a Friday (weekday 5); 6 Dec is a Sunday (0) and 12 Dec a Saturday (6).
    expect(formatDay('2026-12-04', TODAY)).toBe(`${words.weekdays[5]}, 4 ${words.months[11]}`)
    expect(formatDay('2026-12-06', TODAY)).toBe(`${words.weekdays[0]}, 6 ${words.months[11]}`)
    expect(formatDay('2026-01-02', TODAY)).toBe(`${words.weekdays[5]}, 2 ${words.months[0]}`)
  })

  it('does not pad the day, and has no word for tomorrow', () => {
    expect(formatDay('2026-12-12', TODAY)).toBe(`${words.weekdays[6]}, 12 ${words.months[11]}`)
    expect(formatDay('2026-12-09', TODAY)).toBe(`${words.weekdays[3]}, 9 ${words.months[11]}`)
  })

  it('adds the year when it is not the year of today', () => {
    // 5 Dec 2025 was a Friday and 5 Jan 2027 is a Tuesday.
    expect(formatDay('2025-12-05', TODAY)).toBe(`${words.weekdays[5]}, 5 ${words.months[11]} 2025`)
    expect(formatDay('2027-01-05', TODAY)).toBe(`${words.weekdays[2]}, 5 ${words.months[0]} 2027`)
  })

  it('agrees with the calendar for every day of two years', () => {
    const calendar = new Intl.DateTimeFormat('en-US', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    })
    const today: LocalDate = '2026-07-15'
    const yesterday: LocalDate = '2026-07-14'
    const first = Date.UTC(2025, 11, 1)

    for (let i = 0; i < 800; i++) {
      const ms = first + i * 86_400_000
      const date: LocalDate = new Date(ms).toISOString().slice(0, 10)
      const parts = Object.fromEntries(calendar.formatToParts(ms).map((part) => [part.type, part.value]))
      const sameYear = date.slice(0, 4) === today.slice(0, 4)
      const inFull = `${parts.weekday}, ${parts.day} ${parts.month}${sameYear ? '' : ` ${parts.year}`}`
      const expected = date === today ? words.today : date === yesterday ? words.yesterday : inFull
      expect(formatDay(date, today), date).toBe(expected)
    }
  })
})

describe('formatFullDate', () => {
  const TODAY: LocalDate = '2026-12-05' // a Saturday

  it('writes today in full: it never says Today', () => {
    expect(formatFullDate(TODAY, TODAY)).toBe(`${words.weekdays[6]}, 5 ${words.months[11]}`)
  })

  it('writes yesterday in full: it never says Yesterday', () => {
    expect(formatFullDate('2026-12-04', TODAY)).toBe(`${words.weekdays[5]}, 4 ${words.months[11]}`)
    expect(formatFullDate('2026-11-30', '2026-12-01')).toBe(`${words.weekdays[1]}, 30 ${words.months[10]}`)
  })

  it('writes a day of this year as weekday, day and month, without the year', () => {
    // 2 Jan 2026 is a Friday, 9 Dec a Wednesday and 31 Dec a Thursday.
    expect(formatFullDate('2026-01-02', TODAY)).toBe(`${words.weekdays[5]}, 2 ${words.months[0]}`)
    expect(formatFullDate('2026-12-09', TODAY)).toBe(`${words.weekdays[3]}, 9 ${words.months[11]}`)
    expect(formatFullDate('2026-12-31', TODAY)).toBe(`${words.weekdays[4]}, 31 ${words.months[11]}`)
  })

  it('adds the year to a day in another year, before or after', () => {
    // 5 Dec 2025 was a Friday, 31 Dec 2025 a Wednesday and 5 Jan 2027 is a Tuesday.
    expect(formatFullDate('2025-12-05', TODAY)).toBe(`${words.weekdays[5]}, 5 ${words.months[11]} 2025`)
    expect(formatFullDate('2027-01-05', TODAY)).toBe(`${words.weekdays[2]}, 5 ${words.months[0]} 2027`)
    // Yesterday across New Year is in another year: it keeps its year, and still is not Yesterday.
    expect(formatFullDate('2025-12-31', '2026-01-01')).toBe(`${words.weekdays[3]}, 31 ${words.months[11]} 2025`)
  })

  it('writes the dates the screens show', () => {
    // Literal on purpose, apart from copy.format: the exact strings Today's eyebrow shows.
    expect(formatFullDate('2026-12-05', '2026-12-05')).toBe('Saturday, 5 December')
    expect(formatFullDate('2025-12-05', '2026-12-05')).toBe('Friday, 5 December 2025')
  })

  it('is what formatDay writes for every day that is neither today nor yesterday', () => {
    for (const date of ['2026-12-03', '2026-12-06', '2026-12-09', '2026-01-02', '2025-12-05', '2027-01-05']) {
      expect(formatDay(date, TODAY), date).toBe(formatFullDate(date, TODAY))
    }
    // ... and only those: today and yesterday keep their words.
    expect(formatDay(TODAY, TODAY)).toBe(words.today)
    expect(formatDay('2026-12-04', TODAY)).toBe(words.yesterday)
  })

  it('agrees with the calendar for every day of two years, today and yesterday included', () => {
    const calendar = new Intl.DateTimeFormat('en-US', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    })
    const today: LocalDate = '2026-07-15'
    const first = Date.UTC(2025, 11, 1)

    for (let i = 0; i < 800; i++) {
      const ms = first + i * 86_400_000
      const date: LocalDate = new Date(ms).toISOString().slice(0, 10)
      const parts = Object.fromEntries(calendar.formatToParts(ms).map((part) => [part.type, part.value]))
      const sameYear = date.slice(0, 4) === today.slice(0, 4)
      const expected = `${parts.weekday}, ${parts.day} ${parts.month}${sameYear ? '' : ` ${parts.year}`}`
      expect(formatFullDate(date, today), date).toBe(expected)
    }
  })
})

describe('formatShortDate', () => {
  const TODAY: LocalDate = '2026-12-11'

  it('writes a day of this year as day and short month, without the weekday or the year', () => {
    expect(formatShortDate('2026-12-09', TODAY)).toBe(`9 ${words.monthsShort[11]}`)
    expect(formatShortDate('2026-01-02', TODAY)).toBe(`2 ${words.monthsShort[0]}`)
    expect(formatShortDate('2026-09-30', TODAY)).toBe(`30 ${words.monthsShort[8]}`)
  })

  it('does not pad the day', () => {
    expect(formatShortDate('2026-12-01', TODAY)).toBe(`1 ${words.monthsShort[11]}`)
    expect(formatShortDate('2026-02-09', TODAY)).toBe(`9 ${words.monthsShort[1]}`)
  })

  it('writes today and yesterday as dates: it never says Today or Yesterday', () => {
    expect(formatShortDate(TODAY, TODAY)).toBe(`11 ${words.monthsShort[11]}`)
    expect(formatShortDate('2026-12-10', TODAY)).toBe(`10 ${words.monthsShort[11]}`)
  })

  it('adds the year to a day in another year, before or after', () => {
    expect(formatShortDate('2025-12-09', TODAY)).toBe(`9 ${words.monthsShort[11]} 2025`)
    expect(formatShortDate('2027-01-05', TODAY)).toBe(`5 ${words.monthsShort[0]} 2027`)
    // Yesterday across New Year is in another year: it keeps its year.
    expect(formatShortDate('2025-12-31', '2026-01-01')).toBe(`31 ${words.monthsShort[11]} 2025`)
  })

  it('writes the dates the screens show', () => {
    // Literal on purpose, apart from copy.format: the form the restore toast uses, "... from 9 Dec".
    expect(formatShortDate('2026-12-09', '2026-12-11')).toBe('9 Dec')
    expect(formatShortDate('2025-12-09', '2026-12-11')).toBe('9 Dec 2025')
  })

  it('agrees with the calendar for every day of two years, today and yesterday included', () => {
    const calendar = new Intl.DateTimeFormat('en-US', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    })
    const today: LocalDate = '2026-07-15'
    const first = Date.UTC(2025, 11, 1)

    for (let i = 0; i < 800; i++) {
      const ms = first + i * 86_400_000
      const date: LocalDate = new Date(ms).toISOString().slice(0, 10)
      const parts = Object.fromEntries(calendar.formatToParts(ms).map((part) => [part.type, part.value]))
      const sameYear = date.slice(0, 4) === today.slice(0, 4)
      expect(formatShortDate(date, today), date).toBe(`${parts.day} ${parts.month}${sameYear ? '' : ` ${parts.year}`}`)
    }
  })
})

describe('scheduleSummary', () => {
  const START: LocalDate = '2026-12-01'
  const daily = (times: string[], extra: Partial<MedSchedule> = {}): MedSchedule => ({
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
  const asNeeded = (extra: Partial<MedSchedule> = {}): MedSchedule => ({
    schedule: { kind: 'asNeeded' },
    startDate: START,
    ...extra,
  })

  /** Weekday numbers (0 = Sunday) as the short names, in the order given: "Mon, Wed, Fri". */
  const dayNames = (...days: number[]) => days.map((day) => words.weekdaysShort[day]).join(', ')

  /** The end of a course as the summary shows it: " · until 7 Dec". */
  const until = (day: number, month: number, year?: number) =>
    ` · ${words.until(`${day} ${words.monthsShort[month - 1]}${year === undefined ? '' : ` ${year}`}`)}`

  it('lists the times of a daily med after Every day, earliest first', () => {
    expect(scheduleSummary(daily(['08:00', '21:00']), '12h')).toBe(`${words.everyDay} · 8:00${NBSP}AM, 9:00${NBSP}PM`)
    expect(scheduleSummary(daily(['21:00', '08:00']), '12h')).toBe(`${words.everyDay} · 8:00${NBSP}AM, 9:00${NBSP}PM`)
    expect(scheduleSummary(daily(['09:00']), '12h')).toBe(`${words.everyDay} · 9:00${NBSP}AM`)
  })

  it('keeps plain spaces between the words and a no-break space inside each time', () => {
    const summary = scheduleSummary(daily(['08:00', '21:00']), '12h')
    expect(summary).toBe(`${words.everyDay} · 8:00${NBSP}AM, 9:00${NBSP}PM`)
    // A line can only break at a plain space, so each time travels as one piece, with the comma after it.
    expect(summary.split(' ')).toEqual([...words.everyDay.split(' '), '·', `8:00${NBSP}AM,`, `9:00${NBSP}PM`])
  })

  it('keeps the time of an interval med in one piece too, with the end date after it', () => {
    const summary = scheduleSummary(every(8, '06:00', { endDate: '2026-12-07' }), '12h')
    const pieces = summary.split(' ')
    expect(pieces).toContain(`6:00${NBSP}AM`)
    expect(pieces).not.toContain('6:00')
    expect(pieces).not.toContain('AM')
  })

  it('writes a time once, even when it is listed twice', () => {
    const summary = scheduleSummary(daily(['08:00', '08:00', '20:00']), '12h')
    expect(summary).toBe(`${words.everyDay} · 8:00${NBSP}AM, 8:00${NBSP}PM`)
  })

  it('writes the times in the time format it is given', () => {
    const times = ['21:00', '08:00']
    expect(scheduleSummary(daily(times), '24h')).toBe(`${words.everyDay} · 08:00, 21:00`)
    expect(scheduleSummary(daily(times), 'device')).toBe(
      `${words.everyDay} · ${deviceLocalTime(8, 0)}, ${deviceLocalTime(21, 0)}`,
    )
  })

  it('names the days of a weekdays med, then the times', () => {
    expect(scheduleSummary(weekly([1, 3, 5], ['09:00']), '12h')).toBe(`${dayNames(1, 3, 5)} · 9:00${NBSP}AM`)
    expect(scheduleSummary(weekly([5, 1, 3], ['21:00', '09:00']), '24h')).toBe(`${dayNames(1, 3, 5)} · 09:00, 21:00`)
  })

  it('puts Monday first and Sunday last, though Sunday is day 0', () => {
    expect(scheduleSummary(weekly([0, 6, 1], ['09:00']), '12h')).toBe(`${dayNames(1, 6, 0)} · 9:00${NBSP}AM`)
    expect(scheduleSummary(weekly([0], ['09:00']), '12h')).toBe(`${dayNames(0)} · 9:00${NBSP}AM`)
    expect(scheduleSummary(weekly([6, 0], ['09:00']), '12h')).toBe(`${dayNames(6, 0)} · 9:00${NBSP}AM`)
  })

  it('says Every day when a weekdays med has all seven days, in any order', () => {
    expect(scheduleSummary(weekly([0, 1, 2, 3, 4, 5, 6], ['09:00']), '12h')).toBe(`${words.everyDay} · 9:00${NBSP}AM`)
    expect(scheduleSummary(weekly([3, 6, 1, 0, 5, 2, 4], ['09:00']), '12h')).toBe(`${words.everyDay} · 9:00${NBSP}AM`)
  })

  it('names the days when only six of the seven are chosen', () => {
    const withoutSunday = scheduleSummary(weekly([1, 2, 3, 4, 5, 6], ['09:00']), '12h')
    expect(withoutSunday).toBe(`${dayNames(1, 2, 3, 4, 5, 6)} · 9:00${NBSP}AM`)
    const withoutSaturday = scheduleSummary(weekly([0, 1, 2, 3, 4, 5], ['09:00']), '12h')
    expect(withoutSaturday).toBe(`${dayNames(1, 2, 3, 4, 5, 0)} · 9:00${NBSP}AM`)
  })

  it('writes an interval med as every N hours from the start time', () => {
    expect(scheduleSummary(every(8, '06:00'), '12h')).toBe(words.everyHoursFrom(8, `6:00${NBSP}AM`))
    expect(scheduleSummary(every(12, '20:00'), '24h')).toBe(words.everyHoursFrom(12, '20:00'))
    expect(scheduleSummary(every(8, '06:00'), '12h')).toMatch(new RegExp(`\\b8\\b.*\\b6:00${NBSP}AM$`))
  })

  it('says every hour, not every 1 hours, for an hourly med', () => {
    const summary = scheduleSummary(every(1, '06:00'), '12h')
    expect(summary).toBe(words.everyHoursFrom(1, `6:00${NBSP}AM`))
    expect(summary).not.toMatch(/\b1\b/)
    expect(scheduleSummary(every(2, '06:00'), '12h')).toMatch(/\b2\b/)
  })

  it('reads an as-needed med as As needed', () => {
    expect(scheduleSummary(asNeeded(), '12h')).toBe(words.asNeeded)
    expect(scheduleSummary(asNeeded(), '24h')).toBe(words.asNeeded)
  })

  it('adds the end date after a separator, as day and short month', () => {
    const daily2 = scheduleSummary(daily(['08:00', '21:00'], { endDate: '2026-12-07' }), '12h')
    expect(daily2).toBe(`${words.everyDay} · 8:00${NBSP}AM, 9:00${NBSP}PM${until(7, 12)}`)
    const weekly1 = scheduleSummary(weekly([1, 3, 5], ['09:00'], { endDate: '2026-12-25' }), '12h')
    expect(weekly1).toBe(`${dayNames(1, 3, 5)} · 9:00${NBSP}AM${until(25, 12)}`)
    const interval = scheduleSummary(every(8, '06:00', { endDate: '2026-12-07' }), '12h')
    expect(interval).toBe(`${words.everyHoursFrom(8, `6:00${NBSP}AM`)}${until(7, 12)}`)
    expect(scheduleSummary(asNeeded({ endDate: '2026-12-07' }), '12h')).toBe(`${words.asNeeded}${until(7, 12)}`)
  })

  it('adds the year to the end date only when it is not the year the course starts in', () => {
    const intoNextYear = scheduleSummary(daily(['09:00'], { endDate: '2027-01-05' }), '12h')
    expect(intoNextYear).toBe(`${words.everyDay} · 9:00${NBSP}AM${until(5, 1, 2027)}`)
    const sameYear = scheduleSummary(daily(['09:00'], { startDate: '2027-01-02', endDate: '2027-02-10' }), '12h')
    expect(sameYear).toBe(`${words.everyDay} · 9:00${NBSP}AM${until(10, 2)}`)
  })

  it('leaves out the end when there is none', () => {
    expect(scheduleSummary(daily(['09:00']), '12h')).not.toContain(words.until(''))
    expect(scheduleSummary(daily(['09:00']), '12h').split(' · ')).toHaveLength(2)
  })

  it('leaves no stray separator when a schedule has no times', () => {
    expect(scheduleSummary(daily([]), '12h')).toBe(words.everyDay)
    expect(scheduleSummary(daily([], { endDate: '2026-12-07' }), '12h')).toBe(`${words.everyDay}${until(7, 12)}`)
  })

  it('does not change the schedule it is given', () => {
    const schedules = [daily(['21:00', '08:00', '08:00']), weekly([0, 6, 1], ['21:00', '08:00'])]
    for (const schedule of schedules) {
      const before = structuredClone(schedule)
      scheduleSummary(schedule, '12h')
      expect(schedule).toEqual(before)
    }
  })
})

describe('lookLabel', () => {
  it('is null when the med has no look', () => {
    expect(lookLabel(undefined, 'tablet')).toBeNull()
    expect(lookLabel(undefined, 'ml')).toBeNull()
  })

  it('starts with the color name, capitalised, for every color, shape and unit', () => {
    for (const color of COLORS) {
      for (const shape of SHAPES) {
        for (const unit of UNITS) {
          const label = lookLabel({ shape, color }, unit)
          expect(label, `${color} ${shape} ${unit}`).toMatch(new RegExp(`^${capitalised(color)} \\S`))
        }
      }
    }
  })

  it('names the shape and the unit, singular, after round and oval: "White oval tablet"', () => {
    for (const shape of ['round', 'oval'] as const) {
      for (const unit of UNITS) {
        const label = lookLabel({ shape, color: 'white' }, unit)
        expect(label, `${shape} ${unit}`).toBe(`${words.colors.white} ${shape} ${one(unit)}`)
      }
    }
  })

  it('names just the unit, singular, for the shape other: "White tablet"', () => {
    for (const unit of UNITS) {
      expect(lookLabel({ shape: 'other', color: 'white' }, unit), unit).toBe(`${words.colors.white} ${one(unit)}`)
    }
  })

  it('names just the shape after capsule, liquid, injection and inhaler, whatever the unit', () => {
    for (const shape of ['capsule', 'liquid', 'injection', 'inhaler'] as const) {
      for (const unit of UNITS) {
        expect(lookLabel({ shape, color: 'yellow' }, unit), `${shape} ${unit}`).toBe(`${words.colors.yellow} ${shape}`)
      }
    }
  })

  it('never says capsule or injection twice', () => {
    const capsule = lookLabel({ shape: 'capsule', color: 'pink' }, 'capsule')
    expect(capsule).toBe(`${words.colors.pink} ${one('capsule')}`)
    const injection = lookLabel({ shape: 'injection', color: 'blue' }, 'injection')
    expect(injection).toBe(`${words.colors.blue} ${one('injection')}`)
  })

  it('uses the singular unit, even for an amount of many', () => {
    expect(lookLabel({ shape: 'round', color: 'brown' }, 'patch')).toBe(`${words.colors.brown} round ${one('patch')}`)
    expect(lookLabel({ shape: 'other', color: 'green' }, 'sachet')).toBe(`${words.colors.green} ${one('sachet')}`)
  })
})

describe('the words behind the formats', () => {
  it('has every unit, with a plural built on the singular and ml left alone', () => {
    for (const unit of UNITS) {
      expect(one(unit), `${unit} singular`).toBe(unit)
      const plural = unit === 'ml' ? unit : unit === 'patch' ? `${unit}es` : `${unit}s`
      expect(many(unit), `${unit} plural`).toBe(plural)
    }
  })

  it('has every color as its name with a capital letter', () => {
    for (const color of COLORS) expect(words.colors[color]).toBe(capitalised(color))
  })

  it('has the weekday names with Sunday first and the month names with January first', () => {
    const name = (options: Intl.DateTimeFormatOptions, ms: number) =>
      new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' }).format(ms)
    const sunday = Date.UTC(2026, 11, 6) // 6 Dec 2026
    for (let day = 0; day < 7; day++) {
      expect(words.weekdays[day], `weekday ${day}`).toBe(name({ weekday: 'long' }, sunday + day * 86_400_000))
    }
    for (let month = 0; month < 12; month++) {
      expect(words.months[month], `month ${month + 1}`).toBe(name({ month: 'long' }, Date.UTC(2026, month, 15)))
    }
    expect(words.weekdays).toHaveLength(7)
    expect(words.months).toHaveLength(12)
  })

  it('has short names that begin the long ones, three letters each', () => {
    words.weekdaysShort.forEach((short, day) => {
      expect(words.weekdays[day].startsWith(short), short).toBe(true)
      expect(short).toHaveLength(3)
    })
    words.monthsShort.forEach((short, month) => {
      expect(words.months[month].startsWith(short), short).toBe(true)
      expect(short).toHaveLength(3)
    })
    expect(words.weekdaysShort).toHaveLength(7)
    expect(words.monthsShort).toHaveLength(12)
  })
})
