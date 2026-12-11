import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import App from '../../App'
import { NowProvider } from '../../clock'
import { copy } from '../../copy'
import { setSetting } from '../../data/settings'
import { db } from '../../db/db'
import { dosesOnDate } from '../../domain/doses'
import type { Med, Snooze } from '../../domain/types'
import { inAppNotifier } from '../../notify/notifier'
import { makeLog, makeMed, makeSnooze, resetDb } from '../../test/db'

// The edit page (/meds/:id, Task D2): the add flow's three sections on one page, filled
// from the med, with Save at the bottom. Through the real App, so Save's toast and the
// navigation to Meds are the real ones.

// The data layer as written, unless a test makes updateMed fail, or deleteSnooze fail for one snooze.
const updates = vi.hoisted(() => ({ fail: false, failSnooze: null as string | null }))
vi.mock('../../data/snoozes', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/snoozes')>()
  return {
    ...actual,
    deleteSnooze: vi.fn((id: string) =>
      updates.failSnooze === id ? Promise.reject(new Error('QuotaExceededError')) : actual.deleteSnooze(id),
    ),
  }
})
vi.mock('../../data/meds', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/meds')>()
  return {
    ...actual,
    updateMed: vi.fn((...args: Parameters<typeof actual.updateMed>) =>
      updates.fail ? Promise.reject(new Error('QuotaExceededError')) : actual.updateMed(...args),
    ),
  }
})

/** 10:00 on Friday 11 December 2026 in Asia/Manila, where tests run. */
const NOW = Date.parse('2026-12-11T10:00:00+08:00')
const TZ = 'Asia/Manila'
const MIN = 60_000
const t = copy.meds

/** Metformin, daily at 08:00 from 1 December, with today's 08:00 snoozed and yesterday's 23:30 too. */
const metformin = makeMed({
  id: 'med-metformin',
  name: 'Metformin',
  note: 'after breakfast',
  look: { shape: 'oval', color: 'yellow' },
  periods: [{ schedule: { kind: 'daily', times: ['08:00', '20:00'] }, startDate: '2026-12-01', from: 0 }],
})
const todaySlot = Date.parse('2026-12-11T08:00:00+08:00')
const todaySnooze = makeSnooze({ id: 'today', medId: metformin.id, slotAt: todaySlot, fireAt: NOW + 5 * MIN })
const lateSlot = Date.parse('2026-12-10T23:30:00+08:00')
const yesterdaySnooze = makeSnooze({ id: 'yesterday', medId: metformin.id, slotAt: lateSlot, fireAt: NOW + 5 * MIN })

let calls: string[] = []

beforeEach(async () => {
  await resetDb()
  updates.fail = false
  updates.failSnooze = null
  vi.clearAllMocks() // the data mocks count calls per test
  calls = []
  vi.spyOn(inAppNotifier, 'syncSchedule').mockImplementation(async () => {
    calls.push('sync')
  })
  vi.spyOn(inAppNotifier, 'cancelSnooze').mockImplementation(async (id) => {
    calls.push(`cancel:${id}`)
  })
  vi.spyOn(inAppNotifier, 'snooze').mockImplementation(async (s: Snooze) => {
    calls.push(`snooze:${s.id}`)
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

async function renderEdit(med: Med, others: Med[] = []) {
  await db.meds.bulkAdd([med, ...others])
  history.pushState(null, '', `/meds/${med.id}`)
  render(
    <NowProvider value={NOW}>
      <App />
    </NowProvider>,
  )
  await screen.findByRole('textbox', { name: t.name })
}

const button = (name: string | RegExp) => screen.getByRole('button', { name })
const nameField = () => screen.getByRole('textbox', { name: t.name })
const toast = () => document.querySelector('.toast-message') as HTMLElement

async function press(target: string | RegExp | HTMLElement) {
  const element = target instanceof HTMLElement ? target : button(target)
  await act(async () => fireEvent.click(element))
}

/** The hour part of the nth time field ("Time 1", "Time 2", or "Time" when there is one). */
function hourOf(label: string) {
  return within(screen.getByRole('group', { name: label })).getByRole('spinbutton', { name: /^hour,/ })
}

/** Moves a time field's hour by `steps` with the arrow keys, then leaves the times group. */
function stepHour(label: string, steps: number) {
  const hour = hourOf(label)
  act(() => hour.focus())
  for (let i = 0; i < Math.abs(steps); i++) fireEvent.keyDown(hour, { key: steps > 0 ? 'ArrowUp' : 'ArrowDown' })
  act(() => nameField().focus())
}

/**
 * Turns on "Stop on a date" and makes the last day today, 11 December 2026, with the
 * arrow keys: the first press on an empty part gives the start date's (12/01/2026).
 */
async function stopToday() {
  await press(screen.getByRole('checkbox', { name: t.stopOnDate }))
  const [month, day, year] = within(screen.getByRole('group', { name: t.endDate })).getAllByRole('spinbutton')
  for (const [segment, presses] of [[month, 1], [day, 11], [year, 1]] as const) {
    act(() => segment.focus())
    for (let i = 0; i < presses; i++) fireEvent.keyDown(segment, { key: 'ArrowUp' })
  }
}

async function save() {
  await press(t.save)
  await waitFor(() => expect(location.pathname).toBe('/meds'))
}

describe('Edit med', () => {
  it('shows the add flow\'s three sections on one page, filled from the med', async () => {
    await renderEdit(metformin)

    expect(screen.getByRole('heading', { level: 1, name: 'Metformin' })).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      t.whatTitle,
      t.whenTitle,
      t.lookTitle,
    ])
    expect(nameField()).toHaveValue('Metformin')
    expect(screen.getByRole('radio', { name: t.units.tablet })).toBeChecked()
    expect(screen.getByRole('radio', { name: t.kinds.daily })).toBeChecked()
    expect(screen.getByRole('group', { name: t.time(1) })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: t.time(2) })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: t.note })).toHaveValue('after breakfast')
    expect(screen.getByRole('radio', { name: t.shapes.oval })).toBeChecked()
    expect(screen.getByRole('radio', { name: copy.format.colors.yellow })).toBeChecked()
    expect(screen.getByRole('link', { name: copy.nav.meds })).toHaveAttribute('href', '/meds')
    // Save, then Finish, then Delete at the very bottom.
    const order = screen.getAllByRole('button').map((b) => b.textContent)
    expect(order.slice(-3)).toEqual([t.save, t.finish('Metformin'), t.deleteMed('Metformin')])
  })

  it('saves a new name and keeps the history and the schedule as they were', async () => {
    const log = makeLog({ medId: metformin.id, slotAt: todaySlot })
    await db.doseLogs.add(log)
    await db.snoozes.bulkAdd([todaySnooze, yesterdaySnooze])
    await renderEdit(metformin)

    fireEvent.change(nameField(), { target: { value: '  Metformin XR ' } })
    await save()

    const stored = await db.meds.get(metformin.id)
    expect(stored).toEqual({ ...metformin, name: 'Metformin XR' })
    expect(await db.doseLogs.toArray()).toEqual([log])
    expect(await db.snoozes.count()).toBe(2)
    expect(toast()).toHaveTextContent(t.saved)
    await waitFor(() => expect(calls).toEqual(['sync']))
  })

  it('a new time says new times start now, and drops only the snoozes of today\'s old slots', async () => {
    await db.snoozes.bulkAdd([todaySnooze, yesterdaySnooze])
    await renderEdit(metformin)

    stepHour(t.time(1), 1) // 08:00 -> 09:00
    await save()

    const stored = await db.meds.get(metformin.id)
    expect(stored?.periods).toHaveLength(2)
    expect(stored?.periods[1].schedule).toEqual({ kind: 'daily', times: ['09:00', '20:00'] })
    expect(toast()).toHaveTextContent(t.newTimes)
    expect((await db.snoozes.toArray()).map((s) => s.id)).toEqual(['yesterday'])
    await waitFor(() => expect(calls).toEqual(['cancel:today', 'sync']))
  })

  it('times put in another order are the same schedule: the snoozes stay and it just says Saved', async () => {
    const reversed = makeMed({
      ...metformin,
      periods: [{ schedule: { kind: 'daily', times: ['20:00', '08:00'] }, startDate: '2026-12-01', from: 0 }],
    })
    await db.snoozes.add(todaySnooze)
    await renderEdit(reversed)

    await save()

    expect(toast()).toHaveTextContent(t.saved)
    expect(await db.snoozes.count()).toBe(1)
    await waitFor(() => expect(calls).toEqual(['sync']))
  })

  it('a new last day alone keeps the snoozes and says Saved', async () => {
    await db.snoozes.add(todaySnooze)
    await renderEdit(metformin)

    await stopToday()
    await save()

    expect((await db.meds.get(metformin.id))?.periods.at(-1)?.endDate).toBe('2026-12-11')
    expect(toast()).toHaveTextContent(t.saved)
    expect(await db.snoozes.count()).toBe(1)
    await waitFor(() => expect(calls).toEqual(['sync']))
  })

  it('R53, end to end: after an edit at 10:00 from 08:00 to 09:00 and 20:00, today has no unlogged 08:00', async () => {
    const once = makeMed({
      ...metformin,
      periods: [{ schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-12-01', from: 0 }],
    })
    await setSetting('timeFormat', '24h') // the arrow keys then run through all 24 hours
    await renderEdit(once)
    await waitFor(() => expect(screen.queryByRole('spinbutton', { name: /^AM\/PM,/ })).toBeNull())

    stepHour(t.time(null), 1) // 08:00 -> 09:00
    await press(t.addTime) // the next round hour: 11:00
    stepHour(t.time(2), 9) // 11:00 -> 20:00
    await save()

    const stored = await db.meds.get(once.id)
    expect(stored?.periods.at(-1)?.schedule).toEqual({ kind: 'daily', times: ['09:00', '20:00'] })
    // The new times start now (10:00): today keeps 20:00, and the old 08:00 is gone, not missed.
    const doses = dosesOnDate(await db.meds.toArray(), [], [], '2026-12-11', TZ, NOW)
    expect(doses.map((d) => d.slotAt)).toEqual([Date.parse('2026-12-11T20:00:00+08:00')])
    expect(doses.some((d) => d.slotAt === todaySlot)).toBe(false)
  })

  it('R53, end to end: after an end-date-only edit, today still has its 08:00', async () => {
    const once = makeMed({
      ...metformin,
      periods: [{ schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-12-01', from: 0 }],
    })
    await renderEdit(once)

    await stopToday()
    await save()

    const doses = dosesOnDate(await db.meds.toArray(), [], [], '2026-12-11', TZ, NOW)
    expect(doses.map((d) => d.slotAt)).toEqual([todaySlot])
  })

  it('shows an error in words next to the field and saves nothing', async () => {
    const { updateMed } = await import('../../data/meds')
    await renderEdit(metformin)

    fireEvent.change(nameField(), { target: { value: '  ' } })
    await press(t.save)

    await waitFor(() => expect(nameField()).toHaveFocus())
    expect(nameField()).toHaveAccessibleDescription(expect.stringContaining(t.errors.name))
    expect(location.pathname).toBe(`/meds/${metformin.id}`)
    expect(vi.mocked(updateMed)).not.toHaveBeenCalled()
  })

  it('a stored date out of bounds (restored from a file) shows the year error on Save, not a crash', async () => {
    const old = makeMed({
      ...metformin,
      periods: [{ schedule: { kind: 'daily', times: ['08:00'] }, startDate: '1999-12-01', from: 0 }],
    })
    await renderEdit(old)

    await press(t.save)

    await waitFor(() => expect(screen.getByText(t.errors.year)).toBeInTheDocument())
    expect(location.pathname).toBe(`/meds/${old.id}`)
  })

  it('says so when Save does not save, and stays with the entries', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    updates.fail = true
    await renderEdit(metformin)

    fireEvent.change(nameField(), { target: { value: 'Metformin XR' } })
    await press(t.save)

    await waitFor(() => expect(toast()).toHaveTextContent(t.saveFailed))
    expect(error).toHaveBeenCalledWith(expect.any(String), 'Error')
    expect(nameField()).toHaveValue('Metformin XR')
    expect(button(t.save)).toBeEnabled()
    expect(calls).toEqual([])
  })

  it('never waits on the reminders after Save', async () => {
    // A sync that doesn't end while the test runs. It ends after, so the next test's reminders aren't held up.
    let end = () => {}
    vi.mocked(inAppNotifier.syncSchedule).mockImplementation(() => new Promise<void>((resolve) => (end = resolve)))
    onTestFinished(() => end())
    await renderEdit(metformin)

    await save()

    expect(toast()).toHaveTextContent(t.saved)
  })

  it('B: a snooze that fails to delete stops the save before the med changes; the ones deleted are cancelled, and a retry drops the rest', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const first = makeSnooze({ id: 'a-today', medId: metformin.id, slotAt: todaySlot, fireAt: NOW + 5 * MIN })
    const second = makeSnooze({ id: 'b-today', medId: metformin.id, slotAt: todaySlot, fireAt: NOW + 15 * MIN })
    await db.snoozes.bulkAdd([first, second, yesterdaySnooze])
    updates.failSnooze = 'b-today'
    await renderEdit(metformin)

    stepHour(t.time(1), 1) // 08:00 -> 09:00
    await press(t.save)

    await waitFor(() => expect(toast()).toHaveTextContent(t.saveFailed))
    expect(error).toHaveBeenCalledWith(expect.any(String), 'Error')
    expect(location.pathname).toBe(`/meds/${metformin.id}`)
    expect((await db.meds.get(metformin.id))?.periods).toHaveLength(1) // the schedule did not change
    await waitFor(() => expect(calls).toEqual(['cancel:a-today']))

    updates.failSnooze = null
    await save()

    expect(toast()).toHaveTextContent(t.newTimes)
    expect((await db.meds.get(metformin.id))?.periods).toHaveLength(2)
    expect((await db.snoozes.toArray()).map((s) => s.id)).toEqual(['yesterday'])
    await waitFor(() => expect(calls).toEqual(['cancel:a-today', 'cancel:b-today', 'sync']))
  })

  it('B: when updateMed fails after the stale snoozes went, it says so and still cancels them', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await db.snoozes.bulkAdd([todaySnooze, yesterdaySnooze])
    updates.fail = true
    await renderEdit(metformin)

    stepHour(t.time(1), 1)
    await press(t.save)

    await waitFor(() => expect(toast()).toHaveTextContent(t.saveFailed))
    expect((await db.meds.get(metformin.id))?.periods).toHaveLength(1)
    await waitFor(() => expect(calls).toEqual(['cancel:today']))
    expect(button(t.save)).toBeEnabled()
  })

  it('E: Enter in the name field saves', async () => {
    await renderEdit(metformin)

    fireEvent.change(nameField(), { target: { value: 'Metformin XR' } })
    act(() => nameField().focus())
    fireEvent.keyDown(nameField(), { key: 'Enter' })

    await waitFor(() => expect(location.pathname).toBe('/meds'))
    expect((await db.meds.get(metformin.id))?.name).toBe('Metformin XR')
  })

  it('H: a double press on Save saves once', async () => {
    const { updateMed } = await import('../../data/meds')
    await renderEdit(metformin)

    await act(async () => {
      fireEvent.click(button(t.save))
      fireEvent.click(button(t.save))
    })

    await waitFor(() => expect(location.pathname).toBe('/meds'))
    expect(vi.mocked(updateMed)).toHaveBeenCalledTimes(1)
  })

  it('shows "no longer exists" for an unknown med, with a way back to Meds', async () => {
    history.pushState(null, '', '/meds/gone')
    render(
      <NowProvider value={NOW}>
        <App />
      </NowProvider>,
    )

    expect(await screen.findByText(t.notFound)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: t.goToMeds })).toHaveAttribute('href', '/meds')
  })
})

describe('Edit med, finished', () => {
  const finished = makeMed({
    ...metformin,
    status: 'finished',
    periods: [{ ...metformin.periods[0], to: Date.parse('2026-12-08T00:00:00+08:00') }],
  })

  it('has no schedule section: one line says it is finished, with Restart', async () => {
    await renderEdit({ ...finished, look: undefined })

    expect(screen.getByText(t.finishedLine)).toBeInTheDocument()
    expect(screen.queryByRole('radiogroup', { name: t.howOften })).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: t.time(1) })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: t.finish('Metformin') })).not.toBeInTheDocument()
    expect(button(t.restart)).toBeInTheDocument()
    expect(button(t.deleteMed('Metformin'))).toBeInTheDocument()
    // The edit page has no Skip, so its empty look preview doesn't offer one.
    expect(screen.getByText(t.noLookEdit)).toBeInTheDocument()
  })

  it('saves its name and keeps its periods', async () => {
    await renderEdit(finished)

    fireEvent.change(nameField(), { target: { value: 'Metformin XR' } })
    await save()

    expect(await db.meds.get(finished.id)).toEqual({ ...finished, name: 'Metformin XR' })
    expect(toast()).toHaveTextContent(t.saved)
  })

  it('Restart brings back the schedule section, with Undo', async () => {
    await renderEdit(finished)

    await press(t.restart)

    expect(await screen.findByRole('radiogroup', { name: t.howOften })).toBeInTheDocument()
    // Restart went with its line: focus is on the schedule's heading.
    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: t.whenTitle })).toHaveFocus())
    expect(toast()).toHaveTextContent(t.restarted('Metformin'))
    expect((await db.meds.get(finished.id))?.status).toBe('active')
    await waitFor(() => expect(calls).toEqual(['sync']))

    await press(copy.common.undo)

    expect(await screen.findByText(t.finishedLine)).toBeInTheDocument()
    expect((await db.meds.get(finished.id))?.status).toBe('finished')
  })
})
