import { addDays, weekdayOf } from '@tabs-meds/shared'
import { copy } from '../copy'
import type { LocalDate, LocalTime, Med, MedSchedule, Schedule, Settings, Unit } from '../domain/types'

/**
 * How amounts, times, days, schedules and pill looks read on screen. Pure: no clock, no DOM.
 * Every word comes from `copy.format`, except AM and PM, which Intl writes. What is left here
 * is digits, signs and punctuation. The spaces between words are plain spaces; the space inside
 * a time is a no-break space, so a time never splits across lines (see NBSP).
 *
 * Dates ("YYYY-MM-DD") and times ("HH:MM") must be well formed, as in the shared package.
 */

type TimeFormat = Settings['timeFormat']

/** Between the parts of a schedule summary: "Every day · 8:00 AM". */
const SEPARATOR = ' · '

/** Weekday numbers (0 = Sunday) in the order the app lists them: Monday first. */
const MONDAY_FIRST = [1, 2, 3, 4, 5, 6, 0] as const

/** The sign for one half, so that 1.5 reads "1½". */
const HALF = '½'

/**
 * An amount with its unit: "1 tablet", "2 tablets", "½ tablet", "1½ tablets", "5 ml".
 * The unit is singular up to and including 1 and plural above it. Amounts are multiples
 * of ½; anything else prints as a plain decimal ("0.3 tablet").
 */
export function formatAmount(amount: number, unit: Unit): string {
  const name = copy.format.units[unit]
  return `${quantity(amount)} ${amount > 1 ? name.other : name.one}`
}

/** 2 is "2", 1.5 is "1½" and 0.5 is "½". */
function quantity(amount: number): string {
  const whole = Math.floor(amount)
  if (amount > 0 && amount - whole === 0.5) return whole === 0 ? HALF : `${whole}${HALF}`
  return String(amount)
}

/**
 * The no-break space, U+00A0. It joins the digits of a time to AM or PM ("8:00" + NBSP + "AM"), so a time
 * never splits across two lines. A screen cannot always stop that with `white-space: nowrap`: a time inside
 * a plain string (a sheet title, a toast, a banner) has no element of its own to style. Built from its code
 * point, never typed as an escape or pasted: file tools can turn those into an invisible raw character.
 */
const NBSP = String.fromCharCode(0xa0)

/**
 * Every space Intl may put inside a formatted time: a plain space, U+202F (the narrow no-break space that
 * some engines put before AM or PM) and U+00A0. Each one becomes one NBSP, so a time reads the same on
 * every engine and a line can only break at the plain spaces between words. The 24-hour style has none.
 */
const TIME_SPACES = new RegExp(`[ ${String.fromCharCode(0x202f)}${NBSP}]`, 'g')

/** One formatter for each zone and style: building one is slow, and a list of doses formats many times. */
const formatters = new Map<string, Intl.DateTimeFormat>()

function timeFormatter(tz: string, pref: TimeFormat): Intl.DateTimeFormat {
  // A stored setting can be damaged (an old or hand-edited backup): anything but the two
  // fixed styles reads as the device style, so no time display ever throws.
  const style: TimeFormat = pref === '12h' || pref === '24h' ? pref : 'device'
  const key = `${style}|${tz}`
  let formatter = formatters.get(key)
  if (formatter === undefined) {
    formatter = createTimeFormatter(tz, style)
    formatters.set(key, formatter)
  }
  return formatter
}

/**
 * 12-hour and 24-hour always read the same, in en-US. The device setting follows the device's own
 * locale, and so does any other value (a damaged setting): this never returns undefined.
 */
function createTimeFormatter(timeZone: string, pref: TimeFormat): Intl.DateTimeFormat {
  switch (pref) {
    case '12h':
      return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone })
    case '24h':
      return new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone })
    case 'device':
    default:
      return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZone })
  }
}

/**
 * The time of day at the instant `ms` in zone `tz` (an IANA name): "9:00 PM" or "21:00". The space
 * before AM or PM, and any other space inside a time, is a no-break space (see NBSP).
 * A zone name Intl does not know throws a RangeError, as Intl does.
 */
export function formatTime(ms: number, tz: string, pref: TimeFormat): string {
  return timeFormatter(tz, pref).format(ms).replace(TIME_SPACES, NBSP)
}

/**
 * A wall time such as "21:00" for form fields and summaries: "9:00 PM" or "21:00", with the same
 * no-break space as `formatTime`. It is no instant, so no zone may move it. It is formatted as a
 * time of day in UTC.
 */
export function formatLocalTime(t: LocalTime, pref: TimeFormat): string {
  return formatTime(Date.UTC(1970, 0, 1, Number(t.slice(0, 2)), Number(t.slice(3, 5))), 'UTC', pref)
}

/**
 * Today, Yesterday, or the date in full: "Friday, 4 December", or "Friday, 5 December 2025" in another year.
 * The full form is `formatFullDate`: use it to show the date of today or yesterday itself.
 */
export function formatDay(date: LocalDate, todayDate: LocalDate): string {
  if (date === todayDate) return copy.format.today
  if (date === addDays(todayDate, -1)) return copy.format.yesterday
  return formatFullDate(date, todayDate)
}

/**
 * A date in full, always: "Saturday, 5 December", for today as for any other day. The year follows
 * ("Friday, 5 December 2025") when the date is not in the year of `todayDate`. Built from parts: engines
 * disagree on the commas of a full date. Where `formatDay` would say "Today", this says the date.
 */
export function formatFullDate(date: LocalDate, todayDate: LocalDate): string {
  return `${copy.format.weekdays[weekdayOf(date)]}, ${dayAndMonth(date, copy.format.months, todayDate)}`
}

/**
 * A date in short form, always, with no weekday: "9 Dec". The year follows ("9 Dec 2025") when the date
 * is not in the year of `todayDate`. For text such as "from 9 Dec", where `formatDay` would say "from Today".
 */
export function formatShortDate(date: LocalDate, todayDate: LocalDate): string {
  return dayAndMonth(date, copy.format.monthsShort, todayDate)
}

/** "4 December", with the year after it ("4 December 2025") when it is not the year of `sameYearAs`. */
function dayAndMonth(date: LocalDate, months: readonly string[], sameYearAs: LocalDate): string {
  const text = `${Number(date.slice(8, 10))} ${months[Number(date.slice(5, 7)) - 1]}`
  return date.slice(0, 4) === sameYearAs.slice(0, 4) ? text : `${text} ${date.slice(0, 4)}`
}

/**
 * How a med is taken, in one line: "Every day · 8:00 AM, 9:00 PM", "Mon, Wed, Fri · 9:00 AM",
 * "Every 8 hours from 6:00 AM" or "As needed", then " · until 7 Dec" when the course ends.
 * Times come sorted and once each, and each is one unbreakable piece: the words around it are joined by
 * plain spaces, the space inside a time is a no-break space. A weekdays schedule with all seven days is
 * "Every day". The end date shows its year ("until 5 Jan 2027") only when that is not the year the
 * course starts in.
 */
export function scheduleSummary(s: MedSchedule, pref: TimeFormat): string {
  const parts = summaryHead(s.schedule, pref)
  if (s.endDate !== undefined) {
    parts.push(copy.format.until(dayAndMonth(s.endDate, copy.format.monthsShort, s.startDate)))
  }
  return parts.filter((part) => part !== '').join(SEPARATOR) // a schedule with no times leaves no stray separator
}

function summaryHead(schedule: Schedule, pref: TimeFormat): string[] {
  switch (schedule.kind) {
    case 'daily':
      return [copy.format.everyDay, timeList(schedule.times, pref)]
    case 'weekdays':
      return [dayList(schedule.days), timeList(schedule.times, pref)]
    case 'interval':
      return [copy.format.everyHoursFrom(schedule.everyHours, formatLocalTime(schedule.startTime, pref))]
    case 'asNeeded':
      return [copy.format.asNeeded]
  }
}

/** "8:00 AM, 9:00 PM": earliest first, each time once. "HH:MM" sorts as text. */
function timeList(times: readonly LocalTime[], pref: TimeFormat): string {
  return Array.from(new Set(times))
    .sort()
    .map((time) => formatLocalTime(time, pref))
    .join(', ')
}

/** "Mon, Wed, Fri", or Every day when all seven are there. */
function dayList(days: readonly number[]): string {
  const chosen = MONDAY_FIRST.filter((day) => days.includes(day))
  if (chosen.length === MONDAY_FIRST.length) return copy.format.everyDay
  return chosen.map((day) => copy.format.weekdaysShort[day]).join(', ')
}

/**
 * What a med looks like, for the label of its icon: "White oval tablet", "Yellow capsule".
 * The color comes first. Null when the med has no look.
 */
export function lookLabel(look: Med['look'], unit: Unit): string | null {
  if (look === undefined) return null
  const phrase: (color: string, unitName: string) => string = copy.format.look[look.shape]
  return phrase(copy.format.colors[look.color], copy.format.units[unit].one)
}

/** The Time format setting as a time field's hour cycle: the phone's own for 'device'. */
export function hourCycleOf(pref: Settings['timeFormat']): 12 | 24 | undefined {
  return pref === '12h' ? 12 : pref === '24h' ? 24 : undefined
}
