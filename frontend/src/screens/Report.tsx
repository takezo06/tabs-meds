import { addDays, localToUtc, zonedParts } from '@tabs-meds/shared'
import { useMemo, useState, type JSX } from 'react'
import { deviceTimeZone, useNow } from '../clock'
import { copy } from '../copy'
import { useLogsBetween } from '../data/logs'
import { useMeds } from '../data/meds'
import { useSetting } from '../data/settings'
import { useSnoozes } from '../data/snoozes'
import { dayProgress, doseKey, todayDate } from '../domain/doses'
import { firstDateOf, historyRows, isAsNeededRow, takenAt, type ExportRange, type HistoryRow } from '../text/export'
import { formatAmount, formatFullDate, formatShortDate, formatTime } from '../text/format'
import type { LocalDate, Settings } from '../domain/types'
import { Button } from '../ui/Button'
import { Page } from '../ui/Page'
import { StatusChip } from '../ui/StatusChip'
import '../styles/print.css'
import './history.css'

/** The days of `?range=`: 7, 30 or all; anything else is the last 30 days. */
function rangeFromSearch(search: string): ExportRange {
  const range = new URLSearchParams(search).get('range')
  return range === '7' ? 7 : range === 'all' ? 'all' : 30
}

/**
 * The printable report (History's Export): "Tabs Meds report", the days it covers, then a table
 * for each day, newest first, with how many doses were taken. Print or save as PDF opens the
 * browser's print dialog; print.css leaves the button, the back link and the tab bar off the paper.
 */
export function ReportScreen(): JSX.Element {
  const range = rangeFromSearch(location.search)
  // A range of its own for each: the logs of one never stand in for another's while it loads.
  return <Report key={String(range)} range={range} />
}

function Report({ range }: { range: ExportRange }): JSX.Element {
  const now = useNow()
  const tz = deviceTimeZone()
  // The report covers the days up to yesterday as it was opened: what goes on paper holds still.
  const [today] = useState(() => todayDate(now, tz))
  const first = firstDateOf(range, today, null)
  const meds = useMeds()
  const snoozes = useSnoozes()
  const timeFormat = useSetting('timeFormat')
  const logs = useLogsBetween(first === null ? 0 : localToUtc(first, '00:00', tz), localToUtc(today, '00:00', tz))

  const days = useMemo(() => {
    if (meds === undefined || snoozes === undefined || logs === undefined) return null
    const grouped: { date: LocalDate; rows: HistoryRow[] }[] = []
    // The rows up to yesterday as the report was opened, even if midnight has passed since.
    const at = Math.min(now, localToUtc(today, '23:59', tz))
    for (const row of historyRows(meds, logs, tz, at, range, snoozes)) {
      const last = grouped.at(-1)
      if (last?.date === row.date) last.rows.push(row)
      else grouped.push({ date: row.date, rows: [row] })
    }
    return grouped
  }, [meds, snoozes, logs, tz, now, today, range])

  const from = first ?? days?.at(-1)?.date ?? null
  const yesterday = addDays(today, -1)

  return (
    <div className="report">
      <Page title={copy.history.reportTitle} back={{ name: 'history' }}>
        {days === null ? null : (
          <>
            {from !== null ? (
              <p className="report-range">{copy.history.reportRange(formatFullDate(from, today), formatFullDate(yesterday, today))}</p>
            ) : null}
            <div className="report-print">
              <Button variant="primary" size="large" onPress={() => window.print()}>
                {copy.history.print}
              </Button>
            </div>
            {days.length === 0 ? <p className="history-empty">{copy.history.reportNothing}</p> : null}
            {days.map((day) => (
              <ReportDay key={day.date} date={day.date} rows={day.rows} today={today} tz={tz} timeFormat={timeFormat} />
            ))}
          </>
        )}
      </Page>
    </div>
  )
}

/** One day's table: caption "Friday, 4 December  3 of 4 taken", then Time, Med, Amount, Status, Taken at. */
function ReportDay({
  date,
  rows,
  today,
  tz,
  timeFormat,
}: {
  date: LocalDate
  rows: HistoryRow[]
  today: LocalDate
  tz: string
  timeFormat: Settings['timeFormat']
}): JSX.Element {
  const time = (ms: number) => formatTime(ms, tz, timeFormat)
  const progress = dayProgress(rows.filter((row) => !isAsNeededRow(row)).map((row) => row.dose))
  const { columns } = copy.history

  /** The time taken, after its date when that is another date than the dose's (a late log past midnight). */
  function takenWords(row: HistoryRow): string {
    const taken = takenAt(row)
    if (taken === null) return ''
    const takenDate = zonedParts(taken, tz).date
    return takenDate === row.date ? time(taken) : copy.history.takenOn(formatShortDate(takenDate, today), time(taken))
  }

  return (
    <div className="report-day">
      <table className="report-table">
        <caption className="report-caption">
          <span className="report-caption-date">{formatFullDate(date, today)}</span>
          {progress.total > 0 ? (
            <>
              {' '}
              <span className="report-caption-progress">{copy.history.progress(progress.taken, progress.total)}</span>
            </>
          ) : null}
        </caption>
        {/* Each part names its role: on a phone they are drawn as cards, and WebKit drops a
            table's own roles from parts whose display changes (F). */}
        <thead role="rowgroup">
          <tr role="row">
            <th role="columnheader" scope="col">
              {columns.time}
            </th>
            <th role="columnheader" scope="col">
              {columns.med}
            </th>
            <th role="columnheader" scope="col">
              {columns.amount}
            </th>
            <th role="columnheader" scope="col">
              {columns.status}
            </th>
            <th role="columnheader" scope="col">
              {columns.takenAt}
            </th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map((row) => {
            const asNeeded = isAsNeededRow(row)
            const { dose } = row
            const taken = takenAt(row)
            return (
              <tr role="row" key={doseKey(dose.med.id, dose.slotAt)}>
                {/* "As needed" stands alone on a phone's card: no "Time" before it. */}
                <td role="cell" className="report-time" data-label={asNeeded ? undefined : columns.time}>
                  {asNeeded ? copy.history.asNeeded : time(dose.slotAt)}
                </td>
                <td role="cell" className="report-med" translate="no">
                  {dose.med.name}
                </td>
                <td role="cell" data-label={columns.amount}>
                  {formatAmount(dose.med.amount, dose.med.unit)}
                </td>
                <td role="cell" className="report-status">
                  {/* An as-needed dose as History shows it: Taken and when (H). */}
                  <StatusChip status={dose.status} time={asNeeded && taken !== null ? time(taken) : undefined} />
                </td>
                <td role="cell" className="report-time" data-label={columns.takenAt}>
                  {takenWords(row)}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
