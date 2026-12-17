import { addDays, zonedParts } from '@tabs-meds/shared'
import { copy } from '../copy'
import { dosesOnDate, isAsNeededLog, todayDate } from '../domain/doses'
import { formatAmount, formatTime } from './format'
import type { Dose, DoseLog, LocalDate, Med, Settings, Snooze } from '../domain/types'

/**
 * History's days (F2): the past doses, newest day first, for the History screen, the printable
 * report and the CSV file. Pure, like the dose engine it reads: given `now` and the zone `tz`.
 * Scheduled doses come from `dosesOnDate`; as-needed logs, which it leaves out, are added here,
 * recognised by `isAsNeededLog` (R62). Today is left out: it is on Today.
 */

/** Which days an export takes: the last 7, the last 30, or every day there is. */
export type ExportRange = 7 | 30 | 'all'

/** One dose of a past day. An as-needed dose is its log, at the time taken (see isAsNeededRow). */
export interface HistoryRow {
  date: LocalDate
  dose: Dose
}

/** Whether a row is an as-needed dose: never counted, never missed, and not to be changed. */
export function isAsNeededRow({ dose }: HistoryRow): boolean {
  return dose.log !== undefined && isAsNeededLog(dose.med, dose.log)
}

/**
 * The first day any med or log covers, or null with neither. A med's first slot can be no earlier
 * than its first period's start date, nor than the instant that period began (`from`).
 */
export function earliestDate(meds: Med[], logs: DoseLog[], tz: string): LocalDate | null {
  let earliest: LocalDate | null = null
  const consider = (date: LocalDate) => {
    if (earliest === null || date < earliest) earliest = date
  }
  for (const med of meds) {
    for (const period of med.periods) {
      const began = todayDate(period.from, tz)
      consider(period.startDate > began ? period.startDate : began)
    }
  }
  for (const log of logs) consider(todayDate(log.slotAt, tz))
  return earliest
}

/** The first day of `range`: yesterday for one day back, then back from there; 'all' from the earliest day. */
export function firstDateOf(range: ExportRange, today: LocalDate, earliest: LocalDate | null): LocalDate | null {
  if (range !== 'all') return addDays(today, -range)
  return earliest
}

/**
 * The doses of the days from `first` through yesterday, newest day first; in a day by time (the
 * slot, or the time an as-needed dose was taken), then by med name. Days with none are left out.
 * `logs` must hold every log whose slot lies on those days.
 */
export function rowsSince(
  meds: Med[],
  logs: DoseLog[],
  snoozes: Snooze[],
  tz: string,
  now: number,
  first: LocalDate,
): HistoryRow[] {
  const today = todayDate(now, tz)
  const medById = new Map(meds.map((med) => [med.id, med]))
  const asNeededByDate = new Map<LocalDate, Dose[]>()
  for (const log of logs) {
    const med = medById.get(log.medId)
    if (med === undefined || !isAsNeededLog(med, log)) continue
    const date = todayDate(log.slotAt, tz)
    if (date < first || date >= today) continue
    const doses = asNeededByDate.get(date) ?? []
    doses.push({ med, slotAt: log.slotAt, status: log.action, log })
    asNeededByDate.set(date, doses)
  }

  const rows: HistoryRow[] = []
  for (let date = addDays(today, -1); date >= first; date = addDays(date, -1)) {
    const doses = [...dosesOnDate(meds, logs, snoozes, date, tz, now), ...(asNeededByDate.get(date) ?? [])]
    doses.sort((a, b) => a.slotAt - b.slotAt || a.med.name.localeCompare(b.med.name) || compareIds(a.med.id, b.med.id))
    for (const dose of doses) rows.push({ date, dose })
  }
  return rows
}

/** Ids in a fixed order, 0 for the same id: a consistent comparator (I). */
function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * The past doses of `range`, newest day first, as History lists them (see rowsSince). `snoozes`
 * makes a dose of yesterday snoozed past midnight read Due now, as on Today (R55), not Missed.
 */
export function historyRows(
  meds: Med[],
  logs: DoseLog[],
  tz: string,
  now: number,
  range: ExportRange,
  snoozes: Snooze[] = [],
): HistoryRow[] {
  const today = todayDate(now, tz)
  const earliest = earliestDate(meds, logs, tz)
  let first = firstDateOf(range, today, earliest)
  if (first === null || earliest === null) return []
  if (first < earliest) first = earliest
  return rowsSince(meds, logs, snoozes, tz, now, first)
}

const BOM = String.fromCharCode(0xfeff)
const CRLF = '\r\n'
/** A no-break space: the file has plain spaces, as a spreadsheet expects (R39 is for the screen). */
const NBSP = new RegExp(String.fromCharCode(0xa0), 'g')
/** A cell starting with one of these is a formula to a spreadsheet: =, +, -, @, tab and carriage return. */
const FORMULA_START = /^[=+\-@\t\r]/

/** One CSV field: a would-be formula made text with a leading ', then quoted when it must be (RFC 4180). */
function field(value: string): string {
  const safe = FORMULA_START.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}

/** The status of a row in words: Taken, Skipped, Missed, Due now, or As needed. */
export function statusWords(row: HistoryRow): string {
  return isAsNeededRow(row) ? copy.history.asNeeded : copy.status[row.dose.status]
}

/** When a taken dose was taken, or null: a skipped or unlogged dose has no time taken. */
export function takenAt(row: HistoryRow): number | null {
  const { log } = row.dose
  return log !== undefined && log.action === 'taken' ? log.at : null
}

/**
 * The rows as a CSV file: a UTF-8 BOM (so Excel reads the names right), the header, then a line
 * per row, each ended by CRLF. Date is ISO; Scheduled time is empty for an as-needed dose; Taken
 * at is the time taken, after its ISO date when that is another date than the row's (a late log).
 */
export function toCsv(rows: HistoryRow[], tz: string, pref: Settings['timeFormat']): string {
  const time = (ms: number) => formatTime(ms, tz, pref).replace(NBSP, ' ')
  const lines: (readonly string[])[] = [copy.history.csvHeader]
  for (const row of rows) {
    const { dose, date } = row
    const taken = takenAt(row)
    const takenDate = taken === null ? null : zonedParts(taken, tz).date
    lines.push([
      date,
      isAsNeededRow(row) ? '' : time(dose.slotAt),
      dose.med.name,
      formatAmount(dose.med.amount, dose.med.unit),
      statusWords(row),
      taken === null ? '' : takenDate === date ? time(taken) : `${takenDate} ${time(taken)}`,
    ])
  }
  return BOM + lines.map((cells) => cells.map(field).join(',') + CRLF).join('')
}
