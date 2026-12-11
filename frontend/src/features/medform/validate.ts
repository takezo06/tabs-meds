import { LIMITS } from '@tabs-meds/shared'
import { copy } from '../../copy'
import type { MedInput } from '../../data/meds'
import { COLORS, SHAPES, UNITS, type LocalDate, type LocalTime, type Schedule } from '../../domain/types'

/** An error in words for each field that is wrong; `times` covers the times of the schedule. */
export type MedErrors = Partial<Record<keyof MedInput | 'times', string>>

const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const DAYS_IN_WEEK = 7
/** The most of a med taken at once, in its unit: the stepper stops there too. */
export const MAX_AMOUNT = 100
/** Dates run from this year ... */
const FIRST_YEAR = 2000
/** ... to this many years after the current one: a half-typed year ("0202") is caught. */
const YEARS_AHEAD = 5

/**
 * Checks a med as the form has it and gives it back ready for addMed or updateMed:
 * the name and note trimmed (an empty note left out), times and days sorted without
 * repeats. Otherwise it gives an error in words (copy.meds.errors) for every bad field.
 *
 * A valid result is one the server accepts too: for every schedule but as-needed,
 * validateRules([scheduleToRule(input)]) is ok. So the times are "HH:MM", 1 to
 * LIMITS.maxTimesPerRule of them; the days are weekday numbers (0 = Sunday), at least
 * one; every few hours is a whole number from 1 to 24; and the dates are real dates,
 * the end (when there is one: '' means "Stop on a date" is on with no date) not before the start.
 * Both dates have a year from 2000 to `thisYear` + 5, and the amount is ½ to 100.
 *
 * `thisYear` is the current year on the phone (the caller reads the clock: this stays pure).
 */
export function validateMedInput(
  i: Partial<MedInput>,
  thisYear: number,
): { ok: true; input: MedInput } | { ok: false; errors: MedErrors } {
  const errors: MedErrors = {}
  const e = copy.meds.errors

  const name = typeof i.name === 'string' ? i.name.trim() : ''
  if (name === '') errors.name = e.name

  const amount = i.amount
  const amountOk = typeof amount === 'number' && amount >= 0.5 && amount <= MAX_AMOUNT && Number.isInteger(amount * 2)
  if (!amountOk) errors.amount = e.amount

  const unit = i.unit
  if (unit === undefined || !UNITS.includes(unit)) errors.unit = e.unit

  const note = typeof i.note === 'string' ? i.note.trim() : ''

  const look = i.look
  if (look !== undefined && !(SHAPES.includes(look.shape) && COLORS.includes(look.color))) errors.look = e.look

  const schedule = checkSchedule(i.schedule, errors)

  const years = { first: FIRST_YEAR, last: thisYear + YEARS_AHEAD }
  const startDate = i.startDate
  const startError = startDate === undefined ? e.startDate : dateError(startDate, e.startDate, years)
  if (startError !== null) errors.startDate = startError

  const endDate = i.endDate
  if (endDate !== undefined) {
    const endError = dateError(endDate, e.endDate, years)
    if (endError !== null) errors.endDate = endError
    else if (startError === null && endDate < (startDate as LocalDate)) errors.endDate = e.endBeforeStart // YYYY-MM-DD compares as text
  }

  if (Object.keys(errors).length > 0 || schedule === null || unit === undefined || amount === undefined) {
    return { ok: false, errors }
  }
  const input: MedInput = {
    name,
    amount,
    unit,
    ...(note === '' ? {} : { note }),
    ...(look === undefined ? {} : { look: { shape: look.shape, color: look.color } }),
    schedule,
    startDate: startDate as LocalDate,
    ...(endDate === undefined ? {} : { endDate }),
  }
  return { ok: true, input }
}

/** The schedule, tidied, or null after putting its errors in `errors`. */
function checkSchedule(schedule: Schedule | undefined, errors: MedErrors): Schedule | null {
  const e = copy.meds.errors
  switch (schedule?.kind) {
    case 'daily': {
      const times = checkTimes(schedule.times, errors)
      return times === null ? null : { kind: 'daily', times }
    }
    case 'weekdays': {
      const days = checkDays(schedule.days)
      if (days === null) errors.schedule = e.days
      const times = checkTimes(schedule.times, errors)
      return days === null || times === null ? null : { kind: 'weekdays', days, times }
    }
    case 'interval': {
      const { everyHours, startTime } = schedule
      const hoursOk =
        Number.isInteger(everyHours) && everyHours >= LIMITS.minEveryHours && everyHours <= LIMITS.maxEveryHours
      if (!hoursOk) errors.schedule = e.everyHours
      const timeOk = typeof startTime === 'string' && TIME.test(startTime)
      if (!timeOk) errors.times = e.startTime
      return hoursOk && timeOk ? { kind: 'interval', everyHours, startTime } : null
    }
    case 'asNeeded':
      return { kind: 'asNeeded' }
    default:
      errors.schedule = e.schedule
      return null
  }
}

/** The times sorted without repeats, or null after putting the error in `errors`. */
function checkTimes(times: readonly LocalTime[] | undefined, errors: MedErrors): LocalTime[] | null {
  const e = copy.meds.errors
  if (!Array.isArray(times) || times.length === 0) {
    errors.times = e.noTimes
    return null
  }
  if (!times.every((time) => typeof time === 'string' && TIME.test(time))) {
    errors.times = e.badTime
    return null
  }
  const tidy = Array.from(new Set(times)).sort()
  if (tidy.length > LIMITS.maxTimesPerRule) {
    errors.times = e.tooManyTimes(LIMITS.maxTimesPerRule)
    return null
  }
  return tidy
}

/** The weekday numbers sorted without repeats, or null when there are none or one is not a weekday. */
function checkDays(days: readonly number[] | undefined): number[] | null {
  if (!Array.isArray(days) || days.length === 0) return null
  if (!days.every((day) => Number.isInteger(day) && day >= 0 && day < DAYS_IN_WEEK)) return null
  return Array.from(new Set(days)).sort((a, b) => a - b)
}

/**
 * The error for a date, or null: `notADate` unless it is "YYYY-MM-DD" naming a day on
 * the calendar, then "Check the year." unless its year is in `years`.
 */
function dateError(value: string, notADate: string, years: { first: number; last: number }): string | null {
  const match = DATE.exec(value)
  if (match === null || !isCalendarDate(Number(match[1]), Number(match[2]), Number(match[3]))) return notADate
  const year = Number(match[1])
  return year >= years.first && year <= years.last ? null : copy.meds.errors.year
}

/** Whether the day exists, with the same leap-year arithmetic as the server (shared/src/validate.ts). */
function isCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1) return false
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const daysInMonth = month === 2 ? (leap ? 29 : 28) : month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31
  return day <= daysInMonth
}
