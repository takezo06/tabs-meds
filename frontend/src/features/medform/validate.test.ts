import { LIMITS, scheduleToRule, validateRules } from '@tabs-meds/shared'
import { describe, expect, it } from 'vitest'
import { copy } from '../../copy'
import type { MedInput } from '../../data/meds'
import { validateMedInput } from './validate'

const errors = copy.meds.errors
/** The year on the phone when the form is checked: dates may run from 2000 to 5 years ahead. */
const THIS_YEAR = 2026

/** A daily Metformin from 2026-12-11 at 08:00: valid as it is. */
function input(overrides: Partial<MedInput> = {}): Partial<MedInput> {
  return {
    name: 'Metformin',
    amount: 1,
    unit: 'tablet',
    schedule: { kind: 'daily', times: ['08:00'] },
    startDate: '2026-12-11',
    ...overrides,
  }
}

/** The errors of an input that must fail. */
function errorsOf(i: Partial<MedInput>, thisYear = THIS_YEAR) {
  const result = validateMedInput(i, thisYear)
  if (result.ok) throw new Error(`expected errors, got ${JSON.stringify(result.input)}`)
  return result.errors
}

/** Every valid input of this file, checked again at the end against the server's own rules. */
const validInputs: Partial<MedInput>[] = [
  input(),
  input({ name: '  Losartan  ', amount: 0.5, unit: 'ml', note: '  after breakfast ' }),
  input({ amount: 2.5, look: { shape: 'oval', color: 'white' } }),
  input({ schedule: { kind: 'daily', times: ['20:00', '08:00', '20:00'] } }),
  input({ schedule: { kind: 'daily', times: Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:00`) } }),
  input({ schedule: { kind: 'weekdays', days: [5, 1, 3, 1], times: ['09:00'] } }),
  input({ schedule: { kind: 'weekdays', days: [0, 1, 2, 3, 4, 5, 6], times: ['21:30'] } }),
  input({ schedule: { kind: 'interval', everyHours: 1, startTime: '00:00' } }),
  input({ schedule: { kind: 'interval', everyHours: 8, startTime: '06:00' } }),
  input({ schedule: { kind: 'interval', everyHours: 24, startTime: '23:59' } }),
  input({ schedule: { kind: 'asNeeded' } }),
  input({ endDate: '2026-12-11' }),
  input({ endDate: '2027-02-28', schedule: { kind: 'weekdays', days: [1], times: ['08:00'] } }),
  input({ startDate: '2028-02-29', endDate: '2028-03-01', schedule: { kind: 'interval', everyHours: 6, startTime: '08:00' } }),
]

describe('validateMedInput', () => {
  it('accepts a valid input and gives it back tidy: trimmed words, sorted times and days without repeats', () => {
    expect(validateMedInput(input({ name: '  Metformin ', note: ' after breakfast  ' }), THIS_YEAR)).toEqual({
      ok: true,
      input: {
        name: 'Metformin',
        amount: 1,
        unit: 'tablet',
        note: 'after breakfast',
        schedule: { kind: 'daily', times: ['08:00'] },
        startDate: '2026-12-11',
      },
    })
    const tidy = validateMedInput(input({ schedule: { kind: 'weekdays', days: [5, 1, 3, 1], times: ['20:00', '08:00', '20:00'] } }), THIS_YEAR)
    expect(tidy.ok && tidy.input.schedule).toEqual({ kind: 'weekdays', days: [1, 3, 5], times: ['08:00', '20:00'] })
  })

  it('leaves out an empty note, and keeps a look and an end date', () => {
    const result = validateMedInput(input({ note: '   ', look: { shape: 'capsule', color: 'yellow' }, endDate: '2026-12-20' }), THIS_YEAR)
    expect(result).toEqual({
      ok: true,
      input: {
        name: 'Metformin',
        amount: 1,
        unit: 'tablet',
        look: { shape: 'capsule', color: 'yellow' },
        schedule: { kind: 'daily', times: ['08:00'] },
        startDate: '2026-12-11',
        endDate: '2026-12-20',
      },
    })
    expect(result.ok && 'note' in result.input).toBe(false)
  })

  it('needs a name: empty or only spaces is an error in words', () => {
    expect(errorsOf(input({ name: '' }))).toEqual({ name: errors.name })
    expect(errorsOf(input({ name: '   ' }))).toEqual({ name: errors.name })
    expect(errorsOf(input({ name: undefined }))).toEqual({ name: errors.name })
  })

  it('accepts amounts from ½ to 100 in halves', () => {
    for (const amount of [0.5, 1, 1.5, 99.5, 100]) {
      expect(validateMedInput(input({ amount }), THIS_YEAR).ok, String(amount)).toBe(true)
    }
  })

  it('needs an amount from ½ to 100, in halves', () => {
    for (const amount of [0, 0.25, -1, 1.3, 100.5, 101, Number.NaN, undefined]) {
      expect(errorsOf(input({ amount }))).toEqual({ amount: errors.amount })
    }
  })

  it('needs one of the units', () => {
    expect(errorsOf(input({ unit: undefined }))).toEqual({ unit: errors.unit })
    expect(errorsOf(input({ unit: 'spoon' as MedInput['unit'] }))).toEqual({ unit: errors.unit })
  })

  it('needs a schedule', () => {
    expect(errorsOf(input({ schedule: undefined }))).toEqual({ schedule: errors.schedule })
  })

  it('needs at least one time for a daily or some-days med', () => {
    expect(errorsOf(input({ schedule: { kind: 'daily', times: [] } }))).toEqual({ times: errors.noTimes })
    expect(errorsOf(input({ schedule: { kind: 'weekdays', days: [1], times: [] } }))).toEqual({ times: errors.noTimes })
  })

  it('needs every time filled in as HH:MM', () => {
    for (const time of ['', '8:00', '24:00', '08:60', 'noon']) {
      expect(errorsOf(input({ schedule: { kind: 'daily', times: ['08:00', time] } }))).toEqual({ times: errors.badTime })
    }
  })

  it(`allows at most ${LIMITS.maxTimesPerRule} different times`, () => {
    const times = Array.from({ length: 25 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`)
    expect(errorsOf(input({ schedule: { kind: 'daily', times } }))).toEqual({ times: errors.tooManyTimes(LIMITS.maxTimesPerRule) })
  })

  it('needs at least one day for a some-days med, each a weekday number', () => {
    expect(errorsOf(input({ schedule: { kind: 'weekdays', days: [], times: ['08:00'] } }))).toEqual({ schedule: errors.days })
    expect(errorsOf(input({ schedule: { kind: 'weekdays', days: [7], times: ['08:00'] } }))).toEqual({ schedule: errors.days })
    expect(errorsOf(input({ schedule: { kind: 'weekdays', days: [1.5], times: ['08:00'] } }))).toEqual({ schedule: errors.days })
  })

  it('needs every-few-hours to be a whole number of hours from 1 to 24', () => {
    for (const everyHours of [0, 2.5, 25, -8, Number.NaN]) {
      expect(errorsOf(input({ schedule: { kind: 'interval', everyHours, startTime: '08:00' } }))).toEqual({
        schedule: errors.everyHours,
      })
    }
  })

  it('needs the first dose time of an every-few-hours med', () => {
    expect(errorsOf(input({ schedule: { kind: 'interval', everyHours: 8, startTime: '' } }))).toEqual({ times: errors.startTime })
  })

  it('needs a real start date', () => {
    for (const startDate of ['', '2026-02-30', '2026-13-01', '11/12/2026', undefined]) {
      expect(errorsOf(input({ startDate }))).toEqual({ startDate: errors.startDate })
    }
  })

  it('knows leap years as the server does: 29 February in 2000 and 2028, never in 2100 or 2027', () => {
    expect(validateMedInput(input({ startDate: '2000-02-29' }), THIS_YEAR).ok).toBe(true)
    expect(validateMedInput(input({ startDate: '2028-02-29' }), THIS_YEAR).ok).toBe(true)
    expect(errorsOf(input({ startDate: '2027-02-29' }))).toEqual({ startDate: errors.startDate })
    expect(errorsOf(input({ startDate: '2026-04-31' }))).toEqual({ startDate: errors.startDate })
    expect(validateMedInput(input({ startDate: '2026-12-31' }), 2100).ok).toBe(true)
    expect(errorsOf(input({ startDate: '2100-02-29', endDate: undefined }), 2100)).toEqual({ startDate: errors.startDate })
  })

  it('needs the years of the dates to be from 2000 to 5 years from now, so a half-typed year is caught', () => {
    for (const startDate of ['0202-12-11', '0026-12-11', '1999-12-31', '2032-01-01']) {
      expect(errorsOf(input({ startDate })), startDate).toEqual({ startDate: errors.year })
    }
    expect(validateMedInput(input({ startDate: '2000-01-01' }), THIS_YEAR).ok).toBe(true)
    expect(validateMedInput(input({ startDate: '2031-12-31' }), THIS_YEAR).ok).toBe(true)
    expect(errorsOf(input({ endDate: '2032-01-01' }))).toEqual({ endDate: errors.year })
    expect(errorsOf(input({ endDate: '0202-12-31' }))).toEqual({ endDate: errors.year })
    expect(validateMedInput(input({ endDate: '2031-12-31' }), THIS_YEAR).ok).toBe(true)
  })

  it('needs an end date, when there is one, to be real and not before the start', () => {
    expect(errorsOf(input({ endDate: '2026-12-10' }))).toEqual({ endDate: errors.endBeforeStart })
    // "Stop on a date" is on but the date is not filled in: never saved as ''.
    expect(errorsOf(input({ endDate: '' }))).toEqual({ endDate: errors.endDate })
    expect(errorsOf(input({ endDate: '2027-02-29' }))).toEqual({ endDate: errors.endDate })
  })

  it('needs a look, when there is one, to have a known shape and color', () => {
    expect(errorsOf(input({ look: { shape: 'star' as 'round', color: 'white' } }))).toEqual({ look: errors.look })
  })

  it('reports every bad field at once', () => {
    expect(
      errorsOf({ name: ' ', amount: 0, schedule: { kind: 'weekdays', days: [], times: [] }, startDate: '2026-12-11', endDate: '2026-12-01' }),
    ).toEqual({
      name: errors.name,
      amount: errors.amount,
      unit: errors.unit,
      schedule: errors.days,
      times: errors.noTimes,
      endDate: errors.endBeforeStart,
    })
  })

  it('only lets through what the server accepts: every valid input makes a rule validateRules takes', () => {
    for (const candidate of validInputs) {
      const result = validateMedInput(candidate, THIS_YEAR)
      expect(result.ok, JSON.stringify(candidate)).toBe(true)
      if (!result.ok) continue
      const rule = scheduleToRule(result.input)
      if (result.input.schedule.kind === 'asNeeded') {
        expect(rule).toBeNull()
        continue
      }
      expect(validateRules([rule]), JSON.stringify(result.input)).toEqual({ ok: true, rules: [rule] })
    }
  })
})
