import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NowProvider } from '../clock'
import { copy } from '../copy'
import { logDose } from '../data/logs'
import { db } from '../db/db'
import { formatFullDate, formatTime } from '../domain/format'
import type { Med } from '../domain/types'
import { resetTakeGuard } from '../features/doses/actions'
import { makeLog, makeMed, resetDb } from '../test/db'
import { ToastProvider } from '../ui/Toast'
import { HistoryScreen } from './History'

/** While on, every screen's logs stay as they were: a write is done but does not show yet. */
const frozen = vi.hoisted(() => ({ on: false, loading: false }))

// Counts the calls while keeping the real write: the double-tap test needs both. The logs can be
// held still (frozen), so a test can act between a write's end and its showing on screen, or never
// arriving (loading), which keeps History in its loading state as long as a test wants.
vi.mock('../data/logs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../data/logs')>()
  const { useRef } = await import('react')
  function useHeldLogs(from: number, to: number) {
    const live = actual.useLogsBetween(from, to)
    const held = useRef(live)
    if (!frozen.on) held.current = live
    return frozen.loading ? undefined : held.current
  }
  return { ...actual, logDose: vi.fn(actual.logDose), useLogsBetween: vi.fn(useHeldLogs) }
})

const TZ = 'Asia/Manila'
const TODAY = '2026-12-05'
/** An instant on the wall clock of Manila, on Saturday 5 December 2026 unless another date is given. */
const at = (time: string, date = TODAY): number => Date.parse(`${date}T${time}:00+08:00`)
const NOW = at('14:30')
const time = (ms: number): string => formatTime(ms, TZ, 'device')
/** Text as Testing Library reads it: every run of whitespace (the no-break space in a time too) one space. */
const text = (words: string): string => words.replace(/\s+/g, ' ')
const day = (date: string) => formatFullDate(date, TODAY)

const daily = (startDate: string, ...times: string[]): Med['periods'] => [
  { schedule: { kind: 'daily', times }, startDate, from: 0 },
]

const metformin = makeMed({ name: 'Metformin', periods: daily('2026-12-02', '08:00', '21:00') })

function renderHistory(now = NOW) {
  return render(
    <ToastProvider>
      <NowProvider value={now}>
        <HistoryScreen />
      </NowProvider>
    </ToastProvider>,
  )
}

const dayHeadings = () => screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)
const toast = () => document.querySelector('.toast[data-open]')
const logsOf = (medId: string) => db.doseLogs.where('medId').equals(medId).toArray()
/** The row of a dose on its day: its button, named by the med, the amount and the time. */
const row = (date: string, slotAt: number) =>
  within(screen.getByRole('region', { name: day(date) })).getByRole('button', { name: new RegExp(`^Metformin 1 tablet · ${time(slotAt).replace(/\s/, '\\s')}`) })

beforeEach(async () => {
  frozen.on = false
  frozen.loading = false
  await resetDb()
  resetTakeGuard() // the guard is app-wide (R74): no dose stays guarded from one test to the next
  vi.mocked(logDose).mockClear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('History: while the days load', () => {
  const title = () => screen.getByRole('heading', { level: 1, name: copy.history.title })
  const busyRegion = () => document.querySelector('[aria-busy]')
  const blocks = () => document.querySelectorAll('.skeleton')
  const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms))
  /**
   * Moves the fake clock on, 1 ms at a time: the live queries wait on a timer of their own, and
   * IndexedDB needs the real event loop between steps, so each step lets both get on.
   */
  const tick = async (ms: number) => {
    for (let spent = 0; spent < ms; spent++) await act(async () => void (await vi.advanceTimersByTimeAsync(1)))
  }
  const tree = () => (
    <ToastProvider>
      <NowProvider value={NOW}>
        <HistoryScreen />
      </NowProvider>
    </ToastProvider>
  )

  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows the title at once, two days of skeleton only after 300 ms, and neither them nor aria-busy once the days are in', async () => {
    await db.meds.add(metformin)
    frozen.loading = true
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }) // IndexedDB keeps its own clock
    const view = render(tree())

    expect(title()).toBeInTheDocument()
    expect(busyRegion()).toHaveAttribute('aria-busy', 'true')
    expect(busyRegion()).not.toContainElement(title())
    advance(299)
    expect(blocks()).toHaveLength(0)
    expect(title()).toBeInTheDocument()

    advance(1)
    // The loaded layout's own containers: Export, then two days, each a heading line and two dose rows.
    const group = document.querySelector('.skeleton-group')!
    expect(group).toHaveAttribute('aria-hidden', 'true')
    expect(busyRegion()).toContainElement(group as HTMLElement)
    expect(blocks().length).toBeGreaterThan(0)
    for (const block of blocks()) expect(group).toContainElement(block as HTMLElement)
    expect(group.querySelector('.history-export .skeleton')).not.toBeNull()
    const days = group.querySelectorAll('.history-day')
    expect(days).toHaveLength(2)
    for (const skeletonDay of days) {
      expect(skeletonDay.querySelector('.history-day-head .history-day-title .skeleton')).not.toBeNull()
      expect(skeletonDay.querySelector('.history-day-head .history-day-progress .skeleton')).not.toBeNull()
      expect(skeletonDay.querySelectorAll('.dose-list > .dose-row')).toHaveLength(2)
    }
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.queryByRole('region')).toBeNull()

    vi.useRealTimers()
    frozen.loading = false
    view.rerender(tree())

    await screen.findByRole('region', { name: day('2026-12-04') })
    expect(blocks()).toHaveLength(0)
    expect(document.querySelector('.skeleton-group')).toBeNull()
    expect(busyRegion()).toBeNull()
    expect(title()).toBeInTheDocument()
  })

  it('draws no skeleton at all when the days come within 300 ms, however long the screen then stays', async () => {
    await db.meds.add(metformin)
    frozen.loading = true
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const view = render(tree())
    await tick(299) // the days load behind the hold, and are let go 1 ms before the skeleton would show
    expect(blocks()).toHaveLength(0)

    frozen.loading = false // the clock stays fake: the 300 ms timer is still pending
    view.rerender(tree())
    expect(screen.getByRole('region', { name: day('2026-12-04') })).toBeInTheDocument() // a sync query: findBy's own wait would need the real clock
    expect(blocks()).toHaveLength(0)
    expect(busyRegion()).toBeNull()

    advance(5_000) // far past 300 ms: the wait is over, and nothing comes of it
    expect(blocks()).toHaveLength(0)
    expect(document.querySelector('.skeleton-group')).toBeNull()
    expect(busyRegion()).toBeNull()
  })
})

describe('History: the past days', () => {
  it('lists the past days newest first, each with its date and how many were taken; today is left out', async () => {
    await db.meds.add(metformin)
    await db.doseLogs.bulkAdd([
      makeLog({ medId: metformin.id, slotAt: at('08:00', '2026-12-04'), at: at('08:02', '2026-12-04') }),
      makeLog({ medId: metformin.id, slotAt: at('08:00'), at: at('08:05') }), // today's: on Today
    ])
    renderHistory()

    expect(screen.getByRole('heading', { level: 1, name: copy.history.title })).toBeInTheDocument()
    await screen.findByRole('heading', { level: 2, name: day('2026-12-04') })
    expect(dayHeadings()).toEqual([day('2026-12-04'), day('2026-12-03'), day('2026-12-02')])

    const yesterday = screen.getByRole('region', { name: day('2026-12-04') })
    expect(within(yesterday).getByText(copy.history.progress(1, 2))).toBeInTheDocument()
    expect(within(yesterday).getAllByRole('button').map((button) => text(button.textContent ?? ''))).toEqual([
      text(`Metformin 1 tablet · ${time(at('08:00'))} Taken ${time(at('08:02'))}`),
      text(`Metformin 1 tablet · ${time(at('21:00'))} Missed`),
    ])
    expect(within(screen.getByRole('region', { name: day('2026-12-03') })).getByText(copy.history.progress(0, 2))).toBeInTheDocument()
  })

  it('shows an as-needed dose as a plain row, not a button, and never counts it', async () => {
    const ibuprofen = makeMed({ name: 'Ibuprofen', periods: [{ schedule: { kind: 'asNeeded' }, startDate: '2026-12-01', from: 0 }] })
    await db.meds.bulkAdd([metformin, ibuprofen])
    await db.doseLogs.add(makeLog({ medId: ibuprofen.id, slotAt: at('15:00', '2026-12-04'), at: at('15:00', '2026-12-04') }))
    renderHistory()

    const yesterday = await screen.findByRole('region', { name: day('2026-12-04') })
    expect(within(yesterday).getByText('Ibuprofen').closest('.dose-row')).toHaveTextContent(
      text(`Ibuprofen 1 tablet · ${copy.history.asNeeded} Taken ${time(at('15:00'))}`),
    )
    expect(within(yesterday).queryByRole('button', { name: /Ibuprofen/ })).toBeNull()
    expect(within(yesterday).getByText('Ibuprofen').closest('button')).toBeNull()
    expect(within(yesterday).getByText(copy.history.progress(0, 2))).toBeInTheDocument()
  })

  it("after midnight, the new yesterday waits for its logs: its taken doses never read Missed meanwhile", async () => {
    await db.meds.add(metformin)
    await db.doseLogs.add(makeLog({ medId: metformin.id, slotAt: at('08:00'), at: at('08:05') }))
    const tree = (now: number) => (
      <ToastProvider>
        <NowProvider value={now}>
          <HistoryScreen />
        </NowProvider>
      </ToastProvider>
    )
    const view = render(tree(at('23:50')))
    await screen.findByRole('heading', { level: 2, name: day('2026-12-04') })

    frozen.on = true // the logs of the new range are slow to come
    view.rerender(tree(at('00:10', '2026-12-06')))
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(screen.queryByRole('heading', { level: 2, name: day(TODAY) })).toBeNull()

    frozen.on = false
    view.rerender(tree(at('00:11', '2026-12-06')))
    const saturday = await screen.findByRole('region', { name: day(TODAY) })
    expect(within(saturday).getByText(copy.history.progress(1, 2))).toBeInTheDocument()
  })

  it('says there is nothing yet, with no Export, when no past day has a dose', async () => {
    await db.meds.add(makeMed({ periods: daily(TODAY, '08:00') }))
    renderHistory()

    expect(await screen.findByText(copy.history.empty)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: copy.history.export })).toBeNull()
  })

  it('an as-needed med never logged: nothing yet, no Export, no Show earlier, once its first day is reached (R91)', async () => {
    const start = '2026-11-05' // 30 days ago
    await db.meds.add(makeMed({ name: 'Ibuprofen', periods: [{ schedule: { kind: 'asNeeded' }, startDate: start, from: 0 }] }))
    renderHistory()

    expect(await screen.findByText(copy.history.empty)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: copy.history.export })).toBeNull()
    expect(screen.queryByRole('button', { name: copy.history.showEarlier })).toBeNull()
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull()
  })

  it('reaches an earlier course across weeks with no dose in one Show earlier, and focuses its last day (R91)', async () => {
    const october = makeMed({
      name: 'Amoxicillin',
      status: 'finished',
      periods: [{ schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-10-01', endDate: '2026-10-05', from: 0, to: at('20:00', '2026-10-05') }],
    })
    await db.meds.bulkAdd([october, makeMed({ name: 'Metformin', periods: daily('2026-12-01', '08:00') })])
    renderHistory()

    await screen.findByRole('heading', { level: 2, name: day('2026-12-04') })
    expect(dayHeadings()).toHaveLength(4) // 1 to 4 December
    fireEvent.click(screen.getByRole('button', { name: copy.history.showEarlier }))

    await screen.findByRole('heading', { level: 2, name: day('2026-10-05') })
    expect(dayHeadings()).toEqual(['2026-12-04', '2026-12-03', '2026-12-02', '2026-12-01', '2026-10-05', '2026-10-04', '2026-10-03', '2026-10-02', '2026-10-01'].map(day))
    expect(screen.queryByRole('button', { name: copy.history.showEarlier })).toBeNull()
    expect(screen.queryByText(copy.history.empty)).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2, name: day('2026-10-05') })))
  })

  it('opens on the latest days that have doses, however long ago (R91)', async () => {
    const october = makeMed({
      name: 'Amoxicillin',
      status: 'finished',
      periods: [{ schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-10-01', endDate: '2026-10-02', from: 0, to: at('20:00', '2026-10-02') }],
    })
    await db.meds.add(october)
    renderHistory()

    await screen.findByRole('heading', { level: 2, name: day('2026-10-02') })
    expect(dayHeadings()).toEqual([day('2026-10-02'), day('2026-10-01')])
    expect(screen.getByRole('button', { name: copy.history.export })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: copy.history.showEarlier })).toBeNull()
  })

  it('shows 14 days, then 14 more for each Show earlier; focus stays on the button, then goes to the first new day', async () => {
    await db.meds.add(makeMed({ name: 'Metformin', periods: daily('2026-10-01', '08:00') })) // 65 past days
    renderHistory()

    await screen.findByRole('heading', { level: 2, name: day('2026-12-04') })
    expect(dayHeadings()).toHaveLength(14)
    expect(dayHeadings().at(-1)).toBe(day('2026-11-21'))

    const earlier = screen.getByRole('button', { name: copy.history.showEarlier })
    act(() => earlier.focus())
    fireEvent.click(earlier)
    await screen.findByRole('heading', { level: 2, name: day('2026-11-20') })
    expect(dayHeadings()).toHaveLength(28)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: copy.history.showEarlier }))

    for (const oldest of ['2026-10-24', '2026-10-10']) {
      fireEvent.click(screen.getByRole('button', { name: copy.history.showEarlier }))
      await screen.findByRole('heading', { level: 2, name: day(oldest) })
    }
    fireEvent.click(screen.getByRole('button', { name: copy.history.showEarlier }))
    await screen.findByRole('heading', { level: 2, name: day('2026-10-01') })

    expect(dayHeadings()).toHaveLength(65)
    expect(screen.queryByRole('button', { name: copy.history.showEarlier })).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2, name: day('2026-10-09') })))
  })
})

describe('History: logging a past dose late', () => {
  it('a missed dose of three days ago opens the log sheet; Taken logs it on its own day and the row says so', async () => {
    // Its last day is today: a late log of an earlier dose never finishes the course.
    const course = makeMed({
      name: 'Metformin',
      periods: [{ schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-12-01', endDate: TODAY, from: 0 }],
    })
    await db.meds.add(course)
    renderHistory()

    await screen.findByRole('heading', { level: 2, name: day('2026-12-02') })
    fireEvent.click(row('2026-12-02', at('08:00', '2026-12-02')))
    const sheet = await screen.findByRole('dialog', { name: copy.today.sheetTitle('Metformin', time(at('08:00'))) })
    fireEvent.click(within(sheet).getByRole('button', { name: copy.today.markTaken }))

    // The field starts at now's time of day, 2:30 PM: on the dose's own date, the latest that has passed.
    await waitFor(async () =>
      expect(await logsOf(course.id)).toMatchObject([{ slotAt: at('08:00', '2026-12-02'), action: 'taken', at: at('14:30', '2026-12-02') }]),
    )
    await waitFor(() => expect(toast()).toHaveTextContent(text(copy.today.logged(time(at('14:30'))))))
    const past = screen.getByRole('region', { name: day('2026-12-02') })
    await waitFor(() => expect(within(past).getByRole('button')).toHaveTextContent(text(`Taken ${time(at('14:30'))}`)))
    expect((await db.meds.get(course.id))?.status).toBe('active')
  })

  it('a second Taken for a past dose before its write shows writes nothing: History guards it (R87)', async () => {
    await db.meds.add(metformin)
    renderHistory()

    await screen.findByRole('heading', { level: 2, name: day('2026-12-02') })
    const slotAt = at('08:00', '2026-12-02')
    frozen.on = true // the write will be done, but not show in History yet
    try {
      fireEvent.click(row('2026-12-02', slotAt))
      fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: copy.today.markTaken }))
      await waitFor(() => expect(toast()).not.toBeNull()) // written
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
      expect(row('2026-12-02', slotAt)).toHaveTextContent(copy.status.missed) // not shown yet

      fireEvent.click(row('2026-12-02', slotAt))
      fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: copy.today.markTaken }))
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
      expect(logDose).toHaveBeenCalledTimes(1)
    } finally {
      frozen.on = false
    }
  })

  it('a double tap on Taken writes once', async () => {
    await db.meds.add(metformin)
    renderHistory()

    await screen.findByRole('heading', { level: 2, name: day('2026-12-02') })
    const slotAt = at('08:00', '2026-12-02')
    for (let tap = 0; tap < 2; tap += 1) {
      fireEvent.click(row('2026-12-02', slotAt))
      fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: copy.today.markTaken }))
    }

    await waitFor(() => expect(row('2026-12-02', slotAt)).toHaveTextContent(copy.status.taken))
    expect(logDose).toHaveBeenCalledTimes(1)
    expect(await logsOf(metformin.id)).toHaveLength(1)
  })
})

describe('History: export', () => {
  beforeEach(async () => {
    await db.meds.add(metformin)
  })

  it('Export opens a sheet with the days to take, Last 30 days by default; Printable report opens the report', async () => {
    renderHistory()

    fireEvent.click(await screen.findByRole('button', { name: copy.history.export }))
    const sheet = await screen.findByRole('dialog', { name: copy.history.exportTitle })
    const range = within(sheet).getByRole('radiogroup', { name: copy.history.range })
    expect(within(range).getAllByRole('radio').map((radio) => radio.closest('label')?.textContent)).toEqual([
      copy.history.last7,
      copy.history.last30,
      copy.history.everything,
    ])
    expect(within(range).getByRole('radio', { name: copy.history.last30 })).toBeChecked()
    expect(within(sheet).getByText(copy.history.csvHint)).toBeInTheDocument() // under CSV file (J)

    fireEvent.click(within(range).getByRole('radio', { name: copy.history.last7 }))
    fireEvent.click(within(sheet).getByRole('button', { name: copy.history.printableReport }))

    expect(location.pathname + location.search).toBe('/history/report?range=7')
  })

  it('CSV file downloads tabs-meds-history-<today>.csv from a blob, frees its URL, and says so', async () => {
    await db.doseLogs.add(makeLog({ medId: metformin.id, slotAt: at('08:00', '2026-12-04'), at: at('08:02', '2026-12-04') }))
    const blobs: Blob[] = []
    URL.createObjectURL = vi.fn((blob: Blob) => {
      blobs.push(blob)
      return 'blob:history'
    })
    URL.revokeObjectURL = vi.fn()
    const clicked: { href: string; download: string }[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({ href: this.getAttribute('href') ?? '', download: this.download })
    })
    renderHistory()

    fireEvent.click(await screen.findByRole('button', { name: copy.history.export }))
    const sheet = await screen.findByRole('dialog', { name: copy.history.exportTitle })
    fireEvent.click(within(sheet).getByRole('radio', { name: copy.history.everything }))
    const csvFile = within(sheet).getByRole('button', { name: copy.history.csvFile })
    await waitFor(() => expect(csvFile).toBeEnabled()) // once every day's logs are in
    const timers = vi.spyOn(globalThis, 'setTimeout')
    fireEvent.click(csvFile)

    const fileName = copy.history.fileName(TODAY)
    await waitFor(() => expect(clicked).toEqual([{ href: 'blob:history', download: fileName }]))
    // The URL is let go 40 s later, as FileSaver does: WebKit and installed apps read it late (C).
    const revoke = timers.mock.calls.find(([, delay]) => delay === 40_000)
    expect(revoke).toBeDefined()
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
    const revokeLater = revoke?.[0] as () => void
    revokeLater()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:history')
    expect(blobs[0].type).toBe('text/csv;charset=utf-8')
    // Read as bytes: Blob.text() would drop the BOM it is meant to show.
    const csv = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await blobs[0].arrayBuffer())
    expect(csv.startsWith(`${String.fromCharCode(0xfeff)}Date,Scheduled time,Med,Amount,Status,Taken at\r\n`)).toBe(true)
    const plain = (ms: number) => time(ms).replace(/\s/g, ' ') // a plain space in the file (R39)
    expect(csv).toContain(`2026-12-04,${plain(at('08:00'))},Metformin,1 tablet,Taken,${plain(at('08:02'))}\r\n`)
    expect(csv).toContain(`2026-12-02,${plain(at('08:00'))},Metformin,1 tablet,Missed,\r\n`) // Everything: from the first day
    await waitFor(() => expect(toast()).toHaveTextContent(copy.history.saved(fileName)))
    expect(document.querySelector('a[download]')).toBeNull() // the temporary link is gone
  })
})
