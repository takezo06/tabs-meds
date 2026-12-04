import { describe, expect, it } from 'vitest'
import { validateRules } from '../src/validate'

const ok = { kind: 'daily', times: ['08:00'], startDate: '2026-12-01' }
const weekly = { kind: 'weekdays', days: [1, 3, 5], times: ['09:00'], startDate: '2026-12-01' }
const interval = { kind: 'interval', everyHours: 8, startTime: '06:00', startDate: '2026-12-01' }

/** The error message of a rejected input; fails the test if it was accepted. */
function rejection(input: unknown): string {
  const result = validateRules(input)
  if (result.ok) throw new Error('expected the input to be rejected')
  return result.message
}

describe('validateRules: accepting', () => {
  it('accepts a valid list and returns it unchanged', () => {
    expect(validateRules([ok])).toEqual({ ok: true, rules: [ok] })
  })

  it('accepts all three kinds, with and without endDate', () => {
    const rules = [ok, { ...weekly, endDate: '2027-01-31' }, { ...interval, endDate: '2026-12-01' }]
    expect(validateRules(rules)).toEqual({ ok: true, rules })
  })

  it('accepts an empty list (nothing scheduled)', () => {
    expect(validateRules([])).toEqual({ ok: true, rules: [] })
  })

  it('accepts the limits exactly', () => {
    const times24 = Array.from({ length: 24 }, (_, i) => `${String(i).padStart(2, '0')}:59`)
    expect(validateRules([{ ...ok, times: times24 }]).ok).toBe(true)
    expect(validateRules(Array.from({ length: 50 }, () => ok)).ok).toBe(true)
    expect(validateRules([{ ...ok, times: ['00:00', '23:59'] }]).ok).toBe(true)
    expect(validateRules([{ ...weekly, days: [0, 1, 2, 3, 4, 5, 6] }]).ok).toBe(true)
    expect(validateRules([{ ...interval, everyHours: 1 }]).ok).toBe(true)
    expect(validateRules([{ ...interval, everyHours: 24 }]).ok).toBe(true)
  })

  it('accepts duplicate times and days (slotsOnDate removes them)', () => {
    const rules = [{ ...ok, times: ['08:00', '08:00'] }, { ...weekly, days: [1, 1] }]
    expect(validateRules(rules)).toEqual({ ok: true, rules })
  })

  it('treats an undefined endDate as absent', () => {
    const result = validateRules([{ ...ok, endDate: undefined }])
    expect(result).toEqual({ ok: true, rules: [ok] })
    if (result.ok) expect(Object.keys(result.rules[0]!)).not.toContain('endDate')
  })

  it('accepts real calendar dates, including leap days', () => {
    for (const startDate of ['2028-02-29', '2000-02-29', '2026-12-31', '2026-01-01', '2026-04-30']) {
      expect(validateRules([{ ...ok, startDate }]).ok).toBe(true)
    }
  })

  it('returns a copy: later changes to the input do not reach the result', () => {
    const input = [{ ...ok, times: ['08:00'] }]
    const result = validateRules(input)
    input[0]!.times.push('09:00')
    input[0]!.startDate = '2030-01-01'
    expect(result).toEqual({ ok: true, rules: [ok] })
  })
})

describe('validateRules: rejecting', () => {
  it.each([
    ['not an array', { foo: 1 }],
    ['unknown kind', [{ ...ok, kind: 'monthly' }]],
    ['bad time', [{ ...ok, times: ['8:00'] }]],
    ['hour 24', [{ ...ok, times: ['24:00'] }]],
    ['no times', [{ ...ok, times: [] }]],
    ['25 times', [{ ...ok, times: Array.from({ length: 25 }, (_, i) => `${String(i % 24).padStart(2, '0')}:00`) }]],
    ['51 rules', Array.from({ length: 51 }, () => ok)],
    ['bad date', [{ ...ok, startDate: '2026-02-30' }]],
    ['end before start', [{ ...ok, endDate: '2026-11-30' }]],
    ['weekday 7', [{ kind: 'weekdays', days: [7], times: ['08:00'], startDate: '2026-12-01' }]],
    ['empty weekdays', [{ kind: 'weekdays', days: [], times: ['08:00'], startDate: '2026-12-01' }]],
    ['everyHours 0', [{ kind: 'interval', everyHours: 0, startTime: '06:00', startDate: '2026-12-01' }]],
    ['everyHours 2.5', [{ kind: 'interval', everyHours: 2.5, startTime: '06:00', startDate: '2026-12-01' }]],
    ['unknown field', [{ ...ok, medName: 'Metformin' }]],
  ])('rejects %s', (_label, input) => {
    expect(validateRules(input).ok).toBe(false)
  })

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['a string', 'rules'],
    ['a number', 3],
    ['an object with rules inside', { rules: [ok] }],
    ['a null rule', [null]],
    ['a string rule', ['daily']],
    ['a nested array rule', [[ok]]],
    ['a rule with no kind', [{ times: ['08:00'], startDate: '2026-12-01' }]],
    ['a numeric kind', [{ ...ok, kind: 1 }]],
    ['times that is not an array', [{ ...ok, times: '08:00' }]],
    ['a numeric time', [{ ...ok, times: [800] }]],
    ['a null time', [{ ...ok, times: [null] }]],
    ['minute 60', [{ ...ok, times: ['08:60'] }]],
    ['a one-digit minute', [{ ...ok, times: ['08:5'] }]],
    ['seconds', [{ ...ok, times: ['08:00:00'] }]],
    ['padding around a time', [{ ...ok, times: [' 08:00'] }]],
    ['a trailing newline', [{ ...ok, times: ['08:00\n'] }]],
    ['a negative hour', [{ ...ok, times: ['-1:00'] }]],
    ['a missing startDate', [{ kind: 'daily', times: ['08:00'] }]],
    ['a numeric startDate', [{ ...ok, startDate: 20261201 }]],
    ['a month 13', [{ ...ok, startDate: '2026-13-01' }]],
    ['a month 0', [{ ...ok, startDate: '2026-00-10' }]],
    ['a day 0', [{ ...ok, startDate: '2026-12-00' }]],
    ['April 31', [{ ...ok, startDate: '2026-04-31' }]],
    ['29 February in a common year', [{ ...ok, startDate: '2026-02-29' }]],
    ['29 February 2100 (not a leap year)', [{ ...ok, startDate: '2100-02-29' }]],
    ['unpadded date parts', [{ ...ok, startDate: '2026-1-01' }]],
    ['a date with a time', [{ ...ok, startDate: '2026-12-01T00:00' }]],
    ['a bad endDate', [{ ...ok, endDate: '2026-12-32' }]],
    ['a null endDate', [{ ...ok, endDate: null }]],
    ['weekdays with days not an array', [{ ...weekly, days: 5 }]],
    ['weekday -1', [{ ...weekly, days: [-1] }]],
    ['weekday 6.5', [{ ...weekly, days: [6.5] }]],
    ['a string weekday', [{ ...weekly, days: ['1'] }]],
    ['a NaN weekday', [{ ...weekly, days: [Number.NaN] }]],
    ['more than seven weekdays', [{ ...weekly, days: [0, 1, 2, 3, 4, 5, 6, 0] }]],
    ['weekdays with no times', [{ ...weekly, times: [] }]],
    ['everyHours 25', [{ ...interval, everyHours: 25 }]],
    ['everyHours -1', [{ ...interval, everyHours: -1 }]],
    ['everyHours as a string', [{ ...interval, everyHours: '8' }]],
    ['everyHours NaN', [{ ...interval, everyHours: Number.NaN }]],
    ['everyHours Infinity', [{ ...interval, everyHours: Number.POSITIVE_INFINITY }]],
    ['no everyHours', [{ kind: 'interval', startTime: '06:00', startDate: '2026-12-01' }]],
    ['a bad startTime', [{ ...interval, startTime: '6:00' }]],
    ['no startTime', [{ kind: 'interval', everyHours: 8, startDate: '2026-12-01' }]],
  ])('rejects %s', (_label, input) => {
    expect(validateRules(input).ok).toBe(false)
  })

  it('allows only the keys of each kind', () => {
    expect(validateRules([{ ...ok, everyHours: 8 }]).ok).toBe(false)
    expect(validateRules([{ ...ok, days: [1] }]).ok).toBe(false)
    expect(validateRules([{ ...ok, startTime: '06:00' }]).ok).toBe(false)
    expect(validateRules([{ ...weekly, everyHours: 8 }]).ok).toBe(false)
    expect(validateRules([{ ...weekly, startTime: '06:00' }]).ok).toBe(false)
    expect(validateRules([{ ...interval, times: ['08:00'] }]).ok).toBe(false)
    expect(validateRules([{ ...interval, days: [1] }]).ok).toBe(false)
    expect(validateRules([{ ...ok, extra: undefined }]).ok).toBe(false)
  })

  it('rejects a __proto__ key as an unknown field', () => {
    const rule: unknown = JSON.parse('{"kind":"daily","times":["08:00"],"startDate":"2026-12-01","__proto__":{"x":1}}')
    expect(validateRules([rule]).ok).toBe(false)
  })

  it('checks every rule, not just the first', () => {
    expect(validateRules([ok, ok, { ...ok, times: ['25:00'] }]).ok).toBe(false)
  })
})

describe('validateRules: messages', () => {
  it('names the location of the problem', () => {
    expect(rejection({ foo: 1 })).toContain('rules')
    expect(rejection([ok, ok, ok, { ...ok, times: ['08:00', 'x'] }])).toContain('rules[3].times[1]')
    expect(rejection([ok, { ...ok, startDate: '2026-02-30' }])).toContain('rules[1].startDate')
    expect(rejection([ok, ok, { ...weekly, days: [1, 9] }])).toContain('rules[2].days[1]')
    expect(rejection([{ ...interval, everyHours: 0 }])).toContain('rules[0].everyHours')
    expect(rejection([{ ...ok, endDate: '2026-11-30' }])).toContain('rules[0].endDate')
    expect(rejection([ok, { ...ok, kind: 'monthly' }])).toContain('rules[1].kind')
    expect(rejection(Array.from({ length: 51 }, () => ok))).toContain('50')
    expect(rejection([{ ...ok, times: [] }])).toContain('rules[0].times')
  })

  it('names the rule for an unknown field without naming the field', () => {
    expect(rejection([ok, { ...ok, medName: 'x' }])).toContain('rules[1]')
  })

  it('never echoes input values, keys or kinds into a message', () => {
    const canary = 'Metformin'
    const inputs: unknown[] = [
      canary,
      { [canary]: 1 },
      [canary],
      [{ ...ok, [canary]: 'Metformin 500 mg' }],
      [{ ...ok, medName: canary }],
      [{ ...ok, kind: canary }],
      [{ ...ok, times: [canary] }],
      [{ ...ok, times: canary }],
      [{ ...ok, startDate: canary }],
      [{ ...ok, endDate: canary }],
      [{ ...weekly, days: [canary] }],
      [{ ...weekly, days: canary }],
      [{ ...interval, everyHours: canary }],
      [{ ...interval, startTime: canary }],
      [{ kind: canary }],
    ]
    for (const input of inputs) {
      const message = rejection(input)
      expect(message).not.toContain(canary)
      expect(message).not.toContain('500')
    }
  })
})
