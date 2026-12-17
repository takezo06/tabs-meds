import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { JSX } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NowProvider } from '../clock'
import { copy } from '../copy'
import { logDose } from '../data/logs'
import { getSetting, setSetting } from '../data/settings'
import { db } from '../db/db'
import { dosesOnDate } from '../domain/doses'
import { formatTime } from '../domain/format'
import type { Med } from '../domain/types'
import { resetTakeGuard } from '../features/doses/actions'
import { pressClock } from '../features/doses/pressGuard'
import { inAppNotifier } from '../notify/notifier'
import { navigate, useRoute } from '../router'
import { makeMed, makeSnooze, resetDb } from '../test/db'
import { ToastProvider } from '../ui/Toast'
import { MissedScreen } from './Missed'

// Counts the calls while keeping the real write: the failed-write test needs both.
vi.mock('../data/logs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../data/logs')>()
  return { ...actual, logDose: vi.fn(actual.logDose) }
})

const TZ = 'Asia/Manila'
/** An instant on the wall clock of Manila, on Saturday 5 December 2026 unless another date is given. */
const at = (time: string, date = '2026-12-05'): number => Date.parse(`${date}T${time}:00+08:00`)
const time = (ms: number): string => formatTime(ms, TZ, 'device')
/** Text as Testing Library reads it: every run of whitespace (the no-break space in a time too) one space. */
const text = (words: string): string => words.replace(/\s+/g, ' ')

const daily = (...times: string[]): Med['periods'] => [{ schedule: { kind: 'daily', times }, startDate: '2026-12-01', from: 0 }]

const metformin = makeMed({
  name: 'Metformin',
  note: 'after breakfast',
  look: { shape: 'oval', color: 'white' },
  periods: daily('08:00', '21:00'),
})
const amlodipine = makeMed({ name: 'Amlodipine', periods: daily('13:00') })

/** At 14:30: missed are yesterday's 21:00 Metformin, then today's 08:00 Metformin and 13:00 Amlodipine. */
const NOW = at('14:30')

/** The app's routing, cut down: the missed screen on /missed, a stand-in for Today anywhere else. */
function Shell(): JSX.Element {
  const route = useRoute()
  return route.name === 'missed' ? <MissedScreen /> : <h1 tabIndex={-1}>Today stand-in</h1>
}

function tree(now: number) {
  return (
    <ToastProvider>
      <NowProvider value={now}>
        <Shell />
      </NowProvider>
    </ToastProvider>
  )
}

/** Opens /missed at `now`. */
function renderMissed(now = NOW) {
  history.pushState(null, '', '/missed')
  return render(tree(now))
}

const heading = () => screen.getByRole('heading', { level: 1 })
const findMissedHeading = (slotAt: number) =>
  screen.findByRole('heading', { level: 1, name: copy.missed.youMissed(time(slotAt)) })
const button = (name: string) => screen.getByRole('button', { name })
const toast = () => document.querySelector('.toast[data-open]')
const logsOf = (medId: string) => db.doseLogs.where('medId').equals(medId).sortBy('slotAt')

/** R120: how long after the dose on screen changes its buttons wait before they answer again. */
const SETTLE_MS = 600

/**
 * R120: the press guard's clock (pressClock), held still and moved only by `advance`, so a test says
 * exactly how long after a change a tap comes, however slow the machine. performance.now() runs on.
 */
function mockPressClock() {
  let clock = 0
  vi.spyOn(pressClock, 'now').mockImplementation(() => clock)
  return { advance: (ms: number) => (clock += ms) }
}

beforeEach(async () => {
  await resetDb()
  resetTakeGuard()
  vi.mocked(logDose).mockClear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Missed dose: one at a time', () => {
  it('asks about each miss of the last 24 hours, oldest first, with where it is in the list above the heading', async () => {
    await db.meds.bulkAdd([metformin, amlodipine])
    renderMissed()

    const first = await findMissedHeading(at('21:00', '2026-12-04'))
    expect(screen.getByText(copy.missed.position(1, 3))).toBeInTheDocument()
    expect(screen.getByText(copy.status.missed)).toBeInTheDocument()
    expect(screen.getByText(copy.missed.question)).toBeInTheDocument()
    expect(screen.getByText('Metformin')).toBeInTheDocument()
    expect(screen.getByText(/1 tablet/)).toHaveTextContent('1 tablet · after breakfast')
    expect(screen.getByRole('img', { name: /oval/i })).toBeInTheDocument()
    expect(screen.getByText(copy.missed.notSure)).toBeInTheDocument()
    expect(button(copy.missed.take)).toHaveClass('button-primary', 'button-large')
    expect(button(copy.missed.skip)).toHaveClass('button-secondary')
    expect(button(copy.missed.reviewLater)).toHaveClass('button-quiet')
    expect(screen.getByRole('link', { name: copy.nav.today })).toHaveAttribute('href', '/today')
    expect(first).toBe(heading())
  })

  it('Take it now logs the dose at now with a toast, cancels its snooze, and the next one takes the heading and focus', async () => {
    const cancelSnooze = vi.spyOn(inAppNotifier, 'cancelSnooze')
    const snoozed = makeSnooze({ medId: metformin.id, slotAt: at('21:00', '2026-12-04') })
    await db.meds.bulkAdd([metformin, amlodipine])
    await db.snoozes.add(snoozed)
    renderMissed()
    await findMissedHeading(at('21:00', '2026-12-04'))

    fireEvent.click(button(copy.missed.take))

    const next = await findMissedHeading(at('08:00'))
    expect(screen.getByText(copy.missed.position(2, 3))).toBeInTheDocument()
    // Focus moves in an effect after the heading changes, and the notifier runs in the
    // background after the write (R81): wait for each (under load they land a moment later).
    await waitFor(() => expect(next).toHaveFocus())
    expect(toast()).toHaveTextContent(text(copy.today.logged(time(NOW))))
    expect(await logsOf(metformin.id)).toMatchObject([{ slotAt: at('21:00', '2026-12-04'), action: 'taken', at: NOW }])
    await waitFor(() => expect(cancelSnooze).toHaveBeenCalledWith(snoozed.id))
  })

  it('Skip this dose logs it skipped, and after the last one goes back to Today, the toast still showing', async () => {
    const press = mockPressClock()
    await db.meds.bulkAdd([metformin, amlodipine])
    renderMissed()
    await findMissedHeading(at('21:00', '2026-12-04'))

    fireEvent.click(button(copy.missed.skip))
    await findMissedHeading(at('08:00'))
    expect(toast()).toHaveTextContent(copy.today.skipped)
    press.advance(SETTLE_MS) // R120: a tap meant for the dose now shown
    fireEvent.click(button(copy.missed.skip))
    await findMissedHeading(at('13:00'))
    expect(screen.getByText(copy.missed.position(3, 3))).toBeInTheDocument()
    expect(screen.getByText('Amlodipine')).toBeInTheDocument()
    press.advance(SETTLE_MS)
    fireEvent.click(button(copy.missed.take))

    expect(await screen.findByRole('heading', { level: 1, name: 'Today stand-in' })).toBeInTheDocument()
    expect(location.pathname).toBe('/today')
    expect(toast()).toHaveTextContent(text(copy.today.logged(time(NOW))))
    expect(await logsOf(metformin.id)).toMatchObject([
      { slotAt: at('21:00', '2026-12-04'), action: 'skipped', at: NOW },
      { slotAt: at('08:00'), action: 'skipped', at: NOW },
    ])
    expect(await logsOf(amlodipine.id)).toMatchObject([{ slotAt: at('13:00'), action: 'taken', at: NOW }])
  })

  it('after the last one, stays where the person went if they left meanwhile, the screen still showing', async () => {
    await db.meds.add(amlodipine)
    renderMissed()
    await findMissedHeading(at('13:00'))

    fireEvent.click(button(copy.missed.take))
    // The browser's back, say: the address changes at once, the screen a moment later (the cross-fade).
    history.pushState(null, '', '/meds')
    await waitFor(async () => expect(await logsOf(amlodipine.id)).toHaveLength(1))
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))

    expect(location.pathname).toBe('/meds')
  })

  it('Undo brings the dose back onto the screen', async () => {
    await db.meds.bulkAdd([metformin, amlodipine])
    renderMissed()
    await findMissedHeading(at('21:00', '2026-12-04'))
    fireEvent.click(button(copy.missed.take))
    await findMissedHeading(at('08:00'))

    fireEvent.click(within(toast() as HTMLElement).getByRole('button', { name: copy.common.undo }))

    const back = await findMissedHeading(at('21:00', '2026-12-04'))
    await waitFor(() => expect(back).toHaveFocus())
    expect(screen.getByText(copy.missed.position(1, 3))).toBeInTheDocument()
    expect(await logsOf(metformin.id)).toEqual([])
  })

  it('shows no position for a single miss', async () => {
    await db.meds.add(amlodipine)
    renderMissed()

    await findMissedHeading(at('13:00'))
    expect(screen.queryByText(copy.missed.position(1, 1))).toBeNull()
  })

  it('a failed Take it now says so, and the dose stays to try again (R85)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(logDose).mockRejectedValueOnce(new DOMException('full', 'QuotaExceededError'))
    await db.meds.add(amlodipine)
    renderMissed()
    await findMissedHeading(at('13:00'))

    fireEvent.click(button(copy.missed.take))

    await waitFor(() => expect(toast()).toHaveTextContent(copy.today.writeFailed))
    expect(heading()).toHaveAccessibleName(copy.missed.youMissed(time(at('13:00'))))
    await waitFor(() => expect(button(copy.missed.take)).toBeEnabled())
    fireEvent.click(button(copy.missed.take))
    await waitFor(async () => expect(await logsOf(amlodipine.id)).toHaveLength(1))
  })

  it('a second tap just after the next dose takes the screen, within 600 ms, does nothing; one after that answers it (R120)', async () => {
    const press = mockPressClock()
    await db.meds.bulkAdd([metformin, amlodipine])
    renderMissed()
    await findMissedHeading(at('21:00', '2026-12-04'))
    const take = button(copy.missed.take)

    fireEvent.click(take)
    // The first write shows: its toast, and the next dose under the same buttons.
    await findMissedHeading(at('08:00'))
    await waitFor(() => expect(toast()).toHaveTextContent(text(copy.today.logged(time(NOW)))))
    expect(button(copy.missed.take)).toBe(take) // the same button, never remounted

    press.advance(300) // a tap 300 ms after the change
    fireEvent.click(take)
    fireEvent.click(button(copy.missed.skip))
    fireEvent.click(button(copy.missed.reviewLater))
    await act(() => new Promise((resolve) => setTimeout(resolve, 30)))
    expect(logDose).toHaveBeenCalledTimes(1)
    expect(location.pathname).toBe('/missed')
    expect(heading()).toHaveAccessibleName(copy.missed.youMissed(time(at('08:00'))))

    press.advance(300) // 600 ms after the change
    fireEvent.click(button(copy.missed.skip))
    await findMissedHeading(at('13:00'))
    expect(await logsOf(metformin.id)).toMatchObject([
      { slotAt: at('21:00', '2026-12-04'), action: 'taken' },
      { slotAt: at('08:00'), action: 'skipped' },
    ])
  })
})

describe('Missed dose: what leaving marks reviewed (R90)', () => {
  const losartan = makeMed({ name: 'Losartan', periods: daily('12:00') })

  it('a dose snoozed and still Due on leaving shows once it turns Missed, though an older slot than the one listed', async () => {
    await db.meds.bulkAdd([losartan, amlodipine])
    await db.snoozes.add(makeSnooze({ medId: losartan.id, slotAt: at('12:00'), fireAt: at('13:45') })) // Due until 14:45
    const view = renderMissed() // 14:30: only Amlodipine's 1 PM is listed
    await findMissedHeading(at('13:00'))
    expect(screen.queryByText(/ of /)).toBeNull()

    fireEvent.click(button(copy.missed.reviewLater))
    await waitFor(async () => expect(await getSetting('missedReviewedUntil')).toBe(at('12:00') - 1))

    view.rerender(tree(at('14:50'))) // Losartan's 12 PM is Missed now
    act(() => navigate({ name: 'missed' }))

    await findMissedHeading(at('12:00'))
    expect(screen.getByText('Losartan')).toBeInTheDocument()
    expect(screen.getByText(copy.missed.position(1, 2))).toBeInTheDocument() // the 1 PM is asked again: acceptable
  })

  it('two meds at the same minute, one listed and one still Due: the Due one shows later', async () => {
    const sameMinute = makeMed({ name: 'Losartan', periods: daily('13:00') })
    await db.meds.bulkAdd([sameMinute, amlodipine])
    await db.snoozes.add(makeSnooze({ medId: sameMinute.id, slotAt: at('13:00'), fireAt: at('13:40') })) // Due until 14:40
    const view = renderMissed()
    await findMissedHeading(at('13:00'))
    expect(screen.getByText('Amlodipine')).toBeInTheDocument()

    fireEvent.click(button(copy.missed.reviewLater))
    await waitFor(async () => expect(await getSetting('missedReviewedUntil')).toBe(at('13:00') - 1))

    view.rerender(tree(at('14:50')))
    act(() => navigate({ name: 'missed' }))

    await findMissedHeading(at('13:00'))
    expect(screen.getByText(copy.missed.position(1, 2))).toBeInTheDocument()
  })

})

describe('Missed dose: leaving keeps history tidy (E) and other ways to leave (F)', () => {
  async function leaveThenGoBack(leave: () => void) {
    await db.meds.add(amlodipine)
    history.pushState(null, '', '/')
    renderMissed()
    await findMissedHeading(at('13:00'))

    leave()
    expect(location.pathname).toBe('/today')
    await act(async () => {
      const popped = new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }))
      history.back()
      await popped
    })

    expect(location.pathname).toBe('/') // not back onto an emptied /missed
  }

  it('Review later replaces the missed screen in the history', async () => {
    await leaveThenGoBack(() => fireEvent.click(button(copy.missed.reviewLater)))
  })

  it('the back link replaces it too', async () => {
    await leaveThenGoBack(() => fireEvent.click(screen.getByRole('link', { name: copy.nav.today })))
  })

  it('leaving for another screen counts as review (the tab bar is not on this screen; any route does)', async () => {
    await db.meds.add(amlodipine)
    renderMissed()
    await findMissedHeading(at('13:00'))

    act(() => navigate({ name: 'settings' }))

    expect(await screen.findByRole('heading', { level: 1, name: 'Today stand-in' })).toBeInTheDocument()
    await waitFor(async () => expect(await getSetting('missedReviewedUntil')).toBe(at('13:00')))
  })

  it('a double tap on Take it now, or on Skip this dose, writes once', async () => {
    const press = mockPressClock()
    await db.meds.bulkAdd([metformin, amlodipine])
    renderMissed()
    await findMissedHeading(at('21:00', '2026-12-04'))

    fireEvent.click(button(copy.missed.take))
    fireEvent.click(button(copy.missed.take))
    await findMissedHeading(at('08:00'))
    press.advance(SETTLE_MS) // R120: past the moment the next dose took the screen
    fireEvent.click(button(copy.missed.skip))
    fireEvent.click(button(copy.missed.skip))
    await findMissedHeading(at('13:00'))

    expect(logDose).toHaveBeenCalledTimes(2)
    expect(await logsOf(metformin.id)).toMatchObject([
      { slotAt: at('21:00', '2026-12-04'), action: 'taken' },
      { slotAt: at('08:00'), action: 'skipped' },
    ])
  })
})

describe('Missed dose: a late Undo (R88)', () => {
  it('after the screen has gone, the Undo puts the dose and its snooze back but sends no past snooze', async () => {
    const snooze = vi.spyOn(inAppNotifier, 'snooze')
    const snoozed = makeSnooze({ medId: amlodipine.id, slotAt: at('13:00'), fireAt: at('13:10') })
    await db.meds.add(amlodipine)
    await db.snoozes.add(snoozed)
    const view = renderMissed()
    await findMissedHeading(at('13:00'))

    fireEvent.click(button(copy.missed.take))
    expect(await screen.findByRole('heading', { level: 1, name: 'Today stand-in' })).toBeInTheDocument()
    view.rerender(tree(at('16:00'))) // much later
    fireEvent.click(within(toast() as HTMLElement).getByRole('button', { name: copy.common.undo }))

    await waitFor(async () => expect(await logsOf(amlodipine.id)).toEqual([]))
    expect(await db.snoozes.get(snoozed.id)).toEqual(snoozed)
    expect(snooze).not.toHaveBeenCalled()
  })
})

describe('Missed dose: leaving counts as Review later', () => {
  it('Review later goes back to Today and stores the latest slot it listed as reviewed up to (R89)', async () => {
    await db.meds.bulkAdd([metformin, amlodipine])
    renderMissed()
    await findMissedHeading(at('21:00', '2026-12-04'))

    fireEvent.click(button(copy.missed.reviewLater))

    expect(await screen.findByRole('heading', { level: 1, name: 'Today stand-in' })).toBeInTheDocument()
    await waitFor(async () => expect(await getSetting('missedReviewedUntil')).toBe(at('13:00')))
    expect(await db.doseLogs.count()).toBe(0)
  })

  it('the back link does the same', async () => {
    await db.meds.add(amlodipine)
    renderMissed()
    await findMissedHeading(at('13:00'))

    fireEvent.click(screen.getByRole('link', { name: copy.nav.today }))

    expect(location.pathname).toBe('/today')
    await waitFor(async () => expect(await getSetting('missedReviewedUntil')).toBe(at('13:00')))
  })

  it("the browser's back does the same", async () => {
    await db.meds.add(amlodipine)
    history.pushState(null, '', '/')
    renderMissed()
    await findMissedHeading(at('13:00'))

    await act(async () => {
      const popped = new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }))
      history.back()
      await popped
    })

    expect(location.pathname).toBe('/')
    await waitFor(async () => expect(await getSetting('missedReviewedUntil')).toBe(at('13:00')))
  })

  it('a dose still Due now when the screen is left shows once it turns Missed; the ones listed do not (R89)', async () => {
    await db.meds.add(makeMed({ name: 'Amlodipine', periods: daily('13:00', '14:00') }))
    const view = renderMissed() // 14:30: 1 PM missed, 2 PM still Due now
    await findMissedHeading(at('13:00'))
    expect(screen.queryByText(/ of /)).toBeNull()

    fireEvent.click(button(copy.missed.reviewLater))
    await waitFor(async () => expect(await getSetting('missedReviewedUntil')).toBe(at('13:00')))

    view.rerender(tree(at('15:30'))) // 2 PM is Missed now
    act(() => navigate({ name: 'missed' }))

    await findMissedHeading(at('14:00'))
    expect(screen.queryByText(/ of /)).toBeNull() // the 1 PM dose is not asked about again
  })

  it('leaving with nothing listed leaves the review as it was (R89)', async () => {
    await setSetting('missedReviewedUntil', at('09:00'))
    renderMissed()
    expect(await screen.findByText(copy.missed.nothingToReview)).toBeInTheDocument()

    fireEvent.click(button(copy.missed.backToToday))

    expect(await screen.findByRole('heading', { level: 1, name: 'Today stand-in' })).toBeInTheDocument()
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(await getSetting('missedReviewedUntil')).toBe(at('09:00'))
  })

  it('a miss already reviewed is not asked about again', async () => {
    await db.meds.add(amlodipine)
    await setSetting('missedReviewedUntil', at('13:30'))
    renderMissed()

    expect(await screen.findByText(copy.missed.nothingToReview)).toBeInTheDocument()
  })
})

describe('Missed dose: which doses', () => {
  it('a miss 25 hours old never shows here, though it is still Missed on its day', async () => {
    const morning = makeMed({ name: 'Metformin', periods: daily('08:00') })
    await db.meds.add(morning)
    const now = at('09:00') // yesterday's 08:00 is 25 h ago; today's is still Due now
    renderMissed(now)

    expect(await screen.findByText(copy.missed.nothingToReview)).toBeInTheDocument()
    expect(dosesOnDate([morning], [], [], '2026-12-04', TZ, now)[0].status).toBe('missed')
  })

  it('a 23:30 dose shows after midnight, on the day after (Review Focus 2)', async () => {
    await db.meds.add(makeMed({ name: 'Losartan', periods: daily('23:30') }))
    renderMissed(at('00:40', '2026-12-06'))

    await findMissedHeading(at('23:30'))
    expect(screen.getByText('Losartan')).toBeInTheDocument()
  })

  it('asks only about active meds (R54)', async () => {
    await db.meds.add({ ...amlodipine, status: 'finished' })
    renderMissed()

    expect(await screen.findByText(copy.missed.nothingToReview)).toBeInTheDocument()
  })

  it('with nothing to review, says so and offers the way back to Today', async () => {
    renderMissed()

    // No heading while loading (P1 item 4: focus never lands on a title that changes), then this one.
    expect(await screen.findByText(copy.missed.nothingToReview)).toBeInTheDocument()
    expect(heading()).toHaveAccessibleName(copy.missed.title)
    fireEvent.click(button(copy.missed.backToToday))

    expect(await screen.findByRole('heading', { level: 1, name: 'Today stand-in' })).toBeInTheDocument()
  })
})
