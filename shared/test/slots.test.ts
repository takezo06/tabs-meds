import { describe, expect, it } from 'vitest'
import type { TimeRule } from '../src/rules'
import { slotsOnDate } from '../src/slots'

const base = { startDate: '2026-12-01' }

describe('slotsOnDate: daily', () => {
  it('returns its times sorted and unique', () => {
    expect(slotsOnDate({ kind: 'daily', times: ['21:00', '08:00', '08:00'], ...base }, '2026-12-05')).toEqual([
      '08:00',
      '21:00',
    ])
  })

  it('orders zero-padded times chronologically across the whole day', () => {
    const rule: TimeRule = { kind: 'daily', times: ['23:59', '12:00', '00:00', '09:05', '09:30'], ...base }
    expect(slotsOnDate(rule, '2026-12-05')).toEqual(['00:00', '09:05', '09:30', '12:00', '23:59'])
  })

  it('returns [] for a rule with no times', () => {
    expect(slotsOnDate({ kind: 'daily', times: [], ...base }, '2026-12-05')).toEqual([])
  })

  it('does not modify the rule or share its arrays with the result', () => {
    const times = ['21:00', '08:00', '08:00']
    const rule: TimeRule = { kind: 'daily', times, ...base }
    const first = slotsOnDate(rule, '2026-12-05')
    expect(times).toEqual(['21:00', '08:00', '08:00'])
    first.push('99:99')
    expect(slotsOnDate(rule, '2026-12-05')).toEqual(['08:00', '21:00'])
  })
})

describe('slotsOnDate: weekdays', () => {
  it('fires only on listed days (2026-12-05 is a Saturday)', () => {
    const rule: TimeRule = { kind: 'weekdays', days: [1, 3, 5], times: ['09:00'], ...base }
    expect(slotsOnDate(rule, '2026-12-05')).toEqual([])
    expect(slotsOnDate(rule, '2026-12-04')).toEqual(['09:00'])
  })

  it('numbers Sunday as 0 and Saturday as 6', () => {
    const rule: TimeRule = { kind: 'weekdays', days: [0, 6], times: ['10:00'], ...base }
    expect(slotsOnDate(rule, '2026-12-06')).toEqual(['10:00']) // Sunday
    expect(slotsOnDate(rule, '2026-12-05')).toEqual(['10:00']) // Saturday
    expect(slotsOnDate(rule, '2026-12-07')).toEqual([]) // Monday
  })

  it('sorts and dedupes its times like daily', () => {
    const rule: TimeRule = { kind: 'weekdays', days: [5], times: ['20:00', '07:30', '20:00'], ...base }
    expect(slotsOnDate(rule, '2026-12-04')).toEqual(['07:30', '20:00'])
  })

  it('returns [] when no days are listed', () => {
    const rule: TimeRule = { kind: 'weekdays', days: [], times: ['09:00'], ...base }
    expect(slotsOnDate(rule, '2026-12-04')).toEqual([])
  })

  it('still honours startDate and endDate on a listed day', () => {
    const rule: TimeRule = {
      kind: 'weekdays',
      days: [5],
      times: ['09:00'],
      startDate: '2026-12-04',
      endDate: '2026-12-11',
    }
    expect(slotsOnDate(rule, '2026-11-27')).toEqual([]) // Friday before startDate
    expect(slotsOnDate(rule, '2026-12-04')).toEqual(['09:00'])
    expect(slotsOnDate(rule, '2026-12-11')).toEqual(['09:00'])
    expect(slotsOnDate(rule, '2026-12-18')).toEqual([]) // Friday after endDate
  })
})

describe('slotsOnDate: interval', () => {
  it('every 8h from 06:00 gives 06:00, 14:00, 22:00', () => {
    expect(slotsOnDate({ kind: 'interval', everyHours: 8, startTime: '06:00', ...base }, '2026-12-05')).toEqual([
      '06:00',
      '14:00',
      '22:00',
    ])
  })

  it('every 5h from 06:00 resets daily: 06, 11, 16, 21', () => {
    expect(slotsOnDate({ kind: 'interval', everyHours: 5, startTime: '06:00', ...base }, '2026-12-05')).toEqual([
      '06:00',
      '11:00',
      '16:00',
      '21:00',
    ])
  })

  it('every 24h gives only the start time', () => {
    expect(slotsOnDate({ kind: 'interval', everyHours: 24, startTime: '07:30', ...base }, '2026-12-05')).toEqual([
      '07:30',
    ])
  })

  it('gives the same slots on every day of the range', () => {
    const rule: TimeRule = { kind: 'interval', everyHours: 8, startTime: '06:00', ...base }
    const day = slotsOnDate(rule, '2026-12-05')
    expect(slotsOnDate(rule, '2026-12-06')).toEqual(day)
    expect(slotsOnDate(rule, '2027-03-08')).toEqual(day)
  })

  it('keeps the start time minutes and zero-pads every slot', () => {
    expect(slotsOnDate({ kind: 'interval', everyHours: 4, startTime: '01:05', ...base }, '2026-12-05')).toEqual([
      '01:05',
      '05:05',
      '09:05',
      '13:05',
      '17:05',
      '21:05',
    ])
  })

  it('every 1h from midnight fills the day, every 1h from 23:30 gives one slot', () => {
    const all = slotsOnDate({ kind: 'interval', everyHours: 1, startTime: '00:00', ...base }, '2026-12-05')
    expect(all).toHaveLength(24)
    expect(all[0]).toBe('00:00')
    expect(all[23]).toBe('23:00')
    expect(slotsOnDate({ kind: 'interval', everyHours: 1, startTime: '23:30', ...base }, '2026-12-05')).toEqual([
      '23:30',
    ])
  })

  it('does not run before the start time or past midnight', () => {
    // 12:00 + 12h would be 24:00, which belongs to the next day
    expect(slotsOnDate({ kind: 'interval', everyHours: 12, startTime: '12:00', ...base }, '2026-12-05')).toEqual([
      '12:00',
    ])
  })

  it('respects startDate and inclusive endDate', () => {
    const rule: TimeRule = {
      kind: 'interval',
      everyHours: 12,
      startTime: '08:00',
      startDate: '2026-12-01',
      endDate: '2026-12-07',
    }
    expect(slotsOnDate(rule, '2026-11-30')).toEqual([])
    expect(slotsOnDate(rule, '2026-12-01')).toEqual(['08:00', '20:00'])
    expect(slotsOnDate(rule, '2026-12-07')).toEqual(['08:00', '20:00'])
    expect(slotsOnDate(rule, '2026-12-08')).toEqual([])
  })

  it('returns [] instead of looping when everyHours cannot advance', () => {
    // validateRules rejects these before they are stored; this only guards against a hang
    expect(slotsOnDate({ kind: 'interval', everyHours: 0, startTime: '06:00', ...base }, '2026-12-05')).toEqual([])
    expect(slotsOnDate({ kind: 'interval', everyHours: -3, startTime: '06:00', ...base }, '2026-12-05')).toEqual([])
    expect(slotsOnDate({ kind: 'interval', everyHours: Number.NaN, startTime: '06:00', ...base }, '2026-12-05')).toEqual(
      [],
    )
  })
})

describe('slotsOnDate: date range', () => {
  it('respects startDate and inclusive endDate', () => {
    const rule: TimeRule = { kind: 'daily', times: ['08:00'], startDate: '2026-12-01', endDate: '2026-12-07' }
    expect(slotsOnDate(rule, '2026-11-30')).toEqual([])
    expect(slotsOnDate(rule, '2026-12-01')).toEqual(['08:00'])
    expect(slotsOnDate(rule, '2026-12-07')).toEqual(['08:00'])
    expect(slotsOnDate(rule, '2026-12-08')).toEqual([])
  })

  it('has no end when endDate is missing', () => {
    expect(slotsOnDate({ kind: 'daily', times: ['08:00'], ...base }, '2099-12-31')).toEqual(['08:00'])
  })

  it('compares dates across month and year boundaries', () => {
    const rule: TimeRule = { kind: 'daily', times: ['08:00'], startDate: '2026-12-31', endDate: '2027-01-01' }
    expect(slotsOnDate(rule, '2026-12-30')).toEqual([])
    expect(slotsOnDate(rule, '2026-12-31')).toEqual(['08:00'])
    expect(slotsOnDate(rule, '2027-01-01')).toEqual(['08:00'])
    expect(slotsOnDate(rule, '2027-01-02')).toEqual([])
  })

  it('handles a one-day range', () => {
    const rule: TimeRule = { kind: 'daily', times: ['08:00'], startDate: '2026-12-05', endDate: '2026-12-05' }
    expect(slotsOnDate(rule, '2026-12-04')).toEqual([])
    expect(slotsOnDate(rule, '2026-12-05')).toEqual(['08:00'])
    expect(slotsOnDate(rule, '2026-12-06')).toEqual([])
  })
})
