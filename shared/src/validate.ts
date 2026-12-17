import { LIMITS } from './rules'
import type { TimeRule } from './rules'

export type ValidateRulesResult = { ok: true; rules: TimeRule[] } | { ok: false; message: string }

const DAYS_IN_WEEK = 7
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/

const DAILY_KEYS = ['kind', 'times', 'startDate', 'endDate']
const WEEKDAYS_KEYS = ['kind', 'days', 'times', 'startDate', 'endDate']
const INTERVAL_KEYS = ['kind', 'everyHours', 'startTime', 'startDate', 'endDate']

/**
 * Checks a client's rule list (DESIGN.md 6.2, 6.3, 6.7) and returns a clean copy
 * that holds only the known fields of each kind.
 *
 * Messages name where the problem is (`rules[3].times[0] must be HH:MM`) and
 * never repeat anything from the input: no values, no field names, no kinds. A
 * rule can sit beside a med name in a buggy client, and messages end up in logs
 * and responses. An empty list is valid (nothing scheduled). Duplicate times and
 * days are accepted, since slotsOnDate removes them; the times limit counts them.
 */
export function validateRules(input: unknown): ValidateRulesResult {
  if (!Array.isArray(input)) return fail('rules must be an array')
  if (input.length > LIMITS.maxRules) return fail(`rules must have at most ${LIMITS.maxRules} entries`)
  const rules: TimeRule[] = []
  for (let i = 0; i < input.length; i++) {
    const rule = checkRule(input[i], `rules[${i}]`)
    if (typeof rule === 'string') return fail(rule)
    rules.push(rule)
  }
  return { ok: true, rules }
}

function fail(message: string): { ok: false; message: string } {
  return { ok: false, message }
}

/** The clean rule, or the error message. */
function checkRule(value: unknown, path: string): TimeRule | string {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return `${path} must be an object`
  const rule = value as Record<string, unknown>

  let allowed: string[]
  switch (rule.kind) {
    case 'daily':
      allowed = DAILY_KEYS
      break
    case 'weekdays':
      allowed = WEEKDAYS_KEYS
      break
    case 'interval':
      allowed = INTERVAL_KEYS
      break
    default:
      return `${path}.kind must be daily, weekdays or interval`
  }
  // Names of unknown fields are not repeated: a med name could be one.
  for (const key of Object.keys(rule)) {
    if (!allowed.includes(key)) return `${path} has a field that is not allowed`
  }

  const error = checkDate(rule.startDate, `${path}.startDate`) ?? checkEndDate(rule, path) ?? checkKindFields(rule, path)
  if (error !== null) return error

  const endDate = rule.endDate === undefined ? {} : { endDate: rule.endDate as string }
  switch (rule.kind) {
    case 'daily':
      return { kind: 'daily', times: (rule.times as string[]).slice(), startDate: rule.startDate as string, ...endDate }
    case 'weekdays':
      return {
        kind: 'weekdays',
        days: (rule.days as number[]).slice(),
        times: (rule.times as string[]).slice(),
        startDate: rule.startDate as string,
        ...endDate,
      }
    default:
      return {
        kind: 'interval',
        everyHours: rule.everyHours as number,
        startTime: rule.startTime as string,
        startDate: rule.startDate as string,
        ...endDate,
      }
  }
}

/** The fields that differ by kind. `rule.kind` has already been checked. */
function checkKindFields(rule: Record<string, unknown>, path: string): string | null {
  switch (rule.kind) {
    case 'interval':
      return checkEveryHours(rule.everyHours, `${path}.everyHours`) ?? checkTime(rule.startTime, `${path}.startTime`)
    case 'weekdays':
      return checkDays(rule.days, `${path}.days`) ?? checkTimes(rule.times, `${path}.times`)
    default:
      return checkTimes(rule.times, `${path}.times`)
  }
}

function checkTimes(value: unknown, path: string): string | null {
  if (!Array.isArray(value)) return `${path} must be an array of HH:MM times`
  if (value.length < 1 || value.length > LIMITS.maxTimesPerRule) {
    return `${path} must have 1 to ${LIMITS.maxTimesPerRule} entries`
  }
  for (let i = 0; i < value.length; i++) {
    const error = checkTime(value[i], `${path}[${i}]`)
    if (error !== null) return error
  }
  return null
}

/** Whether `value` is a time of day as "HH:MM", 00:00 to 23:59. */
export function isLocalTime(value: unknown): value is string {
  return typeof value === 'string' && TIME.test(value)
}

function checkTime(value: unknown, path: string): string | null {
  return isLocalTime(value) ? null : `${path} must be HH:MM`
}

/** At most one entry per weekday: the sweep tests every entry on every scanned date. */
function checkDays(value: unknown, path: string): string | null {
  if (!Array.isArray(value)) return `${path} must be an array of weekday numbers`
  if (value.length < 1 || value.length > DAYS_IN_WEEK) return `${path} must have 1 to ${DAYS_IN_WEEK} entries`
  for (let i = 0; i < value.length; i++) {
    const day: unknown = value[i]
    if (typeof day !== 'number' || !Number.isInteger(day) || day < 0 || day > DAYS_IN_WEEK - 1) {
      return `${path}[${i}] must be an integer from 0 to ${DAYS_IN_WEEK - 1}`
    }
  }
  return null
}

function checkEveryHours(value: unknown, path: string): string | null {
  const valid =
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= LIMITS.minEveryHours &&
    value <= LIMITS.maxEveryHours
  return valid ? null : `${path} must be an integer from ${LIMITS.minEveryHours} to ${LIMITS.maxEveryHours}`
}

function checkDate(value: unknown, path: string): string | null {
  return typeof value === 'string' && isCalendarDate(value) ? null : `${path} must be a calendar date as YYYY-MM-DD`
}

/** `endDate` is optional, and inclusive, so it may equal `startDate`. `startDate` has been checked. */
function checkEndDate(rule: Record<string, unknown>, path: string): string | null {
  const endDate = rule.endDate
  if (endDate === undefined) return null
  const error = checkDate(endDate, `${path}.endDate`)
  if (error !== null) return error
  // both are valid YYYY-MM-DD strings, which compare correctly as text
  return (endDate as string) < (rule.startDate as string) ? `${path}.endDate must not be before startDate` : null
}

export function isCalendarDate(value: string): boolean {
  const match = DATE.exec(value)
  if (match === null) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1) return false
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const daysInMonth = month === 2 ? (leap ? 29 : 28) : month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31
  return day <= daysInMonth
}
