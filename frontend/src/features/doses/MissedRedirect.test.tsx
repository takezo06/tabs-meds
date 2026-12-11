import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { JSX } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../../App'
import { NowProvider } from '../../clock'
import { copy } from '../../copy'
import { finishEndedCourses } from '../../data/meds'
import { getSetting, setSetting } from '../../data/settings'
import { db } from '../../db/db'
import { missedToReview } from '../../domain/doses'
import { formatTime } from '../../domain/format'
import type { Med } from '../../domain/types'
import { navigate, useRoute } from '../../router'
import { makeMed, resetDb } from '../../test/db'
import { resetTakeGuard } from './actions'
import { MissedRedirect } from './MissedRedirect'

// Counts the looks at the missed doses while keeping the real one (H).
vi.mock('../../domain/doses', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../domain/doses')>()
  return { ...actual, missedToReview: vi.fn(actual.missedToReview) }
})
// Counts the ended-course checks while keeping the real one.
vi.mock('../../data/meds', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/meds')>()
  return { ...actual, finishEndedCourses: vi.fn(actual.finishEndedCourses) }
})

const TZ = 'Asia/Manila'
const at = (time: string, date = '2026-12-05'): number => Date.parse(`${date}T${time}:00+08:00`)
const time = (ms: number): string => formatTime(ms, TZ, 'device')
const daily = (...times: string[]): Med['periods'] => [{ schedule: { kind: 'daily', times }, startDate: '2026-12-01', from: 0 }]

/** Missed at 14:30: its 13:00 dose. */
const amlodipine = makeMed({ name: 'Amlodipine', periods: daily('13:00') })
const NOW = at('14:30')

/** Lets the live queries and any pending writes settle. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)))
const becomeVisible = () => act(() => void document.dispatchEvent(new Event('visibilitychange')))

/** The redirect on its own, `checks` standing for App's count of finished ended-course checks. */
function Harness({ checks }: { checks: number }): JSX.Element {
  const route = useRoute()
  return (
    <>
      <MissedRedirect checks={checks} />
      <p>route: {route.name}</p>
    </>
  )
}

function renderRedirect(now = NOW, checks = 0) {
  const view = render(
    <NowProvider value={now}>
      <Harness checks={checks} />
    </NowProvider>,
  )
  return {
    ...view,
    set: (next: { now?: number; checks: number }) =>
      view.rerender(
        <NowProvider value={next.now ?? now}>
          <Harness checks={next.checks} />
        </NowProvider>,
      ),
  }
}

beforeEach(async () => {
  await resetDb()
  resetTakeGuard()
  vi.mocked(finishEndedCourses).mockClear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('MissedRedirect', () => {
  it('on start, from Today, opens the missed screen once the first ended-course check is done', async () => {
    await db.meds.add(amlodipine)
    const view = renderRedirect()
    await settle()
    expect(location.pathname).toBe('/') // the check has not finished yet

    view.set({ checks: 1 })

    await waitFor(() => expect(location.pathname).toBe('/missed'))
  })

  it('stays on Today when nothing is left to review', async () => {
    await db.meds.add(amlodipine)
    await setSetting('missedReviewedUntil', at('13:30'))
    renderRedirect(NOW, 1)
    await settle()

    expect(location.pathname).toBe('/')
  })

  it('waits while the review setting loads: loading is not "never reviewed"', async () => {
    await db.meds.add(amlodipine)
    await setSetting('missedReviewedUntil', at('13:30')) // stored, but still loading below
    // The read of that one setting never answers: it stays loading.
    const get = db.settings.get.bind(db.settings) as (key: string) => Promise<unknown>
    const heldBack = (key: string) => (key === 'missedReviewedUntil' ? new Promise(() => {}) : get(key))
    vi.spyOn(db.settings, 'get').mockImplementation(heldBack as unknown as typeof db.settings.get)
    renderRedirect(NOW, 1)
    await settle()

    expect(location.pathname).toBe('/')
  })

  it('works out the missed doses only when a look is owed, not on every tick (H)', async () => {
    await db.meds.add(amlodipine)
    const view = renderRedirect(NOW, 1)
    await waitFor(() => expect(location.pathname).toBe('/missed'))
    act(() => navigate({ name: 'today' }))
    vi.mocked(missedToReview).mockClear()

    for (let tick = 1; tick <= 3; tick++) view.set({ now: NOW + tick * 30_000, checks: 1 })
    await settle()

    expect(missedToReview).not.toHaveBeenCalled()
  })

  it('never opens it from another screen, such as the med form mid-way', async () => {
    await db.meds.add(amlodipine)
    history.pushState(null, '', '/meds/new')
    const view = renderRedirect(NOW, 1)
    await settle()
    becomeVisible()
    view.set({ checks: 2 })
    await settle()

    expect(location.pathname).toBe('/meds/new')
  })

  it('looks again once per return to the app, not on every tick of the clock or other checks', async () => {
    await db.meds.add(amlodipine)
    const view = renderRedirect(NOW, 1)
    await waitFor(() => expect(location.pathname).toBe('/missed'))
    act(() => navigate({ name: 'today' })) // left some other way that stored nothing

    view.set({ now: NOW + 30_000, checks: 1 }) // a tick
    view.set({ now: NOW + 60_000, checks: 2 }) // a check of its own (the date changed, say)
    await settle()
    expect(location.pathname).toBe('/today')

    becomeVisible()
    view.set({ now: NOW + 90_000, checks: 3 }) // the check that return starts
    await waitFor(() => expect(location.pathname).toBe('/missed'))
  })
})

describe('MissedRedirect in the app', () => {
  function renderApp(now: number) {
    const view = render(
      <NowProvider value={now}>
        <App />
      </NowProvider>,
    )
    return {
      ...view,
      setNow: (next: number) =>
        view.rerender(
          <NowProvider value={next}>
            <App />
          </NowProvider>,
        ),
    }
  }

  it('Review later hides every miss, even on the next return, but a new miss later shows', async () => {
    await db.meds.bulkAdd([amlodipine, makeMed({ name: 'Metformin', periods: daily('08:00', '21:00') })])
    const view = renderApp(NOW)
    await screen.findByRole('heading', { level: 1, name: copy.missed.youMissed(time(at('21:00', '2026-12-04'))) })
    expect(screen.getByText(copy.missed.position(1, 3))).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: copy.missed.reviewLater }))
    expect(await screen.findByRole('heading', { level: 1, name: copy.today.title })).toBeInTheDocument()
    // The review is stored (a real return to the app comes long after that).
    await waitFor(async () => expect(await getSetting('missedReviewedUntil')).toBe(at('13:00'))) // the latest listed (R89)
    await settle()

    const checks = vi.mocked(finishEndedCourses).mock.calls.length
    becomeVisible()
    await waitFor(() => expect(finishEndedCourses).toHaveBeenCalledTimes(checks + 1))
    await settle()
    expect(location.pathname).toBe('/today')

    // At 22:30 the 21:00 dose is missed: its slot is after the review.
    view.setNow(at('22:30'))
    becomeVisible()
    const heading = await screen.findByRole('heading', { level: 1, name: copy.missed.youMissed(time(at('21:00'))) })
    expect(heading).toBeInTheDocument()
    expect(screen.queryByText(/ of /)).toBeNull() // the only one
  })

  it('after the redirect, focus is on the heading that names the dose (G)', async () => {
    await db.meds.add(amlodipine)
    renderApp(NOW)

    const heading = await screen.findByRole('heading', { level: 1, name: copy.missed.youMissed(time(at('13:00'))) })
    // Focus moves in the effect after the heading names the dose: wait for it (under load the
    // heading can be found a moment before the focus lands; the next test pins what it said).
    await waitFor(() => expect(heading).toHaveFocus())
  })

  it('after the redirect, focus lands on a heading that already names the dose, never on a loading title', async () => {
    await db.meds.add(amlodipine)
    // What each heading said at the moment it took focus: a screen reader reads it then, not later.
    const focused: string[] = []
    const onFocusIn = (event: FocusEvent) => {
      if (event.target instanceof HTMLHeadingElement) focused.push(event.target.textContent ?? '')
    }
    document.addEventListener('focusin', onFocusIn)
    try {
      renderApp(NOW)

      const heading = await screen.findByRole('heading', { level: 1, name: copy.missed.youMissed(time(at('13:00'))) })
      await waitFor(() => expect(heading).toHaveFocus())
      await settle()
      expect(focused).toEqual([copy.missed.youMissed(time(at('13:00')))])
    } finally {
      document.removeEventListener('focusin', onFocusIn)
    }
  })

  it('waits for the ended-course check on start: a course that ended yesterday asks nothing (R54)', async () => {
    const course = makeMed({
      name: 'Amoxicillin',
      periods: [{ schedule: { kind: 'daily', times: ['21:00'] }, startDate: '2026-11-28', endDate: '2026-12-04', from: 0 }],
    })
    await db.meds.add(course)
    renderApp(at('08:00')) // yesterday's 21:00 dose is missed and within 24 hours

    await waitFor(async () => expect((await db.meds.get(course.id))?.status).toBe('finished'))
    await settle()
    expect(location.pathname).toBe('/')
    expect(screen.getByRole('heading', { level: 1, name: copy.today.title })).toBeInTheDocument()
  })
})
