import { addDays, localToUtc, zonedParts } from '@tabs-meds/shared'
import { describe, expect, it } from 'vitest'
import { copy } from '../copy'
import { makeLog, makeMed, makeSnooze } from '../test/db'
import { earliestDate, historyRows, isAsNeededRow, toCsv, type HistoryRow } from './export'
import type { Med } from '../domain/types'

const TZ = 'Asia/Manila'
/** An instant on the wall clock of Manila, on Saturday 5 December 2026 unless another date is given. */
const at = (time: string, date = '2026-12-05'): number => Date.parse(`${date}T${time}:00+08:00`)
const NOW = at('14:30')
const BOM = String.fromCharCode(0xfeff)
const CRLF = '\r\n'
const HEADER = 'Date,Scheduled time,Med,Amount,Status,Taken at'

const daily = (startDate: string, ...times: string[]): Med['periods'] => [
  { schedule: { kind: 'daily', times }, startDate, from: 0 },
]
const asNeeded = (startDate: string): Med['periods'] => [{ schedule: { kind: 'asNeeded' }, startDate, from: 0 }]

/** The rows as "date time name status", easy to compare. */
const summary = (rows: HistoryRow[]) =>
  rows.map(({ date, dose }) => `${date} ${new Date(dose.slotAt).toISOString().slice(11, 16)} ${dose.med.name} ${dose.status}`)

/** The CSV's lines, BOM and the final line end taken off. */
const lines = (csv: string) => csv.slice(1, -2).split(CRLF)

describe('historyRows', () => {
  it('lists the past days newest first, with taken and missed doses, and leaves today out', () => {
    const metformin = makeMed({ name: 'Metformin', periods: daily('2026-12-03', '08:00', '21:00') })
    const logs = [
      makeLog({ medId: metformin.id, slotAt: at('08:00', '2026-12-04'), at: at('08:02', '2026-12-04') }),
      makeLog({ medId: metformin.id, slotAt: at('08:00'), at: at('08:05') }), // today: not History's
    ]

    const rows = historyRows([metformin], logs, TZ, NOW, 7)

    expect(rows.map((row) => [row.date, row.dose.status])).toEqual([
      ['2026-12-04', 'taken'],
      ['2026-12-04', 'missed'],
      ['2026-12-03', 'missed'],
      ['2026-12-03', 'missed'],
    ])
  })

  it('orders a day by time, then by med name', () => {
    const zinc = makeMed({ name: 'Zinc', periods: daily('2026-12-04', '08:00') })
    const amlodipine = makeMed({ name: 'Amlodipine', periods: daily('2026-12-04', '08:00', '07:00') })
    const rows = historyRows([zinc, amlodipine], [], TZ, NOW, 7)

    expect(rows.map((row) => `${row.dose.med.name} ${row.dose.slotAt - at('00:00', '2026-12-04')}`)).toEqual([
      `Amlodipine ${7 * 3_600_000}`,
      `Amlodipine ${8 * 3_600_000}`,
      `Zinc ${8 * 3_600_000}`,
    ])
  })

  it('takes in a finished med: its past doses are history', () => {
    const amoxicillin = makeMed({
      name: 'Amoxicillin',
      status: 'finished',
      periods: [{ schedule: { kind: 'daily', times: ['08:00', '20:00'] }, startDate: '2026-12-02', from: 0, to: at('12:00', '2026-12-03') }],
    })

    expect(summary(historyRows([amoxicillin], [], TZ, NOW, 7))).toEqual([
      '2026-12-03 00:00 Amoxicillin missed',
      '2026-12-02 00:00 Amoxicillin missed',
      '2026-12-02 12:00 Amoxicillin missed',
    ])
  })

  it('takes in as-needed logs once each, at the time taken, recognised by isAsNeededLog', () => {
    const ibuprofen = makeMed({ name: 'Ibuprofen', periods: asNeeded('2026-12-01') })
    const metformin = makeMed({ name: 'Metformin', periods: daily('2026-12-04', '08:00') })
    const taken = makeLog({ medId: ibuprofen.id, slotAt: at('15:00', '2026-12-04'), at: at('15:00', '2026-12-04') })

    const rows = historyRows([ibuprofen, metformin], [taken], TZ, NOW, 7)

    expect(rows.map((row) => [row.dose.med.name, row.dose.status, isAsNeededRow(row)])).toEqual([
      ['Metformin', 'missed', false],
      ['Ibuprofen', 'taken', true],
    ])
    expect(rows[1].dose).toMatchObject({ slotAt: taken.slotAt, log: taken })
  })

  it('shows a dose of yesterday snoozed past midnight as Due now, as Today does (R55), not Missed', () => {
    const losartan = makeMed({ name: 'Losartan', periods: daily('2026-12-01', '23:30') })
    const snooze = makeSnooze({ medId: losartan.id, slotAt: at('23:30', '2026-12-04'), fireAt: at('00:10') })
    const now = at('00:50') // due till 00:30 by its slot, till 01:10 by the snooze

    expect(historyRows([losartan], [], TZ, now, 7, [snooze])[0].dose.status).toBe('due')
    expect(historyRows([losartan], [], TZ, now, 7)[0].dose.status).toBe('missed')
  })

  it('covers 7 days, 30 days, or everything from the earliest day a med covers', () => {
    const metformin = makeMed({ name: 'Metformin', periods: daily('2026-10-01', '08:00') })
    const dates = (range: 7 | 30 | 'all') => [...new Set(historyRows([metformin], [], TZ, NOW, range).map((row) => row.date))]

    expect(dates(7)).toEqual(Array.from({ length: 7 }, (_, index) => addDays('2026-12-04', -index)))
    expect(dates(30)).toHaveLength(30)
    expect(dates(30).at(-1)).toBe('2026-11-05')
    expect(dates('all')).toHaveLength(65) // 1 October to 4 December
    expect(dates('all').at(-1)).toBe('2026-10-01')
  })

  it('leaves out days with no dose (a weekdays schedule)', () => {
    const vitamin = makeMed({
      name: 'Vitamin B',
      periods: [{ schedule: { kind: 'weekdays', days: [1], times: ['08:00'] }, startDate: '2026-11-01', from: 0 }],
    })
    // Mondays only: 30 November in the last 7 days.
    expect(historyRows([vitamin], [], TZ, NOW, 7).map((row) => row.date)).toEqual(['2026-11-30'])
  })

  it('keeps whole local days across a change of clocks: New York, 1 November 2026 has 25 hours (G)', () => {
    const NY = 'America/New_York'
    const ny = (time: string, date: string) => localToUtc(date, time, NY)
    const med = makeMed({ name: 'Metformin', periods: daily('2026-10-30', '00:30', '08:00', '23:30') })
    const later = makeMed({ name: 'Zinc', periods: daily('2026-10-30', '08:00') })
    const rows = historyRows([later, med], [], NY, ny('12:00', '2026-11-03'), 7)

    expect(rows.map((row) => row.date)).toEqual(
      ['2026-11-02', '2026-11-01', '2026-10-31', '2026-10-30'].flatMap((date) => [date, date, date, date]),
    )
    for (const { date, dose } of rows) expect(zonedParts(dose.slotAt, NY).date).toBe(date)
    expect(new Set(rows.map(({ dose }) => `${dose.med.id}|${dose.slotAt}`)).size).toBe(rows.length) // each once
    const november1 = rows.filter((row) => row.date === '2026-11-01')
    expect(november1.map(({ dose }) => [zonedParts(dose.slotAt, NY).time, dose.med.name])).toEqual([
      ['00:30', 'Metformin'],
      ['08:00', 'Metformin'],
      ['08:00', 'Zinc'],
      ['23:30', 'Metformin'],
    ])
    expect(november1[3].dose.slotAt - november1[0].dose.slotAt).toBe(24 * 3_600_000) // 23 h of clock, 24 h of time
  })

  it('is empty with no meds, or for a med added today', () => {
    expect(historyRows([], [], TZ, NOW, 'all')).toEqual([])
    const fresh = makeMed({ periods: [{ schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-12-05', from: at('07:00') }] })
    expect(historyRows([fresh], [], TZ, NOW, 'all')).toEqual([])
  })
})

describe('earliestDate', () => {
  it('is the first day any med or log covers, null with neither', () => {
    const late = makeMed({ periods: [{ schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-01-01', from: at('09:00', '2026-11-20') }] })
    const early = makeMed({ periods: daily('2026-11-25', '08:00') })
    expect(earliestDate([late, early], [], TZ)).toBe('2026-11-20')
    expect(earliestDate([early], [makeLog({ slotAt: at('08:00', '2026-11-10') })], TZ)).toBe('2026-11-10')
    expect(earliestDate([], [], TZ)).toBeNull()
  })
})

describe('toCsv', () => {
  const metformin = makeMed({ name: 'Metformin', periods: daily('2026-12-04', '08:00', '21:00') })

  it('starts with a UTF-8 BOM and the header, and ends every line with CRLF, the last one too', () => {
    const csv = toCsv(historyRows([metformin], [], TZ, NOW, 7), TZ, '12h')

    expect(csv.startsWith(`${BOM}${HEADER}${CRLF}`)).toBe(true)
    expect(csv.endsWith(CRLF)).toBe(true)
    expect(csv.replaceAll(CRLF, '')).not.toMatch(/[\r\n]/)
    expect(lines(csv)).toEqual([HEADER, '2026-12-04,8:00 AM,Metformin,1 tablet,Missed,', '2026-12-04,9:00 PM,Metformin,1 tablet,Missed,'])
    expect(lines(csv)[0]).toBe(copy.history.csvHeader.join(','))
  })

  it('quotes a field with a quote or a comma, doubling the quotes inside (RFC 4180)', () => {
    const vitaminD = makeMed({ name: 'Vitamin "D", 1000 IU', unit: 'capsule', periods: daily('2026-12-04', '08:00') })
    const csv = toCsv(historyRows([vitaminD], [], TZ, NOW, 7), TZ, '12h')

    expect(lines(csv)[1]).toBe('2026-12-04,8:00 AM,"Vitamin ""D"", 1000 IU",1 capsule,Missed,')
  })

  it('quotes a field with a line break', () => {
    const odd = makeMed({ name: 'Two\nlines', periods: daily('2026-12-04', '08:00') })
    expect(toCsv(historyRows([odd], [], TZ, NOW, 7), TZ, '12h')).toContain(',"Two\nlines",')
  })

  it.each(['=HYPERLINK("x")', '+1', '-1', '@SUM(A1)', '\tTab', '\rReturn'])(
    'guards a field that a spreadsheet would run as a formula: %j',
    (name) => {
      const med = makeMed({ name, periods: daily('2026-12-04', '08:00') })
      const field = lines(toCsv(historyRows([med], [], TZ, NOW, 7), TZ, '12h'))[1].split(',').slice(2, -3).join(',')
      const guarded = `'${name}`
      expect(field).toBe(/[",\r\n]/.test(guarded) ? `"${guarded.replaceAll('"', '""')}"` : guarded)
    },
  )

  it('writes the statuses in words and the time taken; an as-needed dose has no scheduled time', () => {
    const ibuprofen = makeMed({ name: 'Ibuprofen', periods: asNeeded('2026-12-01') })
    const logs = [
      makeLog({ medId: metformin.id, slotAt: at('08:00', '2026-12-04'), at: at('08:02', '2026-12-04') }),
      makeLog({ medId: metformin.id, slotAt: at('21:00', '2026-12-04'), action: 'skipped', at: at('21:05', '2026-12-04') }),
      makeLog({ medId: ibuprofen.id, slotAt: at('15:00', '2026-12-04'), at: at('15:00', '2026-12-04') }),
    ]

    expect(lines(toCsv(historyRows([metformin, ibuprofen], logs, TZ, NOW, 7), TZ, '24h'))).toEqual([
      HEADER,
      '2026-12-04,08:00,Metformin,1 tablet,Taken,08:02',
      '2026-12-04,,Ibuprofen,1 tablet,As needed,15:00',
      '2026-12-04,21:00,Metformin,1 tablet,Skipped,',
    ])
  })

  it('puts the date before the time taken when a late log falls on another date, with plain spaces (R39)', () => {
    const losartan = makeMed({ name: 'Losartan', periods: daily('2026-12-04', '23:30') })
    const late = makeLog({ medId: losartan.id, slotAt: at('23:30', '2026-12-04'), at: at('00:05') })

    const csv = toCsv(historyRows([losartan], [late], TZ, NOW, 7), TZ, '12h')

    expect(lines(csv)[1]).toBe('2026-12-04,11:30 PM,Losartan,1 tablet,Taken,2026-12-05 12:05 AM')
    expect(csv).not.toContain(String.fromCharCode(0xa0))
  })

  it('is the header alone with no rows', () => {
    expect(toCsv([], TZ, '12h')).toBe(`${BOM}${HEADER}${CRLF}`)
  })
})
