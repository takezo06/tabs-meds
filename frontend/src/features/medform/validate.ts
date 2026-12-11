import { LIMITS } from '@tabs-meds/shared'
import { copy } from '../../copy'
import type { MedInput } from '../../data/meds'
import { COLORS, SHAPES, UNITS, type LocalDate, type LocalTime, type Schedule } from '../../domain/types'

/** An error in words for each field that is wrong; `times` covers the times of the schedule. */
export type MedErrors = Partial<Record<keyof MedInput | 'times', string>>

const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const DAYS_IN_WEEK = 7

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
 */
export function validateMedInput(
  i: Partial<MedInput>,
): { ok: true; input: MedInput } | { ok: false; errors: MedErrors } {
  const errors: MedErrors = {}
  const e = copy.meds.errors

  const name = typeof i.name === 'string' ? i.name.trim() : ''
  if (name === '') errors.name = e.name

  const amount = i.amount
  const amountOk = typeof amount === 'number' && amount >= 0.5 && Number.isInteger(amount * 2)
  if (!amountOk) errors.amount = e.amount

  const unit = i.unit
  if (unit === undefined || !UNITS.includes(unit)) errors.unit = e.unit

  const note = typeof i.note === 'string' ? i.note.trim() : ''

  const look = i.look
  if (look !== undefined && !(SHAPES.includes(look.shape) && COLORS.includes(look.color))) errors.look = e.look

  const schedule = checkSchedule(i.schedule, errors)

  const startDate = i.startDate
  const startOk = startDate !== undefined && isCalendarDate(startDate)
  if (!startOk) errors.startDate = e.startDate

  const endDate = i.endDate
  if (endDate !== undefined) {
    if (!isCalendarDate(endDate)) errors.endDate = e.endDate
    else if (startOk && endDate < startDate) errors.endDate = e.endBeforeStart // YYYY-MM-DD compares as text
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

/** "YYYY-MM-DD" that names a day on the calendar (no 30 February). */
function isCalendarDate(value: string): boolean {
  const match = DATE.exec(value)
  if (match === null) return false
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}
