import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NowProvider } from '../../clock'
import { copy } from '../../copy'
import { db } from '../../db/db'
import { formatFullDate, formatTime } from '../../text/format'
import type { DoseLog, Med } from '../../domain/types'
import { logAsNeeded, logDose } from '../../data/logs'
import { inAppNotifier } from '../../notify/notifier'
import { TodayScreen } from '../../screens/Today'
import { makeLog, makeMed, makeSnooze, resetDb } from '../../test/db'
import { ToastProvider } from '../../ui/Toast'
import { CONFIRM_MS } from '../../ui/motion'
import { pressClock, SETTLE_MS } from './pressGuard'
import { InAppReminder } from './InAppReminder'

/**
 * While `loading` is on, the logs never arrive: the screen stays in its loading state until a test
 * lets them go. While `copies` is on, only the first query of the logs gets them (the screen's own):
 * any other copy of them, started later, is still loading, as it can be on a slow phone.
 */
const hold = vi.hoisted(() => ({ loading: false, copies: false, started: 0 }))

// Counts the calls while keeping the real write: the double-tap test needs both. The logs can be
// held back (hold), which keeps Today loading as long as a test wants.
vi.mock('../../data/logs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/logs')>()
  const { useState } = await import('react')
  const useLogsBetween: typeof actual.useLogsBetween = (from, to) => {
    const logs = actual.useLogsBetween(from, to)
    const [index] = useState(() => hold.started++)
    return hold.loading || (hold.copies && index > 0) ? undefined : logs
  }
  return { ...actual, logDose: vi.fn(actual.logDose), logAsNeeded: vi.fn(actual.logAsNeeded), useLogsBetween }
})

const TZ = 'Asia/Manila'
/** An instant on the wall clock of Manila, on Saturday 5 December 2026 unless another date is given. */
const at = (time: string, date = '2026-12-05'): number => Date.parse(`${date}T${time}:00+08:00`)
const time = (ms: number): string => formatTime(ms, TZ, 'device')
/** Text as Testing Library reads it: every run of whitespace (the no-break space in a time too) one space. */
const text = (words: string): string => words.replace(/\s+/g, ' ')
const MIN = 60_000

const daily = (...times: string[]): Med['periods'] => [{ schedule: { kind: 'daily', times }, startDate: '2026-12-01', from: 0 }]

const metformin = makeMed({ name: 'Metformin', periods: daily('08:00', '21:00') })
const vitaminD = makeMed({ name: 'Vitamin D', unit: 'capsule', look: { shape: 'capsule', color: 'yellow' }, periods: daily('08:00') })
const amlodipine = makeMed({ name: 'Amlodipine', note: 'after lunch', periods: daily('13:00') })

function tree(now: number) {
  return (
    <ToastProvider>
      <NowProvider value={now}>
        <TodayScreen />
      </NowProvider>
    </ToastProvider>
  )
}

/** Renders Today at `now`; `setNow` moves the clock. */
function renderToday(now: number) {
  const view = render(tree(now))
  return { ...view, setNow: (next: number) => view.rerender(tree(next)) }
}

const nextCard = () => screen.getByRole('region', { name: /^Next/ })
const findNextCard = () => screen.findByRole('region', { name: /^Next/ })
const row = (name: RegExp) => screen.getByRole('button', { name })
const toast = () => document.querySelector('.toast[data-open]')
const pressUndo = () => fireEvent.click(within(toast() as HTMLElement).getByRole('button', { name: copy.common.undo }))
const logsOf = (medId: string) => db.doseLogs.where('medId').equals(medId).toArray()

beforeEach(async () => {
  hold.loading = false
  hold.copies = false
  hold.started = 0
  await resetDb()
  vi.mocked(logDose).mockClear()
  vi.mocked(logAsNeeded).mockClear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Today: the header', () => {
  it('shows the date above the title, and how many doses are taken in words and as a progress bar', async () => {
    await db.meds.bulkAdd([metformin, vitaminD, amlodipine])
    await db.doseLogs.bulkAdd([
      makeLog({ medId: metformin.id, slotAt: at('08:00'), at: at('08:02') }),
      makeLog({ medId: vitaminD.id, slotAt: at('08:00'), at: at('08:03') }),
    ])
    renderToday(at('13:05'))

    expect(screen.getByRole('heading', { level: 1, name: copy.today.title })).toBeInTheDocument()
    expect(screen.getByText(formatFullDate('2026-12-05', '2026-12-05'))).toBeInTheDocument()
    const bar = await screen.findByRole('progressbar', { name: copy.today.progress(2, 4) })
    expect(bar).toHaveAttribute('aria-valuenow', '2')
    expect(bar).toHaveAttribute('aria-valuemax', '4')
    expect(bar).toHaveAttribute('aria-valuetext', copy.today.progress(2, 4))
  })
})

describe('Today: while the data loads', () => {
  const title = () => screen.getByRole('heading', { level: 1, name: copy.today.title })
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

  beforeEach(() => {
    hold.loading = true
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows the title at once, a skeleton of the screen only after 300 ms, and neither it nor aria-busy once the data is in', async () => {
    await db.meds.bulkAdd([metformin, vitaminD])
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }) // IndexedDB keeps its own clock
    const { setNow } = renderToday(at('13:05'))

    // From the first render: the title and the date, in a region that is busy; nothing drawn yet.
    expect(title()).toBeInTheDocument()
    expect(screen.getByText(formatFullDate('2026-12-05', '2026-12-05'))).toBeInTheDocument()
    expect(busyRegion()).toHaveAttribute('aria-busy', 'true')
    expect(busyRegion()).not.toContainElement(title())
    advance(299)
    expect(blocks()).toHaveLength(0)
    expect(title()).toBeInTheDocument()

    advance(1)
    // The blocks are the loaded layout's own containers: the progress, the Next card, three dose rows.
    const group = document.querySelector('.skeleton-group')!
    expect(group).toHaveAttribute('aria-hidden', 'true')
    expect(busyRegion()).toContainElement(group as HTMLElement)
    expect(blocks().length).toBeGreaterThan(0)
    for (const block of blocks()) expect(group).toContainElement(block as HTMLElement)
    expect(group.querySelector('.today-progress .progress-bar')).not.toBeNull()
    expect(group.querySelector('.today-progress .progress-words')).not.toBeNull()
    expect(group.querySelector('.next-card .next-head .next-title')).not.toBeNull()
    expect(group.querySelector('.next-card .next-med .next-med-name')).not.toBeNull()
    expect(group.querySelector('.next-card .next-actions')).not.toBeNull()
    expect(group.querySelectorAll('.dose-list > .dose-row')).toHaveLength(3)
    expect(screen.queryByRole('button')).toBeNull() // a picture of the screen: nothing to press
    expect(screen.queryByRole('region')).toBeNull()

    vi.useRealTimers()
    hold.loading = false
    setNow(at('13:05'))

    await findNextCard()
    expect(blocks()).toHaveLength(0)
    expect(document.querySelector('.skeleton-group')).toBeNull()
    expect(busyRegion()).toBeNull()
    expect(title()).toBeInTheDocument()
  })

  it('draws no skeleton at all when the data comes within 300 ms, however long the screen then stays', async () => {
    await db.meds.bulkAdd([metformin, vitaminD])
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { setNow } = renderToday(at('13:05'))
    await tick(299) // the data loads behind the hold, and is let go 1 ms before the skeleton would show
    expect(blocks()).toHaveLength(0)

    hold.loading = false // the clock stays fake: the 300 ms timer is still pending
    setNow(at('13:05'))
    expect(nextCard()).toBeInTheDocument() // a sync query: findBy's own wait would need the real clock
    expect(blocks()).toHaveLength(0)
    expect(busyRegion()).toBeNull()

    advance(5_000) // far past 300 ms: the wait is over, and nothing comes of it
    expect(blocks()).toHaveLength(0)
    expect(document.querySelector('.skeleton-group')).toBeNull()
    expect(busyRegion()).toBeNull()
  })
})

describe('Today: the Next card', () => {
  it('shows a dose due now with its note, a big Take and Snooze, and no Skip', async () => {
    await db.meds.bulkAdd([amlodipine])
    renderToday(at('13:05'))

    const card = await findNextCard()
    expect(card).toHaveAccessibleName(copy.today.next(time(at('13:00'))))
    expect(within(card).getByText('Amlodipine', { ignore: '.visually-hidden' })).toBeInTheDocument()
    expect(within(card).getByText('1 tablet')).toBeInTheDocument()
    expect(within(card).getByText('after lunch')).toBeInTheDocument()
    const take = within(card).getByRole('button', { name: /^Take/ })
    expect(take).toHaveClass('button-large')
    expect(within(card).getByRole('button', { name: copy.today.snooze })).toBeInTheDocument()
    expect(within(card).queryByRole('button', { name: /skip/i })).toBeNull()
    expect(within(card).queryByRole('button', { name: copy.today.takeAll })).toBeNull()
  })

  it('lists two meds at the same minute on one card, each with Take, plus Take all; no Snooze before the time', async () => {
    await db.meds.bulkAdd([metformin, vitaminD])
    renderToday(at('07:00'))

    const card = await findNextCard()
    expect(card).toHaveAccessibleName(copy.today.next(time(at('08:00'))))
    expect(screen.getAllByRole('region', { name: /^Next/ })).toHaveLength(1)
    expect(within(card).getByRole('button', { name: 'Take Metformin' })).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: 'Take Vitamin D' })).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: copy.today.takeAll })).toBeInTheDocument()
    expect(within(card).queryByRole('button', { name: copy.today.snooze })).toBeNull()
  })

  it('Take logs the dose at now, says so in a toast, and Undo takes it back', async () => {
    const cancelSnooze = vi.spyOn(inAppNotifier, 'cancelSnooze')
    const snooze = vi.spyOn(inAppNotifier, 'snooze')
    const pending = makeSnooze({ medId: amlodipine.id, slotAt: at('13:00'), fireAt: at('13:10') })
    await db.meds.bulkAdd([amlodipine])
    await db.snoozes.add(pending)
    const now = at('13:05')
    renderToday(now)

    fireEvent.click(within(await findNextCard()).getByRole('button', { name: /^Take/ }))

    await waitFor(() => expect(toast()).toHaveTextContent(text(copy.today.logged(time(now)))))
    expect(await logsOf(amlodipine.id)).toMatchObject([{ slotAt: at('13:00'), action: 'taken', at: now }])
    expect(cancelSnooze).toHaveBeenCalledWith(pending.id)

    pressUndo()
    await waitFor(async () => expect(await logsOf(amlodipine.id)).toEqual([]))
    // The restored snooze still lies ahead, so the notifier gets it back.
    await waitFor(() => expect(snooze).toHaveBeenCalledWith(pending))
  })

  it('Take all logs every med of the card, with one toast and one Undo that takes them all back', async () => {
    await db.meds.bulkAdd([metformin, vitaminD])
    const now = at('08:05')
    renderToday(now)

    fireEvent.click(within(await findNextCard()).getByRole('button', { name: copy.today.takeAll }))

    await waitFor(() => expect(toast()).toHaveTextContent(text(copy.today.logged(time(now)))))
    expect(await db.doseLogs.toArray()).toHaveLength(2)
    expect(vi.mocked(logDose)).toHaveBeenCalledTimes(2)
    expect(await db.doseLogs.toArray()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ medId: metformin.id, slotAt: at('08:00'), at: now }),
        expect.objectContaining({ medId: vitaminD.id, slotAt: at('08:00'), at: now }),
      ]),
    )

    pressUndo()
    await waitFor(async () => expect(await db.doseLogs.toArray()).toEqual([]))
  })

  it('a double tap on Take logs once, and Undo leaves the dose untaken (Review Focus 4)', async () => {
    await db.meds.bulkAdd([amlodipine])
    renderToday(at('13:05'))

    const take = within(await findNextCard()).getByRole('button', { name: /^Take/ })
    fireEvent.click(take)
    fireEvent.click(take)

    await waitFor(() => expect(toast()).toHaveTextContent(text(copy.today.logged(time(at('13:05'))))))
    expect(vi.mocked(logDose)).toHaveBeenCalledTimes(1)
    expect(await logsOf(amlodipine.id)).toHaveLength(1)

    pressUndo()
    await waitFor(async () => expect(await logsOf(amlodipine.id)).toEqual([]))
    await waitFor(() => expect(row(/^Amlodipine/)).toHaveTextContent(copy.status.due))
  })

  it('a second tap on Take once the card shows the next dose, within 600 ms, logs nothing; one after that logs it (R120)', async () => {
    const press = mockPressClock()
    await db.meds.bulkAdd([vitaminD, amlodipine])
    renderToday(at('08:05'))

    const take = within(await findNextCard()).getByRole('button', { name: /^Take/ })
    fireEvent.click(take)
    // The first write shows: its toast, and the card offers 1 PM's Amlodipine under the same Take.
    await waitFor(() => expect(toast()).toHaveTextContent(text(copy.today.logged(time(at('08:05'))))))
    await waitFor(() => expect(nextCard()).toHaveAccessibleName(copy.today.next(time(at('13:00')))))
    expect(within(nextCard()).getByRole('button', { name: /^Take/ })).toBe(take) // the same button, never remounted

    press.advance(300) // a tap 300 ms after the change
    fireEvent.click(take)
    await settle()
    expect(vi.mocked(logDose)).toHaveBeenCalledTimes(1)
    expect(await logsOf(amlodipine.id)).toEqual([])

    press.advance(300) // 600 ms after the change: a tap now is meant for the dose the card shows
    fireEvent.click(take)
    await waitFor(async () => expect(await logsOf(amlodipine.id)).toMatchObject([{ slotAt: at('13:00'), action: 'taken' }]))
  })

  it('Take all, then Snooze or Take on the next card within 600 ms, does nothing to that dose (R120)', async () => {
    const press = mockPressClock()
    const losartan = makeMed({ name: 'Losartan', periods: daily('08:01') })
    await db.meds.bulkAdd([metformin, vitaminD, losartan])
    renderToday(at('08:05'))

    fireEvent.click(within(await findNextCard()).getByRole('button', { name: copy.today.takeAll }))
    await waitFor(() => expect(nextCard()).toHaveAccessibleName(copy.today.next(time(at('08:01')))))

    press.advance(300)
    fireEvent.click(within(nextCard()).getByRole('button', { name: copy.today.snooze }))
    fireEvent.click(within(nextCard()).getByRole('button', { name: /^Take/ }))
    await settle()
    expect(await db.snoozes.toArray()).toEqual([])
    expect(await logsOf(losartan.id)).toEqual([])

    press.advance(300)
    fireEvent.click(within(nextCard()).getByRole('button', { name: copy.today.snooze }))
    await waitFor(async () => expect(await db.snoozes.toArray()).toMatchObject([{ medId: losartan.id, slotAt: at('08:01') }]))
  })

  it("Take on one med of a card, then another's own Take within 600 ms, logs both: only that button's dose counts (R120)", async () => {
    const press = mockPressClock()
    const losartan = makeMed({ name: 'Losartan', periods: daily('08:00') })
    await db.meds.bulkAdd([metformin, vitaminD, losartan])
    renderToday(at('08:05'))

    fireEvent.click(within(await findNextCard()).getByRole('button', { name: 'Take Metformin' }))
    // Metformin's write shows: it leaves the card; Vitamin D and Losartan stay, each under its own Take.
    await waitFor(() => expect(within(nextCard()).queryByRole('button', { name: 'Take Metformin' })).toBeNull())
    expect(within(nextCard()).getByRole('button', { name: copy.today.takeAll })).toBeInTheDocument()

    press.advance(300)
    fireEvent.click(within(nextCard()).getByRole('button', { name: 'Take Vitamin D' }))
    await waitFor(async () => expect(await logsOf(vitaminD.id)).toMatchObject([{ slotAt: at('08:00'), action: 'taken' }]))
  })

  it('Take on the card and on the reminder at the same moment logs once, and Undo leaves the dose untaken (R74)', async () => {
    await db.meds.bulkAdd([amlodipine])
    const both = (now: number) => (
      <ToastProvider>
        <NowProvider value={now}>
          <InAppReminder />
          <TodayScreen />
        </NowProvider>
      </ToastProvider>
    )
    const { rerender } = render(both(at('12:59')))
    await findNextCard()
    rerender(both(at('13:00') + 30_000))
    const reminder = await screen.findByRole('region', { name: copy.today.timeFor('Amlodipine', '1 tablet') })

    fireEvent.click(within(nextCard()).getByRole('button', { name: /^Take/ }))
    fireEvent.click(within(reminder).getByRole('button', { name: copy.today.take }))

    await waitFor(() => expect(toast()).toHaveTextContent(text(copy.today.logged(time(at('13:00') + 30_000)))))
    expect(vi.mocked(logDose)).toHaveBeenCalledTimes(1)
    pressUndo()
    await waitFor(async () => expect(await logsOf(amlodipine.id)).toEqual([]))
  })

  it('Snooze keeps the dose Due now 70 minutes after its time (Review Focus 1); Undo removes the snooze', async () => {
    const notifierSnooze = vi.spyOn(inAppNotifier, 'snooze')
    const cancelSnooze = vi.spyOn(inAppNotifier, 'cancelSnooze')
    await db.meds.bulkAdd([amlodipine])
    const { setNow } = renderToday(at('13:05'))

    fireEvent.click(within(await findNextCard()).getByRole('button', { name: copy.today.snooze }))

    await waitFor(() => expect(toast()).toHaveTextContent(text(copy.today.snoozed(time(at('13:15'))))))
    const [snoozed] = await db.snoozes.toArray()
    expect(snoozed).toMatchObject({ medId: amlodipine.id, slotAt: at('13:00'), fireAt: at('13:15') })
    expect(notifierSnooze).toHaveBeenCalledWith(snoozed)

    setNow(at('13:00') + 70 * MIN)
    await waitFor(() => expect(row(/^Amlodipine/)).toHaveTextContent(copy.status.due))
    expect(row(/^Amlodipine/)).not.toHaveTextContent(copy.status.missed)

    pressUndo()
    await waitFor(async () => expect(await db.snoozes.toArray()).toEqual([]))
    expect(cancelSnooze).toHaveBeenCalledWith(snoozed.id)
  })

  it('Snooze on a card of two meds snoozes both, and one Undo removes both snoozes', async () => {
    await db.meds.bulkAdd([metformin, vitaminD])
    renderToday(at('08:05'))

    fireEvent.click(within(await findNextCard()).getByRole('button', { name: copy.today.snooze }))

    await waitFor(async () => expect(await db.snoozes.toArray()).toHaveLength(2))
    pressUndo()
    await waitFor(async () => expect(await db.snoozes.toArray()).toEqual([]))
  })

  it("shows yesterday's 23:30 dose snoozed past midnight, though the day's list leaves it out (R55)", async () => {
    const late = makeMed({ name: 'Losartan', periods: daily('23:30') })
    await db.meds.bulkAdd([late])
    await db.snoozes.add(makeSnooze({ medId: late.id, slotAt: at('23:30', '2026-12-04'), fireAt: at('00:10') }))
    renderToday(at('00:05'))

    const card = await findNextCard()
    expect(card).toHaveAccessibleName(copy.today.next(time(at('23:30', '2026-12-04'))))
    expect(within(card).getByText('Losartan', { ignore: '.visually-hidden' })).toBeInTheDocument()
    const rows = within(screen.getByRole('region', { name: copy.today.allDoses })).getAllByRole('button')
    expect(rows).toHaveLength(1) // today's 23:30 only
    expect(rows[0]).toHaveTextContent(copy.status.later)
  })
})

describe("Today: Take's check, once the dose is saved", () => {
  const check = () => document.querySelector('.next-taken')
  const shownNext = (slot: string) => waitFor(() => expect(nextCard()).toHaveAccessibleName(copy.today.next(time(at(slot)))))
  const take = () => within(nextCard()).getByRole('button', { name: /^Take/ })

  it('shows over the big button as the next dose comes in, hidden from screen readers, then goes', async () => {
    await db.meds.bulkAdd([vitaminD, amlodipine])
    renderToday(at('08:05'))
    await findNextCard()
    expect(check()).toBeNull()

    fireEvent.click(take())
    await waitFor(() => expect(check()).toBeInTheDocument())

    expect(nextCard()).toHaveAccessibleName(copy.today.next(time(at('13:00'))))
    expect(take()).toContainElement(check() as HTMLElement)
    expect(check()).toHaveAttribute('aria-hidden', 'true')
    expect(take()).toHaveAccessibleName(`${copy.today.take} Amlodipine`)
    await waitFor(() => expect(check()).toBeNull())
    expect(take()).toBeInTheDocument()
  })

  it('is gone before the button takes presses again', () => {
    expect(CONFIRM_MS).toBeLessThan(SETTLE_MS)
  })

  it('goes at once on Undo, so it never covers a dose still to take', async () => {
    await db.meds.bulkAdd([vitaminD, amlodipine])
    renderToday(at('08:05'))
    await findNextCard()
    let coversUntaken = false
    const watch = new MutationObserver(() => {
      if (check()?.closest('.next-card')?.textContent?.includes('Vitamin D')) coversUntaken = true
    })
    watch.observe(document.body, { childList: true, subtree: true, characterData: true })

    fireEvent.click(take())
    await waitFor(() => expect(check()).toBeInTheDocument())
    await waitFor(() => expect(toast()).toBeInTheDocument())
    pressUndo()
    await shownNext('08:00')

    expect(check()).toBeNull()
    watch.disconnect()
    expect(coversUntaken).toBe(false)
  })

  it('does not show for a Take that fails, a skip or a dose logged from its sheet', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(logDose).mockRejectedValueOnce(new DOMException('full', 'QuotaExceededError'))
    await db.meds.bulkAdd([metformin, amlodipine])
    renderToday(at('08:05'))
    await findNextCard()
    let seen = false
    const watch = new MutationObserver(() => {
      if (check()) seen = true
    })
    watch.observe(document.body, { childList: true, subtree: true })

    fireEvent.click(take())
    await waitFor(() => expect(toast()).toHaveTextContent(copy.today.writeFailed))
    await settle()

    fireEvent.click(row(/^Metformin.*8:00/))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: copy.today.markSkipped }))
    await shownNext('13:00')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    fireEvent.click(row(/^Amlodipine/))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: copy.today.markTaken }))
    await shownNext('21:00')
    await settle()

    watch.disconnect()
    expect(seen).toBe(false)
  })
})

describe('Today: taps, Undo and the notifier', () => {
  it('a failed Take says so, logs the kind only, and leaves Take ready to try again (R85)', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(logDose).mockRejectedValueOnce(new DOMException('full', 'QuotaExceededError'))
    await db.meds.bulkAdd([amlodipine])
    renderToday(at('13:05'))

    const take = within(await findNextCard()).getByRole('button', { name: /^Take/ })
    fireEvent.click(take)
    await waitFor(() => expect(toast()).toHaveTextContent(copy.today.writeFailed))
    expectLoggedByKind(error, 'Amlodipine')
    expect(await logsOf(amlodipine.id)).toEqual([])

    await waitFor(() => expect(take).toBeEnabled())
    fireEvent.click(take)
    await waitFor(async () => expect(await logsOf(amlodipine.id)).toHaveLength(1))
  })

  it("a failed Undo shows the kit's message and logs the kind only (R85, R86)", async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(logDose).mockImplementationOnce(async (...args) => {
      const written = await (await vi.importActual<typeof import('../../data/logs')>('../../data/logs')).logDose(...args)
      return { ...written, undo: () => Promise.reject(new DOMException('gone', 'AbortError')) }
    })
    await db.meds.bulkAdd([amlodipine])
    renderToday(at('13:05'))

    fireEvent.click(within(await findNextCard()).getByRole('button', { name: /^Take/ }))
    await waitFor(() => expect(toast()).toHaveTextContent(text(copy.today.logged(time(at('13:05'))))))
    pressUndo()

    await waitFor(() => expect(toast()).toHaveTextContent(copy.common.undoFailed))
    expect(toast()).not.toHaveTextContent(copy.today.writeFailed)
    expectLoggedByKind(error, 'Amlodipine')
    expect(await logsOf(amlodipine.id)).toHaveLength(1)
  })

  it('a double tap on Snooze snoozes once, and Undo leaves no snooze (D)', async () => {
    await db.meds.bulkAdd([amlodipine])
    renderToday(at('13:05'))

    const snooze = within(await findNextCard()).getByRole('button', { name: copy.today.snooze })
    fireEvent.click(snooze)
    fireEvent.click(snooze)

    await waitFor(() => expect(toast()).toHaveTextContent(text(copy.today.snoozed(time(at('13:15'))))))
    await settle()
    expect(await db.snoozes.toArray()).toHaveLength(1)
    pressUndo()
    await waitFor(async () => expect(await db.snoozes.toArray()).toEqual([]))
  })

  it('Undo still works after leaving the screen (Review Focus 4)', async () => {
    await db.meds.bulkAdd([amlodipine])
    const screenTree = (show: boolean) => (
      <ToastProvider>
        <NowProvider value={at('13:05')}>{show ? <TodayScreen /> : <p>Another screen</p>}</NowProvider>
      </ToastProvider>
    )
    const { rerender } = render(screenTree(true))
    fireEvent.click(within(await findNextCard()).getByRole('button', { name: /^Take/ }))
    await waitFor(() => expect(toast()).not.toBeNull())

    rerender(screenTree(false))
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull()
    pressUndo()
    await waitFor(async () => expect(await logsOf(amlodipine.id)).toEqual([]))
  })

  it('Undo does not re-send a restored snooze whose time has passed (R33)', async () => {
    const notifierSnooze = vi.spyOn(inAppNotifier, 'snooze')
    await db.meds.bulkAdd([amlodipine])
    await db.snoozes.add(makeSnooze({ medId: amlodipine.id, slotAt: at('13:00'), fireAt: at('13:02') }))
    renderToday(at('13:05'))

    fireEvent.click(within(await findNextCard()).getByRole('button', { name: /^Take/ }))
    await waitFor(() => expect(toast()).not.toBeNull())
    pressUndo()
    await waitFor(async () => expect(await db.snoozes.toArray()).toHaveLength(1)) // put back in the data
    await settle()
    expect(notifierSnooze).not.toHaveBeenCalled()
  })

  it('a notifier that never answers still lets Take, Snooze and a course end show their toast and Undo (R81)', async () => {
    const never = () => new Promise<void>(() => {})
    vi.spyOn(inAppNotifier, 'snooze').mockImplementation(never)
    vi.spyOn(inAppNotifier, 'cancelSnooze').mockImplementation(never)
    vi.spyOn(inAppNotifier, 'syncSchedule').mockImplementation(never)
    const amoxicillin = makeMed({
      name: 'Amoxicillin',
      periods: [{ schedule: { kind: 'daily', times: ['13:00'] }, startDate: '2026-11-29', endDate: '2026-12-05', from: 0 }],
    })
    await db.meds.bulkAdd([amlodipine, amoxicillin])
    await db.snoozes.add(makeSnooze({ medId: amlodipine.id, slotAt: at('13:00'), fireAt: at('13:10') }))
    renderToday(at('13:05'))

    fireEvent.click(within(await findNextCard()).getByRole('button', { name: copy.today.snooze }))
    await waitFor(() => expect(toast()).toHaveTextContent(text(copy.today.snoozed(time(at('13:15'))))))
    pressUndo()
    await waitFor(async () => expect(await db.snoozes.toArray()).toHaveLength(1))

    fireEvent.click(within(nextCard()).getByRole('button', { name: copy.today.takeAll }))
    await waitFor(() => expect(toast()).toHaveTextContent(copy.today.courseDone('Amoxicillin')))
    pressUndo()
    await waitFor(async () => expect(await db.doseLogs.toArray()).toEqual([]))
    await waitFor(async () => expect((await db.meds.get(amoxicillin.id))?.status).toBe('active'))
  })

  it('a failing notifier is logged by the kind of call only, never with a med name (R81)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(inAppNotifier, 'cancelSnooze').mockRejectedValue(new Error('offline'))
    await db.meds.bulkAdd([amlodipine])
    await db.snoozes.add(makeSnooze({ medId: amlodipine.id, slotAt: at('13:00'), fireAt: at('13:10') }))
    renderToday(at('13:05'))

    fireEvent.click(within(await findNextCard()).getByRole('button', { name: /^Take/ }))

    await waitFor(() => expect(toast()).toHaveTextContent(text(copy.today.logged(time(at('13:05'))))))
    await waitFor(() => expect(warn).toHaveBeenCalled())
    expect(warn.mock.calls.flat().join(' ')).toContain('cancelSnooze')
    expect(warn.mock.calls.flat().join(' ')).not.toContain('Amlodipine')
  })
})

describe('Today: the list and the log sheet', () => {
  it('a row names the med, amount, time and status; a dose taken on time shows only when it was taken', async () => {
    await db.meds.bulkAdd([metformin])
    await db.doseLogs.add(makeLog({ medId: metformin.id, slotAt: at('08:00'), at: at('08:02') }))
    renderToday(at('13:05'))

    const taken = await screen.findByRole('button', { name: /^Metformin 1 tablet Taken/ })
    expect(text(taken.textContent ?? '')).toBe(text(`Metformin 1 tablet ${copy.status.taken} ${time(at('08:02'))}`))
    expect(row(new RegExp(`Metformin 1 tablet · ${time(at('21:00'))}`))).toHaveTextContent(copy.status.later)
  })

  it('a dose taken over an hour late shows both times', async () => {
    await db.meds.bulkAdd([metformin])
    await db.doseLogs.add(makeLog({ medId: metformin.id, slotAt: at('08:00'), at: at('11:40') }))
    renderToday(at('13:05'))

    const taken = await screen.findByRole('button', { name: /^Metformin 1 tablet .* Taken/ })
    expect(text(taken.textContent ?? '')).toBe(text(`Metformin 1 tablet · ${time(at('08:00'))} ${copy.status.taken} ${time(at('11:40'))}`))
  })

  it('a missed row opens the log sheet; Taken at 9:15 logs that time and the chip says so; Undo', async () => {
    await db.meds.bulkAdd([metformin])
    renderToday(at('09:40'))

    const missed = await screen.findByRole('button', { name: new RegExp(`Metformin.*${time(at('08:00'))}.*${copy.status.missed}`) })
    fireEvent.click(missed)

    const sheet = await screen.findByRole('dialog', { name: copy.today.sheetTitle('Metformin', time(at('08:00'))) })
    const hour = within(sheet).getByRole('spinbutton', { name: /^hour,/ })
    expect(within(sheet).getAllByRole('spinbutton').map((part) => part.textContent)).toEqual(['9', '40', 'AM'])
    expect(within(sheet).queryByRole('button', { name: copy.today.clear })).toBeNull()
    act(() => hour.focus())
    type('9')
    type('15')
    fireEvent.click(within(sheet).getByRole('button', { name: copy.today.markTaken }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(toast()).toHaveTextContent(text(copy.today.logged(time(at('09:15'))))))
    expect(await logsOf(metformin.id)).toMatchObject([{ slotAt: at('08:00'), action: 'taken', at: at('09:15') }])
    await waitFor(() => expect(row(/Metformin.*8:00/)).toHaveTextContent(text(`${copy.status.taken} ${time(at('09:15'))}`)))

    pressUndo()
    await waitFor(() => expect(row(/Metformin.*8:00/)).toHaveTextContent(copy.status.missed))
  })

  it('Skipped marks the dose skipped; a logged dose offers Clear, which empties it again', async () => {
    await db.meds.bulkAdd([metformin])
    renderToday(at('08:10'))

    fireEvent.click(await screen.findByRole('button', { name: /Metformin.*8:00/ }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: copy.today.markSkipped }))

    await waitFor(() => expect(toast()).toHaveTextContent(copy.today.skipped))
    await waitFor(() => expect(row(/Metformin.*8:00/)).toHaveTextContent(copy.status.skipped))
    expect(await logsOf(metformin.id)).toMatchObject([{ action: 'skipped', at: at('08:10') }])

    fireEvent.click(row(/Metformin.*8:00/))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: copy.today.clear }))

    await waitFor(() => expect(toast()).toHaveTextContent(copy.today.cleared))
    await waitFor(() => expect(row(/Metformin.*8:00/)).toHaveTextContent(copy.status.due))
    pressUndo()
    await waitFor(() => expect(row(/Metformin.*8:00/)).toHaveTextContent(copy.status.skipped))
  })
})

describe('Today: the states of the day', () => {
  it('says "All done for today." and "Ingat!" in place of the Next card once every dose is logged', async () => {
    await db.meds.bulkAdd([metformin, vitaminD])
    await db.doseLogs.bulkAdd([
      makeLog({ medId: metformin.id, slotAt: at('08:00'), at: at('08:02') }),
      makeLog({ medId: vitaminD.id, slotAt: at('08:00'), at: at('08:03') }),
      makeLog({ medId: metformin.id, slotAt: at('21:00'), at: at('21:01'), action: 'skipped' }),
    ])
    renderToday(at('21:05'))

    expect(await screen.findByText(copy.today.allDone)).toBeInTheDocument()
    expect(screen.getByText(copy.today.ingat)).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: /^Next/ })).toBeNull()
  })

  it('says "Nothing scheduled today." when the active meds have no dose today', async () => {
    await db.meds.add(makeMed({ name: 'Paracetamol', periods: [{ schedule: { kind: 'asNeeded' }, startDate: '2026-12-01', from: 0 }] }))
    renderToday(at('10:00'))

    expect(await screen.findByText(copy.today.nothingToday)).toBeInTheDocument()
    expect(screen.queryByRole('progressbar')).toBeNull()
  })

  it('a med added after its only time today says when its first dose is: tomorrow, at its time', async () => {
    // Added at 19:13 for 19:10 daily: today's slot came before the med existed (schedules apply from now).
    await db.meds.add(
      makeMed({ name: 'Metformin', periods: [{ schedule: { kind: 'daily', times: ['19:10'] }, startDate: '2026-12-05', from: at('19:13') }] }),
    )
    renderToday(at('19:14'))

    expect(await screen.findByText(text(copy.today.nextTomorrow(time(at('19:10', '2026-12-06')))))).toBeInTheDocument()
    expect(screen.queryByText(copy.today.nothingToday)).toBeNull()
  })

  it('with no meds at all, invites to add the first one, and the button goes to the med form', async () => {
    renderToday(at('10:00'))

    expect(await screen.findByText(copy.today.empty)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: copy.today.addFirst }))
    expect(location.pathname).toBe('/meds/new')
  })
})

describe('Today: as needed', () => {
  const paracetamol = makeMed({
    name: 'Paracetamol',
    amount: 2,
    periods: [{ schedule: { kind: 'asNeeded' }, startDate: '2026-12-01', from: 0 }],
  })
  const asNeededLog = (when: number): DoseLog => makeLog({ medId: paracetamol.id, slotAt: when, at: when })

  it('lists each as-needed med with Log a dose and when it was last taken today; never counted', async () => {
    await db.meds.bulkAdd([paracetamol, amlodipine])
    await db.doseLogs.add(asNeededLog(at('14:15')))
    renderToday(at('15:00'))

    const section = await screen.findByRole('region', { name: copy.today.asNeeded })
    expect(within(section).getByText('Paracetamol', { ignore: '.visually-hidden' })).toBeInTheDocument()
    expect(await within(section).findByText(text(copy.today.lastTaken(time(at('14:15')))))).toBeInTheDocument()
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuemax', '1')
  })

  it('says "yesterday" for a dose taken yesterday, and nothing for one older than that', async () => {
    await db.meds.add(paracetamol)
    await db.doseLogs.add(asNeededLog(at('14:15', '2026-12-04')))
    const { unmount } = renderToday(at('09:00'))

    expect(await screen.findByText(text(copy.today.lastTakenYesterday(time(at('14:15', '2026-12-04')))))).toBeInTheDocument()
    unmount()

    renderToday(at('09:00', '2026-12-06'))
    await screen.findByRole('region', { name: copy.today.asNeeded })
    expect(screen.queryByText(/^Last taken/)).toBeNull()
  })

  it('a failed Log a dose says so, logs the kind only, and can be tried again (R85)', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(logAsNeeded).mockRejectedValueOnce(new DOMException('full', 'QuotaExceededError'))
    await db.meds.add(paracetamol)
    renderToday(at('15:00'))

    const log = await screen.findByRole('button', { name: `${copy.today.logDose} Paracetamol` })
    fireEvent.click(log)
    await waitFor(() => expect(toast()).toHaveTextContent(copy.today.writeFailed))
    expectLoggedByKind(error, 'Paracetamol')

    expect(log).toBeEnabled()
    fireEvent.click(log)
    await waitFor(async () => expect(await logsOf(paracetamol.id)).toHaveLength(1))
  })

  it('a double tap on Log a dose logs once, and Undo leaves no as-needed log (C)', async () => {
    await db.meds.add(paracetamol)
    renderToday(at('15:00'))

    const log = await screen.findByRole('button', { name: `${copy.today.logDose} Paracetamol` })
    fireEvent.click(log)
    fireEvent.click(log)

    await waitFor(() => expect(toast()).toHaveTextContent(text(copy.today.logged(time(at('15:00'))))))
    expect(vi.mocked(logAsNeeded)).toHaveBeenCalledTimes(1)
    pressUndo()
    await waitFor(async () => expect(await logsOf(paracetamol.id)).toEqual([]))
  })

  describe('on the real clock, a moment after its last tick (R121)', () => {
    // The screen's time (useNow) moves every 30 s; a tap logs at the time of the tap (nowForEvent).
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(at('15:00'))
    })
    afterEach(() => {
      vi.useRealTimers()
    })
    const renderLive = () =>
      render(
        <ToastProvider>
          <TodayScreen />
        </ToastProvider>,
      )
    const lastTakenShows = async (when: number) =>
      expect(await screen.findByText(text(copy.today.lastTaken(time(when))))).toBeInTheDocument()

    it('logs a dose at the time of the tap, not at the last tick', async () => {
      await db.meds.add(paracetamol)
      renderLive()
      const log = await screen.findByRole('button', { name: `${copy.today.logDose} Paracetamol` })

      vi.setSystemTime(at('15:00') + 20_000)
      fireEvent.click(log)

      await waitFor(async () => expect(await logsOf(paracetamol.id)).toMatchObject([{ at: at('15:00') + 20_000 }]))
    })

    it('a second tap once the first log shows, then Undo, leaves no as-needed log', async () => {
      await db.meds.add(paracetamol)
      renderLive()
      const log = await screen.findByRole('button', { name: `${copy.today.logDose} Paracetamol` })

      fireEvent.click(log)
      await waitFor(() => expect(toast()).toHaveTextContent(text(copy.today.logged(time(at('15:00'))))))
      await lastTakenShows(at('15:00')) // the write shows: the first tap's guard has let go
      await waitFor(() => expect(log).toBeEnabled())
      vi.setSystemTime(at('15:00') + 1_000)
      fireEvent.click(log)
      await settle()
      expect(await logsOf(paracetamol.id)).toHaveLength(1)

      pressUndo()
      await waitFor(async () => expect(await logsOf(paracetamol.id)).toEqual([]))
    })

    it('two logs 5 s apart are two logs', async () => {
      await db.meds.add(paracetamol)
      renderLive()
      const log = await screen.findByRole('button', { name: `${copy.today.logDose} Paracetamol` })

      fireEvent.click(log)
      await lastTakenShows(at('15:00'))
      await waitFor(() => expect(log).toBeEnabled())
      vi.setSystemTime(at('15:00') + 5_000)
      fireEvent.click(log)

      await waitFor(async () =>
        expect((await logsOf(paracetamol.id)).map((log) => log.at).sort()).toEqual([at('15:00'), at('15:00') + 5_000]),
      )
    })
  })

  it('Log a dose logs it at now with a toast, and Undo takes it back', async () => {
    await db.meds.add(paracetamol)
    const now = at('15:00')
    renderToday(now)

    fireEvent.click(await screen.findByRole('button', { name: `${copy.today.logDose} Paracetamol` }))

    await waitFor(() => expect(toast()).toHaveTextContent(text(copy.today.logged(time(now)))))
    expect(await logsOf(paracetamol.id)).toMatchObject([{ slotAt: now, at: now, action: 'taken' }])
    expect(await screen.findByText(text(copy.today.lastTaken(time(now))))).toBeInTheDocument()
    pressUndo()
    await waitFor(async () => expect(await logsOf(paracetamol.id)).toEqual([]))
  })
})

describe('Today: a course that ends', () => {
  const amoxicillin = makeMed({
    name: 'Amoxicillin',
    unit: 'capsule',
    periods: [{ schedule: { kind: 'daily', times: ['08:00', '20:00'] }, startDate: '2026-11-29', endDate: '2026-12-05', from: 0 }],
  })

  it('says "Last day of Amoxicillin." on its last day', async () => {
    await db.meds.add(amoxicillin)
    renderToday(at('07:00'))

    expect(await screen.findByText(copy.today.lastDay('Amoxicillin'))).toBeInTheDocument()
  })

  it('finishes the med when its last dose of the day is logged, and Undo brings both back', async () => {
    const syncSchedule = vi.spyOn(inAppNotifier, 'syncSchedule')
    await db.meds.add(amoxicillin)
    await db.doseLogs.add(makeLog({ medId: amoxicillin.id, slotAt: at('08:00'), at: at('08:01') }))
    renderToday(at('20:05'))

    fireEvent.click(within(await findNextCard()).getByRole('button', { name: /^Take/ }))

    await waitFor(() => expect(toast()).toHaveTextContent(copy.today.courseDone('Amoxicillin')))
    expect((await db.meds.get(amoxicillin.id))?.status).toBe('finished')
    expect(syncSchedule).toHaveBeenCalledTimes(1)

    pressUndo()
    await waitFor(async () => expect((await db.meds.get(amoxicillin.id))?.status).toBe('active'))
    await waitFor(async () => expect(await logsOf(amoxicillin.id)).toHaveLength(1)) // the 08:00 log stays
    expect(syncSchedule).toHaveBeenCalledTimes(2)
  })

  it("an Undo that brings the course back but fails on its log still resyncs the schedule, and says it couldn't undo (F, R86)", async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const syncSchedule = vi.spyOn(inAppNotifier, 'syncSchedule')
    vi.mocked(logDose).mockImplementationOnce(async (...args) => {
      const written = await (await vi.importActual<typeof import('../../data/logs')>('../../data/logs')).logDose(...args)
      return { ...written, undo: () => Promise.reject(new DOMException('gone', 'AbortError')) }
    })
    await db.meds.add(amoxicillin)
    await db.doseLogs.add(makeLog({ medId: amoxicillin.id, slotAt: at('08:00'), at: at('08:01') }))
    renderToday(at('20:05'))

    fireEvent.click(within(await findNextCard()).getByRole('button', { name: /^Take/ }))
    await waitFor(() => expect(toast()).toHaveTextContent(copy.today.courseDone('Amoxicillin')))
    await waitFor(() => expect(syncSchedule).toHaveBeenCalledTimes(1))

    pressUndo()
    await waitFor(() => expect(toast()).toHaveTextContent(copy.common.undoFailed))
    expect((await db.meds.get(amoxicillin.id))?.status).toBe('active') // the finish was taken back
    await waitFor(() => expect(syncSchedule).toHaveBeenCalledTimes(2)) // so the notifier hears of it
    expectLoggedByKind(error, 'Amoxicillin')
  })

  it('skipping the last dose also finishes the med, with a toast that does not praise (R72)', async () => {
    await db.meds.add(amoxicillin)
    await db.doseLogs.add(makeLog({ medId: amoxicillin.id, slotAt: at('08:00'), at: at('08:01') }))
    renderToday(at('20:05'))

    fireEvent.click(await screen.findByRole('button', { name: /^Amoxicillin.*8:00.PM/ }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: copy.today.markSkipped }))

    await waitFor(() => expect(toast()).toHaveTextContent(copy.today.courseEnded('Amoxicillin')))
    expect(toast()).not.toHaveTextContent('Well done')
    expect((await db.meds.get(amoxicillin.id))?.status).toBe('finished')
  })

  it('a Skipped pressed at once still finishes the med: the sheet acts on the data the screen shows', async () => {
    // A copy of Today's data, loaded apart for the sheet, could still be loading here: its actions
    // then could not tell this was the last dose, and logged it without finishing the course.
    hold.copies = true
    await db.meds.add(amoxicillin)
    await db.doseLogs.add(makeLog({ medId: amoxicillin.id, slotAt: at('08:00'), at: at('08:01') }))
    renderToday(at('20:05'))

    fireEvent.click(await screen.findByRole('button', { name: /^Amoxicillin.*8:00.PM/ }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: copy.today.markSkipped }))

    await waitFor(() => expect(toast()).toHaveTextContent(copy.today.courseEnded('Amoxicillin')))
    expect((await db.meds.get(amoxicillin.id))?.status).toBe('finished')
  })

  it('names every course that one Take all finishes, and its Undo brings them all back (R73)', async () => {
    const cefalexin = makeMed({ ...amoxicillin, id: crypto.randomUUID(), name: 'Cefalexin' })
    await db.meds.bulkAdd([amoxicillin, cefalexin])
    await db.doseLogs.bulkAdd([
      makeLog({ medId: amoxicillin.id, slotAt: at('08:00'), at: at('08:01') }),
      makeLog({ medId: cefalexin.id, slotAt: at('08:00'), at: at('08:01') }),
    ])
    renderToday(at('20:05'))

    fireEvent.click(within(await findNextCard()).getByRole('button', { name: copy.today.takeAll }))

    const names = new Intl.ListFormat('en', { type: 'conjunction' }).format(['Amoxicillin', 'Cefalexin'])
    await waitFor(() => expect(toast()).toHaveTextContent(copy.today.courseDone(names)))
    expect((await db.meds.get(amoxicillin.id))?.status).toBe('finished')
    expect((await db.meds.get(cefalexin.id))?.status).toBe('finished')

    pressUndo()
    await waitFor(async () => expect((await db.meds.get(amoxicillin.id))?.status).toBe('active'))
    await waitFor(async () => expect((await db.meds.get(cefalexin.id))?.status).toBe('active'))
    await waitFor(async () => expect(await db.doseLogs.toArray()).toHaveLength(2)) // the 8 AM logs stay
  })

  it('does not finish the med while a later dose of it remains that day', async () => {
    await db.meds.add(amoxicillin)
    renderToday(at('08:05'))

    fireEvent.click(within(await findNextCard()).getByRole('button', { name: /^Take/ }))

    await waitFor(() => expect(toast()).toHaveTextContent(text(copy.today.logged(time(at('08:05'))))))
    expect((await db.meds.get(amoxicillin.id))?.status).toBe('active')
  })
})

/** Types into the time part in focus as a phone keyboard does: one beforeinput event per character. */
function type(text: string) {
  for (const data of text) {
    act(() => {
      const focused = document.activeElement as HTMLElement
      focused.dispatchEvent(new InputEvent('beforeinput', { data, inputType: 'insertText', bubbles: true, cancelable: true }))
    })
  }
}

/**
 * R120: the press guard's clock (pressClock), held still and moved only by `advance`, so a test says
 * exactly how long after a change a tap comes, however slow the machine. performance.now() runs on.
 */
function mockPressClock() {
  let clock = 0
  vi.spyOn(pressClock, 'now').mockImplementation(() => clock)
  return { advance: (ms: number) => (clock += ms) }
}

/** Lets the live queries, effects and queued notifier calls settle. */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30))
  })
}

/** R85: a failed write is logged by the kind of action and error only, never with a med name. */
function expectLoggedByKind(error: { mock: { calls: unknown[][] } }, name: string) {
  expect(error).toHaveBeenCalled()
  const logged = error.mock.calls.flat().map(String).join(' ')
  expect(logged).toMatch(/Error/)
  expect(logged).not.toContain(name)
}
