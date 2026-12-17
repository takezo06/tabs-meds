import type { LocalDate, LocalTime } from './rules'

/**
 * Time zone primitives for the schedule logic (DESIGN.md 6.2). Zone conversion
 * goes through `Intl.DateTimeFormat` only, with one formatter built per zone and
 * reused, because the minute sweep runs inside a 10 ms CPU budget.
 *
 * Dates are "YYYY-MM-DD" and times "HH:MM" as defined in rules.ts. These
 * functions trust their input: validate it first (rules validation does).
 */

export const MINUTE_MS = 60_000
export const DAY_MS = 86_400_000

function createFormatter(tz: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  })
}

/**
 * One formatter per zone, keyed by the lower-cased ID because Intl matches zone
 * IDs without regard to case, so every spelling of a zone shares one entry and
 * the map holds at most one entry per zone Intl knows. A formatter costs about
 * 27 KB, which is why validation (`canonicalTimeZone`) uses throwaway formatters
 * and never writes here: it runs on client input.
 */
const formatters = new Map<string, Intl.DateTimeFormat>()

/**
 * The cached formatter for `tz`. Throws RangeError for an unknown zone. The
 * constructor runs before the map is written, so a bad zone is never stored.
 */
function formatterFor(tz: string): Intl.DateTimeFormat {
  const key = tz.toLowerCase()
  let formatter = formatters.get(key)
  if (formatter === undefined) {
    formatter = createFormatter(tz)
    formatters.set(key, formatter)
  }
  return formatter
}

/** `Date.UTC` that does not map years 0 to 99 onto 1900 to 1999. */
function utcMs(year: number, month: number, day: number, hour = 0, minute = 0, second = 0): number {
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  date.setUTCHours(hour, minute, second, 0)
  return date.getTime()
}

/** The zone's wall clock at `instantMs`, read as if it were UTC (unix ms). */
function wallClockMs(instantMs: number, tz: string): number {
  let year = 0
  let month = 0
  let day = 0
  let hour = 0
  let minute = 0
  let second = 0
  for (const part of formatterFor(tz).formatToParts(instantMs)) {
    switch (part.type) {
      case 'year':
        year = Number(part.value)
        break
      case 'month':
        month = Number(part.value)
        break
      case 'day':
        day = Number(part.value)
        break
      case 'hour':
        hour = Number(part.value)
        break
      case 'minute':
        minute = Number(part.value)
        break
      case 'second':
        second = Number(part.value)
        break
    }
  }
  return utcMs(year, month, day, hour, minute, second)
}

/** The zone's UTC offset in ms at `instantMs`: wall clock minus instant. */
function offsetAt(instantMs: number, tz: string): number {
  return wallClockMs(instantMs, tz) - Math.floor(instantMs / 1000) * 1000
}

/**
 * The canonical spelling of an IANA time zone ID, or null if `tz` is not one.
 * This is the validator for client input and the name to store: it fixes letter
 * case (`asia/manila` -> `Asia/Manila`) and accepts aliases such as `EST` or
 * `Asia/Kolkata`. It does not demand that the canonical name equal the input,
 * since engines disagree on canonical names (V8 maps Asia/Kolkata to
 * Asia/Calcutta, Firefox clients send Asia/Kolkata).
 *
 * Fixed-offset IDs such as `+08:00` are rejected: they are not IANA names, never
 * follow DST and no browser sends them. Every IANA ID starts with a letter.
 * Uses a throwaway formatter, so nothing from `tz` is retained.
 */
export function canonicalTimeZone(tz: unknown): string | null {
  // `timeZone: undefined` means the host zone, so non-strings must not reach Intl.
  if (typeof tz !== 'string' || !/^[A-Za-z]/.test(tz)) return null
  try {
    return createFormatter(tz).resolvedOptions().timeZone
  } catch {
    return null
  }
}

export function isValidTimeZone(tz: string): boolean {
  return canonicalTimeZone(tz) !== null
}

/** Date, time and weekday (0 = Sunday) of `instantMs` on the wall clock of `tz`. */
export function zonedParts(
  instantMs: number,
  tz: string,
): { date: LocalDate; time: LocalTime; weekday: number } {
  const wall = new Date(wallClockMs(instantMs, tz))
  const iso = wall.toISOString() // YYYY-MM-DDTHH:MM:SS.sssZ
  return { date: iso.slice(0, 10), time: iso.slice(11, 16), weekday: wall.getUTCDay() }
}

/**
 * The instant (unix ms) at which the wall clock of `tz` reads `date` `time`.
 *
 * A time that does not exist (spring-forward gap) moves to the first minute at
 * or after it, which is the moment the clock jumps. A time that happens twice
 * (fall-back) resolves to its first occurrence.
 */
export function localToUtc(date: LocalDate, time: LocalTime, tz: string): number {
  const guess = utcMs(
    Number(date.slice(0, 4)),
    Number(date.slice(5, 7)),
    Number(date.slice(8, 10)),
    Number(time.slice(0, 2)),
    Number(time.slice(3, 5)),
  )

  // The wanted instant is `guess` minus the offset in force then. Offsets a day
  // either side bracket any transition near it (they are equal when there is none).
  const before = offsetAt(guess - DAY_MS, tz)
  const after = offsetAt(guess + DAY_MS, tz)
  if (before === after) return guess - before

  // A candidate is real only if the zone is still on that offset at that instant.
  // The larger offset gives the earlier instant, which is the first occurrence.
  const bigger = Math.max(before, after)
  const smaller = Math.min(before, after)
  const early = guess - bigger
  if (offsetAt(early, tz) === bigger) return early
  const late = guess - smaller
  if (offsetAt(late, tz) === smaller) return late

  // Neither is real: the wall time falls in a gap. The clock reads earlier than
  // `guess` at `early` and later at `late`; find the first minute at or after it.
  let low = Math.floor(early / MINUTE_MS)
  let high = Math.ceil(late / MINUTE_MS)
  while (high - low > 1) {
    const mid = Math.floor((low + high) / 2)
    if (wallClockMs(mid * MINUTE_MS, tz) >= guess) high = mid
    else low = mid
  }
  return high * MINUTE_MS
}

/** `date` shifted by a whole number of days, which may be negative. */
export function addDays(date: LocalDate, days: number): LocalDate {
  const ms = utcMs(Number(date.slice(0, 4)), Number(date.slice(5, 7)), Number(date.slice(8, 10)))
  return new Date(ms + days * DAY_MS).toISOString().slice(0, 10)
}

/** Weekday of a calendar date, 0 = Sunday. */
export function weekdayOf(date: LocalDate): number {
  const ms = utcMs(Number(date.slice(0, 4)), Number(date.slice(5, 7)), Number(date.slice(8, 10)))
  return new Date(ms).getUTCDay()
}
