import { localToUtc } from '@tabs-meds/shared'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useMemo, type JSX } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NowProvider } from '../../clock'
import { copy } from '../../copy'
import { logDose } from '../../data/logs'
import { db } from '../../db/db'
import { dosesOnDate } from '../../domain/doses'
import type { Dose, Med } from '../../domain/types'
import { inAppNotifier } from '../../notify/notifier'
import { navigate, useRoute } from '../../router'
import { TodayScreen } from '../../screens/Today'
import { makeMed, makeSnooze, resetDb } from '../../test/db'
import { ToastProvider } from '../../ui/Toast'
import { notifyInOrder, resetTakeGuard, useDoseActions, type DoseData } from './actions'
import { useTodayDoses } from './useToday'

// Counts the calls while keeping the real write.
vi.mock('../../data/logs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/logs')>()
  return { ...actual, logDose: vi.fn(actual.logDose) }
})

const TZ = 'Asia/Manila'
const at = (time: string, date = '2026-12-05'): number => Date.parse(`${date}T${time}:00+08:00`)
const daily = (...times: string[]): Med['periods'] => [{ schedule: { kind: 'daily', times }, startDate: '2026-12-01', from: 0 }]
const toast = () => document.querySelector('.toast[data-open]')
const logsOf = (medId: string) => db.doseLogs.where('medId').equals(medId).toArray()

beforeEach(async () => {
  await resetDb()
  resetTakeGuard()
  vi.mocked(logDose).mockClear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

/**
 * A screen whose data covers today's slots only (as History's days each cover one), acting on a
 * dose whose slot lies outside that: its write can never show in this data.
 */
function TodayOnly({ dose }: { dose: Dose }): JSX.Element {
  const day = useTodayDoses()
  const from = localToUtc(day.today, '00:00', TZ)
  const data = useMemo(() => ({ ...day, logs: day.logs.filter((log) => log.slotAt >= from), logsFrom: from }), [day, from])
  const actions = useDoseActions(data)
  return (
    <button type="button" onClick={() => void actions.log(dose, 'taken', data.now)} disabled={actions.isTaking(dose)}>
      Log it
    </button>
  )
}

describe('the dose actions (R87)', () => {
  it('frees a dose whose slot lies outside the data the screen sees, so it is not locked for good (1)', async () => {
    const metformin = makeMed({ name: 'Metformin', periods: daily('21:00') })
    await db.meds.add(metformin)
    const now = at('14:30')
    const yesterdays = dosesOnDate([metformin], [], [], '2026-12-04', TZ, now)[0]
    expect(yesterdays.status).toBe('missed')
    render(
      <ToastProvider>
        <NowProvider value={now}>
          <TodayOnly dose={yesterdays} />
        </NowProvider>
      </ToastProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Log it' }))
    await waitFor(() => expect(toast()).not.toBeNull())
    await waitFor(() => expect(screen.getByRole('button', { name: 'Log it' })).toBeEnabled())

    // Not locked: a later tap writes again.
    fireEvent.click(screen.getByRole('button', { name: 'Log it' }))
    await waitFor(() => expect(logDose).toHaveBeenCalledTimes(2))
    expect(await logsOf(metformin.id)).toMatchObject([{ slotAt: at('21:00', '2026-12-04'), action: 'taken', at: now }])
  })

  it('a notifier call that throws at once is logged by kind, and the next call still runs (2)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const next = vi.fn(() => Promise.resolve())

    await notifyInOrder([
      {
        kind: 'cancelSnooze',
        run: () => {
          throw new DOMException('gone', 'InvalidStateError')
        },
      },
      { kind: 'syncSchedule', run: next },
    ])

    expect(next).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith('Notifier call failed:', 'cancelSnooze', 'InvalidStateError')
  })

  it('Take all whose second write fails takes back the first, says so, and can be tried again (3)', async () => {
    // R120's press guard reads performance.now: moved on with no real waiting (still running underneath).
    const realNow = performance.now.bind(performance)
    let ahead = 0
    vi.spyOn(performance, 'now').mockImplementation(() => realNow() + ahead)
    const press = { advance: (ms: number) => (ahead += ms) }
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const metformin = makeMed({ name: 'Metformin', periods: daily('08:00') })
    const vitaminD = makeMed({ name: 'Vitamin D', unit: 'capsule', periods: daily('08:00') })
    await db.meds.bulkAdd([metformin, vitaminD])
    const real = vi.mocked(logDose).getMockImplementation()!
    vi.mocked(logDose)
      .mockImplementationOnce(real)
      .mockImplementationOnce(() => Promise.reject(new DOMException('full', 'QuotaExceededError')))
    render(
      <ToastProvider>
        <NowProvider value={at('08:10')}>
          <TodayScreen />
        </NowProvider>
      </ToastProvider>,
    )

    const card = await screen.findByRole('region', { name: /^Next/ })
    fireEvent.click(within(card).getByRole('button', { name: copy.today.takeAll }))

    await waitFor(() => expect(toast()).toHaveTextContent(copy.today.writeFailed))
    expect(logDose).toHaveBeenCalledTimes(2)
    expect(await logsOf(metformin.id)).toEqual([]) // the first write, rolled back
    expect(await logsOf(vitaminD.id)).toEqual([])
    expect(error.mock.calls.flat().map(String).join(' ')).toContain('QuotaExceededError')
    expect(error.mock.calls.flat().map(String).join(' ')).not.toMatch(/Metformin|Vitamin D/)

    // The guard is free again: the same Take all writes both now. (The card may have shown Vitamin D
    // alone for a moment while the first write stood: a retry comes after R120's 600 ms.)
    const takeAll = within(card).getByRole('button', { name: copy.today.takeAll })
    await waitFor(() => expect(takeAll).toBeEnabled())
    press.advance(600)
    fireEvent.click(takeAll)
    await waitFor(async () => expect(await logsOf(metformin.id)).toHaveLength(1))
    await waitFor(async () => expect(await logsOf(vitaminD.id)).toHaveLength(1))
  })
})

describe('one guard, several screens (B)', () => {
  /** A screen whose data never changes on its own: what it wrote never shows in it. */
  function Screen({ data, dose, label }: { data: DoseData; dose: Dose; label: string }): JSX.Element {
    const actions = useDoseActions(data)
    return (
      <button type="button" onClick={() => void actions.log(dose, 'taken', data.now)}>
        {label}
      </button>
    )
  }
  const dataFor = (from: string, now: number): DoseData => ({
    loading: false,
    now,
    tz: TZ,
    today: '2026-12-05',
    timeFormat: 'device',
    logs: [],
    logsFrom: at('00:00', from),
    logsTo: at('00:00', '2026-12-06'),
    snoozes: [],
    todayDoses: [],
  })

  it("a screen whose range leaves the slot out does not free the key another screen's write holds", async () => {
    const metformin = makeMed({ name: 'Metformin', periods: daily('21:00') })
    await db.meds.add(metformin)
    const now = at('14:30')
    const yesterdays = dosesOnDate([metformin], [], [], '2026-12-04', TZ, now)[0]
    const wide = dataFor('2026-12-04', now) // yesterday and today: the slot is inside
    const tree = (narrow: DoseData) => (
      <ToastProvider>
        <Screen data={wide} dose={yesterdays} label="Wide" />
        <Screen data={narrow} dose={yesterdays} label="Narrow" />
      </ToastProvider>
    )
    const view = render(tree(dataFor('2026-12-05', now))) // today only: the slot is outside

    fireEvent.click(screen.getByRole('button', { name: 'Wide' }))
    await waitFor(() => expect(toast()).not.toBeNull())
    view.rerender(tree(dataFor('2026-12-05', now))) // fresh data on the narrow screen
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))

    fireEvent.click(screen.getByRole('button', { name: 'Wide' })) // still guarded: the write has not shown where it can
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(logDose).toHaveBeenCalledTimes(1)
  })
})

describe('a late Undo (R88)', () => {
  /** Today on /, a stand-in elsewhere, so Today can unmount while the toast (in the provider) stays. */
  function Shell(): JSX.Element {
    const route = useRoute()
    return route.name === 'today' ? <TodayScreen /> : <h1 tabIndex={-1}>Elsewhere</h1>
  }
  const tree = (now: number) => (
    <ToastProvider>
      <NowProvider value={now}>
        <Shell />
      </NowProvider>
    </ToastProvider>
  )

  it('after Today has gone, does not send back a snooze whose time passed before the Undo, and still resyncs', async () => {
    const snooze = vi.spyOn(inAppNotifier, 'snooze')
    const syncSchedule = vi.spyOn(inAppNotifier, 'syncSchedule')
    // The last day of a course: taking its 1 PM dose finishes it, so the Undo resyncs the schedule.
    const course = makeMed({
      name: 'Amoxicillin',
      periods: [{ schedule: { kind: 'daily', times: ['13:00'] }, startDate: '2026-12-01', endDate: '2026-12-05', from: 0 }],
    })
    const pending = makeSnooze({ medId: course.id, slotAt: at('13:00'), fireAt: at('13:10') })
    await db.meds.add(course)
    await db.snoozes.add(pending)
    const view = render(tree(at('13:05')))

    const card = await screen.findByRole('region', { name: /^Next/ })
    fireEvent.click(within(card).getByRole('button', { name: /^Take/ }))
    await waitFor(() => expect(toast()).toHaveTextContent(copy.today.courseDone('Amoxicillin')))
    await waitFor(() => expect(syncSchedule).toHaveBeenCalledTimes(1))

    act(() => navigate({ name: 'history' })) // Today unmounts; the toast stays
    view.rerender(tree(at('13:20'))) // the snooze's time has passed
    fireEvent.click(within(toast() as HTMLElement).getByRole('button', { name: copy.common.undo }))

    await waitFor(async () => expect(await logsOf(course.id)).toEqual([]))
    expect(await db.snoozes.get(pending.id)).toEqual(pending) // put back in the data
    await waitFor(() => expect(syncSchedule).toHaveBeenCalledTimes(2))
    expect(snooze).not.toHaveBeenCalled() // but not sent to the notifier: its time is gone
  })
})
