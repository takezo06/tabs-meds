import { addDays, localToUtc } from '@tabs-meds/shared'
import { useEffect, useId, useMemo, useRef, useState, type JSX } from 'react'
import { deviceTimeZone, useNow } from '../clock'
import { copy } from '../copy'
import { useLogsBetween } from '../data/logs'
import { useMeds } from '../data/meds'
import { useSetting } from '../data/settings'
import { useSnoozes } from '../data/snoozes'
import { dayProgress, todayDate } from '../domain/doses'
import { earliestDate, firstDateOf, historyRows, isAsNeededRow, rowsSince, toCsv, type ExportRange, type HistoryRow } from '../domain/export'
import { formatAmount, formatFullDate, formatTime } from '../domain/format'
import type { Dose, DoseLog, LocalDate, Med, Settings } from '../domain/types'
import type { DoseData } from '../features/doses/actions'
import { DoseRow, DoseRowSkeleton } from '../features/doses/DoseRow'
import { LogSheet } from '../features/doses/LogSheet'
import { navigate } from '../router'
import { Button } from '../ui/Button'
import { ChoiceGroup } from '../ui/ChoiceGroup'
import { MedIcon } from '../ui/MedIcon'
import { Page } from '../ui/Page'
import { Sheet } from '../ui/Sheet'
import { SkeletonBlock, SkeletonGroup } from '../ui/Skeleton'
import { StatusChip } from '../ui/StatusChip'
import { useToast } from '../ui/Toast'
import { useDelayed } from '../ui/useDelayed'
import '../features/doses/doses.css'
import './history.css'

/** How many days show at first, and how many more each Show earlier adds. */
const PAGE_DAYS = 14

const NONE: never[] = []

/**
 * The logs with from <= slotAt < to, or undefined until they are loaded for exactly that range.
 * useLogsBetween keeps giving the last range's logs while a new range loads: those would show a
 * dose of a newly asked day as Missed, or leave it out of a file. They are held back here.
 */
function useLogsFor(from: number, to: number): DoseLog[] | undefined {
  const logs = useLogsBetween(from, to)
  const key = `${from}|${to}`
  const [asked, setAsked] = useState({ key, stale: logs })
  if (asked.key !== key) setAsked({ key, stale: logs }) // what it gives now is the last range's
  return asked.key === key && logs !== asked.stale ? logs : undefined
}

/** A past day: its date and its doses, in the order History lists them. */
interface Day {
  date: LocalDate
  rows: HistoryRow[]
}

/** History's data: the shown days' doses, and what the log sheet's actions read (DoseData). */
interface HistoryData extends DoseData {
  meds: Med[]
  days: Day[]
  /** The oldest day shown, or null while nothing has loaded. */
  shownFrom: LocalDate | null
  /** Whether a day before the oldest shown may have doses (a med covers it): Show earlier. */
  more: boolean
  /** Whether the logs loaded are those of the range last asked for. */
  settled: boolean
}

/**
 * The past days of the last `pages` x 14, kept up to date. The logs load for whole days, from the
 * start of the oldest day shown to the start of today, so the query changes only with the day or
 * a new page, never on a tick of the clock. While more days load, the days already loaded stay.
 */
function useHistory(pages: number): HistoryData {
  const now = useNow()
  const tz = deviceTimeZone()
  const today = todayDate(now, tz)
  const meds = useMeds()
  const snoozes = useSnoozes()
  const timeFormat = useSetting('timeFormat')
  const logsFrom = localToUtc(addDays(today, -PAGE_DAYS * pages), '00:00', tz)
  const logsTo = localToUtc(today, '00:00', tz)
  const logs = useLogsFor(logsFrom, logsTo)

  // The latest logs loaded, and the range they cover: kept while a wider range loads.
  const [covered, setCovered] = useState<{ logs: DoseLog[]; from: number; to: number } | null>(null)
  if (logs !== undefined && covered?.logs !== logs) setCovered({ logs, from: logsFrom, to: logsTo })

  return useMemo(() => {
    const base = { now, tz, today, timeFormat, todayDoses: NONE } // a late log never ends a course
    if (meds === undefined || snoozes === undefined || covered === null) {
      return {
        ...base,
        loading: true,
        meds: NONE,
        logs: NONE,
        logsFrom,
        logsTo,
        snoozes: NONE,
        days: NONE,
        shownFrom: null,
        more: false,
        settled: false,
      }
    }
    const windowFrom = todayDate(covered.from, tz)
    const earliest = earliestDate(meds, NONE, tz)
    const shownFrom = earliest !== null && earliest > windowFrom ? earliest : windowFrom
    // Just after midnight, until the new yesterday's logs are in, that day waits: shown without
    // them, its taken doses would read Missed.
    const loadedTo = todayDate(covered.to, tz)
    const days: Day[] = []
    for (const row of rowsSince(meds, covered.logs, snoozes, tz, now, shownFrom)) {
      if (row.date >= loadedTo) continue
      const last = days.at(-1)
      if (last?.date === row.date) last.rows.push(row)
      else days.push({ date: row.date, rows: [row] })
    }
    return {
      ...base,
      loading: false,
      meds,
      logs: covered.logs,
      logsFrom: covered.from,
      logsTo: covered.to,
      snoozes,
      days,
      shownFrom,
      more: earliest !== null && earliest < windowFrom,
      settled: covered.from === logsFrom && covered.to === logsTo,
    }
  }, [now, tz, today, timeFormat, meds, snoozes, covered, logsFrom, logsTo])
}

/**
 * History (DESIGN.md §4): the past days, newest first, each with its date, how many doses were
 * taken, and its doses as on Today. A dose's row opens the log sheet, to log it late. Export
 * gives a printable report or a CSV file. Today is not here: it is on Today.
 */
export function HistoryScreen(): JSX.Element {
  const [pages, setPages] = useState(1)
  const data = useHistory(pages)
  const [sheetDose, setSheetDose] = useState<Dose | null>(null)
  const [exporting, setExporting] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  // R91: the days the pages last asked for must bring one with doses, before this date (null: any
  // day at all). Until they do, and while a med may cover an earlier day, another page is asked for.
  const [wantBelow, setWantBelow] = useState<LocalDate | null>(null)
  // Show earlier was pressed, asking for days before this date: once they are in, focus may have
  // to move on. Kept with the request, so an effect of an older render never takes it (a quick
  // second press can come before the first one's effect has run).
  const focusFor = useRef<{ below: LocalDate | null } | null>(null)

  const found = wantBelow === null ? data.days.length > 0 : data.days.some((day) => day.date < wantBelow)
  const done = !data.loading && data.settled && (found || !data.more)
  // Nothing in these weeks, but a med covers earlier ones: the next page is asked for at once.
  // Once asked, the data is not settled until it comes, so this asks once per page.
  if (!data.loading && data.settled && !found && data.more) setPages(pages + 1)

  useEffect(() => {
    if (!done || focusFor.current === null || focusFor.current.below !== wantBelow) return
    focusFor.current = null
    // Focus stays on Show earlier while it is there; once it is gone (no earlier days left), it
    // goes to the first new day's heading, so it is never lost.
    if (data.more) return
    const target = data.days.find((day) => wantBelow === null || day.date < wantBelow) ?? data.days.at(-1)
    if (target) root.current?.querySelector<HTMLElement>(`[data-date="${target.date}"]`)?.focus()
  }, [done, data, wantBelow])

  function showEarlier() {
    focusFor.current = { below: data.shownFrom }
    setWantBelow(data.shownFrom)
    setPages((count) => count + 1)
  }

  // Nothing drawn while the first days are looked for (a skeleton of them, if that takes over 300 ms);
  // then the days, or the line that there are none.
  const searching = data.loading || (!done && data.days.length === 0)
  const showSkeleton = useDelayed(searching)

  return (
    <div className="history" ref={root}>
      <Page title={copy.history.title} busy={searching}>
        {searching ? (
          showSkeleton ? (
            <HistorySkeleton />
          ) : null
        ) : data.days.length === 0 ? (
          <p className="history-empty">{copy.history.empty}</p>
        ) : (
          <>
            <div className="history-export">
              <Button variant="secondary" onPress={() => setExporting(true)}>
                {copy.history.export}
              </Button>
            </div>
            {data.days.map((day) => (
              <HistoryDay key={day.date} day={day} data={data} onOpen={setSheetDose} />
            ))}
            {data.more ? (
              <div className="history-earlier">
                <Button variant="secondary" onPress={showEarlier}>
                  {copy.history.showEarlier}
                </Button>
              </div>
            ) : null}
          </>
        )}
        <LogSheet dose={sheetDose} onClose={() => setSheetDose(null)} data={data} />
        <ExportSheet isOpen={exporting} onClose={() => setExporting(false)} data={data} />
      </Page>
    </div>
  )
}

/**
 * History while its first days are looked for, as a typical one: Export, then two days, each a heading
 * line and two dose rows, in the containers the loaded screen uses, so nothing jumps when they arrive.
 */
export function HistorySkeleton(): JSX.Element {
  return (
    <SkeletonGroup>
      <div className="history-export">
        <SkeletonBlock width="6rem" height="var(--target-min)" />
      </div>
      {Array.from({ length: 2 }, (_, index) => (
        <div key={index} className="history-day">
          <div className="history-day-head">
            <div className="history-day-title">
              <SkeletonBlock width="9rem" />
            </div>
            <p className="history-day-progress">
              <SkeletonBlock width="6rem" />
            </p>
          </div>
          <div className="dose-list">
            <DoseRowSkeleton />
            <DoseRowSkeleton />
          </div>
        </div>
      ))}
    </SkeletonGroup>
  )
}

/** One past day: "Friday, 4 December", "3 of 4 taken" (as-needed doses never count), and its doses. */
function HistoryDay({ day, data, onOpen }: { day: Day; data: HistoryData; onOpen: (dose: Dose) => void }): JSX.Element {
  const titleId = useId()
  const scheduled = day.rows.filter((row) => !isAsNeededRow(row)).map((row) => row.dose)
  const progress = dayProgress(scheduled)
  return (
    <section className="history-day" aria-labelledby={titleId}>
      <div className="history-day-head">
        {/* Focusable from script: Show earlier sends focus here once it is gone. */}
        <h2 id={titleId} className="history-day-title" tabIndex={-1} data-date={day.date}>
          {formatFullDate(day.date, data.today)}
        </h2>
        {progress.total > 0 ? <p className="history-day-progress">{copy.history.progress(progress.taken, progress.total)}</p> : null}
      </div>
      <ul className="dose-list">
        {day.rows.map((row) => (
          <li key={`${row.dose.med.id}|${row.dose.slotAt}`}>
            {isAsNeededRow(row) ? (
              <AsNeededRow dose={row.dose} tz={data.tz} timeFormat={data.timeFormat} />
            ) : (
              <DoseRow dose={row.dose} tz={data.tz} onPress={() => onOpen(row.dose)} />
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

/**
 * An as-needed dose: looks like a dose row, but is no button. Its time is the time it was taken,
 * and changing that would make it another dose (isAsNeededLog), so there is nothing to open.
 */
function AsNeededRow({ dose, tz, timeFormat }: { dose: Dose; tz: string; timeFormat: Settings['timeFormat'] }): JSX.Element {
  return (
    <div className="dose-row history-plain-row">
      <span className="dose-row-med">
        <MedIcon look={dose.med.look} label={null} />
        <span className="dose-row-text">
          <span className="dose-row-name" translate="no">
            {dose.med.name}
          </span>{' '}
          <span className="dose-row-meta">
            {formatAmount(dose.med.amount, dose.med.unit)} · <span className="history-nowrap">{copy.history.asNeeded}</span>
          </span>
        </span>
      </span>{' '}
      <StatusChip status="taken" time={formatTime(dose.log?.at ?? dose.slotAt, tz, timeFormat)} />
    </div>
  )
}

const RANGES = ['7', '30', 'all'] as const
type RangeChoice = (typeof RANGES)[number]
const rangeOf = (choice: RangeChoice): ExportRange => (choice === 'all' ? 'all' : choice === '7' ? 7 : 30)

/** Export: which days (Last 30 days at first), then a printable report or a CSV file. */
function ExportSheet({ isOpen, onClose, data }: { isOpen: boolean; onClose: () => void; data: HistoryData }): JSX.Element {
  return (
    <Sheet isOpen={isOpen} onClose={onClose} title={copy.history.exportTitle}>
      <ExportForm data={data} onDone={onClose} />
    </Sheet>
  )
}

function ExportForm({ data, onDone }: { data: HistoryData; onDone: () => void }): JSX.Element {
  const [choice, setChoice] = useState<RangeChoice>('30')
  const toast = useToast()
  const { today, tz } = data
  const range = rangeOf(choice)
  // The file's logs, loaded while the sheet is open: every day of the range, or every day there is.
  const first = firstDateOf(range, today, null)
  const logs = useLogsFor(first === null ? 0 : localToUtc(first, '00:00', tz), localToUtc(today, '00:00', tz))

  function report() {
    onDone()
    navigate({ name: 'report' }, { search: `?range=${choice}` })
  }

  function csv() {
    if (logs === undefined) return
    const rows = historyRows(data.meds, logs, tz, data.now, range, data.snoozes)
    const fileName = copy.history.fileName(today)
    download(new Blob([toCsv(rows, tz, data.timeFormat)], { type: 'text/csv;charset=utf-8' }), fileName)
    onDone()
    toast({ message: copy.history.saved(fileName) })
  }

  return (
    <div className="history-export-form">
      <ChoiceGroup
        label={copy.history.range}
        value={choice}
        onChange={setChoice}
        options={[
          { value: '7', label: copy.history.last7 },
          { value: '30', label: copy.history.last30 },
          { value: 'all', label: copy.history.everything },
        ]}
      />
      <div className="history-export-actions">
        <Button variant="primary" size="large" onPress={report}>
          {copy.history.printableReport}
        </Button>
        <div className="history-export-csv">
          <Button variant="secondary" onPress={csv} isDisabled={logs === undefined}>
            {copy.history.csvFile}
          </Button>
          <p className="history-export-hint">{copy.history.csvHint}</p>
        </div>
      </div>
    </div>
  )
}

/** How long a downloaded file's object URL is kept. */
const REVOKE_AFTER_MS = 40_000

/** Saves `blob` as `fileName` through a link made for the purpose, then lets the link and the blob go. */
function download(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.hidden = true
  document.body.append(link)
  try {
    link.click()
  } finally {
    link.remove()
    // WebKit, and an installed app, may read the file a while after the click: let it go after
    // 40 s, as FileSaver does.
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS)
  }
}
