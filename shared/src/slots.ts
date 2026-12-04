import type { LocalDate, LocalTime, TimeRule } from './rules'
import { weekdayOf } from './time'

const MINUTES_PER_DAY = 24 * 60

/**
 * The local times at which `rule` fires on `date`, sorted ascending and without
 * duplicates; `[]` when `date` is before `startDate`, after `endDate` (inclusive)
 * or on a weekday the rule skips (DESIGN.md 6.2).
 *
 * Interval rules restart at `startTime` every day: the slots are `startTime + k *
 * everyHours` for k >= 0 while they stay within the same day.
 *
 * `rule` must already be valid (validateRules). Dates compare as strings, which
 * sorts correctly for "YYYY-MM-DD". Called per rule per scanned date by the
 * sweep, so it builds no Date objects for times.
 */
export function slotsOnDate(rule: TimeRule, date: LocalDate): LocalTime[] {
  if (date < rule.startDate) return []
  if (rule.endDate !== undefined && date > rule.endDate) return []
  switch (rule.kind) {
    case 'daily':
      return sortedUnique(rule.times)
    case 'weekdays':
      return rule.days.includes(weekdayOf(date)) ? sortedUnique(rule.times) : []
    case 'interval':
      return intervalSlots(rule.startTime, rule.everyHours)
  }
}

/** "HH:MM" is zero-padded, so string order is chronological order. */
function sortedUnique(times: readonly LocalTime[]): LocalTime[] {
  const sorted = times.slice().sort()
  let length = 0
  for (const time of sorted) {
    if (length === 0 || time !== sorted[length - 1]) sorted[length++] = time
  }
  sorted.length = length
  return sorted
}

function intervalSlots(startTime: LocalTime, everyHours: number): LocalTime[] {
  const step = everyHours * 60
  // Valid rules never get here with a step that cannot advance; do not hang if one does.
  if (!(step > 0)) return []
  const start = Number(startTime.slice(0, 2)) * 60 + Number(startTime.slice(3, 5))
  const slots: LocalTime[] = []
  for (let minute = start; minute < MINUTES_PER_DAY; minute += step) {
    slots.push(`${pad2(Math.floor(minute / 60))}:${pad2(minute % 60)}`)
  }
  return slots
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n)
}
