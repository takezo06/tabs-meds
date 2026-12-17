import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import App from '../App'
import { NowProvider } from '../clock'
import { copy } from '../copy'
import { db } from '../db/db'
import { formatAmount, scheduleSummary } from '../domain/format'
import type { Med, Snooze } from '../domain/types'
import { inAppNotifier } from '../notify/notifier'
import { makeLog, makeMed, makeSnooze, resetDb } from '../test/db'
import { navigate } from '../router'

// The Meds list and the actions on a med (Task D2), through the real App: the toast and
// its Undo live in App's ToastProvider, so they outlive the screen that showed them.

// The data layer as written, unless a test makes a write fail (a full disk, a closed db).
// Or makes Delete's Undo fail, or holds the writes until it lets them go.
const write = vi.hoisted(() => ({
  fail: null as null | 'finishMed' | 'restartMed' | 'deleteMed',
  failUndo: false,
  hold: null as Promise<void> | null,
}))
/** While on, the meds never arrive: every screen stays in its loading state until a test lets them go. */
const hold = vi.hoisted(() => ({ loading: false }))
vi.mock('../data/meds', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../data/meds')>()
  const useMeds: typeof actual.useMeds = () => {
    const meds = actual.useMeds()
    return hold.loading ? undefined : meds
  }
  const failing =
    <A extends unknown[], R>(name: 'finishMed' | 'restartMed' | 'deleteMed' | 'updateMed', real: (...args: A) => Promise<R>) =>
    (...args: A): Promise<R> => {
      const run = () => (write.fail === name ? Promise.reject(new Error('QuotaExceededError')) : real(...args))
      return write.hold ? write.hold.then(run) : run()
    }
  return {
    ...actual,
    useMeds,
    updateMed: vi.fn(failing('updateMed', actual.updateMed)),
    finishMed: vi.fn(failing('finishMed', actual.finishMed)),
    restartMed: vi.fn(failing('restartMed', actual.restartMed)),
    deleteMed: vi.fn(
      failing('deleteMed', async (id: string) => {
        const result = await actual.deleteMed(id)
        const undo = () => (write.failUndo ? Promise.reject(new Error('AbortError')) : result.undo())
        return { ...result, undo }
      }),
    ),
  }
})

/** 10:00 on Friday 11 December 2026 in Asia/Manila, where tests run. */
const NOW = Date.parse('2026-12-11T10:00:00+08:00')
const MIN = 60_000
const t = copy.meds

const metformin = makeMed({ id: 'med-metformin', name: 'Metformin' })
const amlodipine = makeMed({
  id: 'med-amlodipine',
  name: 'Amlodipine',
  look: { shape: 'round', color: 'white' },
  periods: [{ schedule: { kind: 'weekdays', days: [1, 3, 5], times: ['13:00'] }, startDate: '2026-12-01', from: 0 }],
})
const ibuprofen = makeMed({
  id: 'med-ibuprofen',
  name: 'Ibuprofen',
  amount: 1.5,
  unit: 'capsule',
  periods: [{ schedule: { kind: 'asNeeded' }, startDate: '2026-12-01', from: 0 }],
})
const amoxicillin = makeMed({
  id: 'med-amoxicillin',
  name: 'Amoxicillin',
  unit: 'capsule',
  status: 'finished',
  periods: [
    {
      schedule: { kind: 'interval', everyHours: 8, startTime: '06:00' },
      startDate: '2026-12-01',
      endDate: '2026-12-07',
      from: 0,
      to: Date.parse('2026-12-08T00:00:00+08:00'),
    },
  ],
})

/** Every notifier call, in order: "sync", "cancel:<id>", "snooze:<id>". */
let calls: string[] = []

beforeEach(async () => {
  hold.loading = false
  await resetDb()
  write.fail = null
  write.failUndo = false
  write.hold = null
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

async function renderAt(path: string, meds: Med[] = []) {
  await db.meds.bulkAdd(meds)
  history.pushState(null, '', path)
  const view = render(
    <NowProvider value={NOW}>
      <App />
    </NowProvider>,
  )
  /** Moves the clock to `time`, as minutes passing would. */
  return {
    setClock: (time: number) =>
      view.rerender(
        <NowProvider value={time}>
          <App />
        </NowProvider>,
      ),
  }
}

const button = (name: string | RegExp) => screen.getByRole('button', { name })
const section = (name: string) => screen.getByRole('region', { name })
const toast = () => document.querySelector('.toast-message') as HTMLElement

/** The names of the meds listed under a section heading, in order. */
function namesIn(name: string): string[] {
  return within(section(name))
    .getAllByRole('link')
    .map((link) => link.querySelector('.meds-row-name')?.textContent ?? '')
}

/** Clicks a button, found by its name or given. */
async function press(target: string | RegExp | HTMLElement) {
  const element = target instanceof HTMLElement ? target : button(target)
  await act(async () => fireEvent.click(element))
}

describe('Meds list: while the meds load', () => {
  const title = () => screen.getByRole('heading', { level: 1, name: t.title })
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

  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows the title at once, three med rows of skeleton only after 300 ms, and neither them nor aria-busy once the meds are in', async () => {
    hold.loading = true
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }) // IndexedDB keeps its own clock
    const { setClock } = await renderAt('/meds', [metformin, amlodipine, ibuprofen])

    expect(title()).toBeInTheDocument()
    expect(busyRegion()).toHaveAttribute('aria-busy', 'true')
    expect(busyRegion()).not.toContainElement(title())
    advance(299)
    expect(blocks()).toHaveLength(0)
    expect(title()).toBeInTheDocument()

    advance(1)
    // The loaded layout's own containers: Add a med, then a section of three cards.
    const group = document.querySelector('.skeleton-group')!
    expect(group).toHaveAttribute('aria-hidden', 'true')
    expect(busyRegion()).toContainElement(group as HTMLElement)
    expect(blocks().length).toBeGreaterThan(0)
    for (const block of blocks()) expect(group).toContainElement(block as HTMLElement)
    expect(group.querySelector('.meds-add .skeleton')).not.toBeNull()
    expect(group.querySelectorAll('.meds-section .meds-list > .meds-item > .meds-row')).toHaveLength(3)
    for (const row of group.querySelectorAll('.meds-row')) {
      expect(row.querySelector('.meds-row-text .meds-row-name .skeleton')).not.toBeNull()
      expect(row.querySelector('.meds-row-text .meds-row-detail .skeleton')).not.toBeNull()
    }
    expect(screen.queryByRole('link', { name: /Metformin/ })).toBeNull()

    vi.useRealTimers()
    hold.loading = false
    setClock(NOW)

    expect(await screen.findByRole('link', { name: /Metformin/ })).toBeInTheDocument()
    expect(blocks()).toHaveLength(0)
    expect(document.querySelector('.skeleton-group')).toBeNull()
    expect(busyRegion()).toBeNull()
    expect(title()).toBeInTheDocument()
  })

  it('draws no skeleton at all when the meds come within 300 ms, however long the screen then stays', async () => {
    hold.loading = true
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { setClock } = await renderAt('/meds', [metformin])
    await tick(299) // the meds load behind the hold, and are let go 1 ms before the skeleton would show
    expect(blocks()).toHaveLength(0)

    hold.loading = false // the clock stays fake: the 300 ms timer is still pending
    setClock(NOW)
    expect(screen.getByRole('link', { name: /Metformin/ })).toBeInTheDocument() // a sync query: findBy's own wait would need the real clock
    expect(blocks()).toHaveLength(0)
    expect(busyRegion()).toBeNull()

    advance(5_000) // far past 300 ms: the wait is over, and nothing comes of it
    expect(blocks()).toHaveLength(0)
    expect(document.querySelector('.skeleton-group')).toBeNull()
    expect(busyRegion()).toBeNull()
  })
})

describe('Meds list', () => {
  it('shows Active, As needed and Finished, each sorted by name, each row a link to its edit page', async () => {
    const zoloft = makeMed({ id: 'med-zoloft', name: 'Zoloft' })
    await renderAt('/meds', [metformin, zoloft, amlodipine, ibuprofen, amoxicillin])

    expect(screen.getByRole('heading', { level: 1, name: t.title })).toBeInTheDocument()
    await waitFor(() => expect(namesIn(t.active)).toEqual(['Amlodipine', 'Metformin', 'Zoloft']))
    expect(namesIn(t.asNeeded)).toEqual(['Ibuprofen'])
    expect(namesIn(t.finished)).toEqual(['Amoxicillin'])
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([t.active, t.asNeeded, t.finished])

    const row = within(section(t.active)).getByRole('link', { name: /Amlodipine/ })
    expect(row).toHaveAttribute('href', '/meds/med-amlodipine')
    expect(row).toHaveTextContent(formatAmount(1, 'tablet'))
    expect(row.textContent?.replace(/\s+/g, ' ')).toContain(
      scheduleSummary(amlodipine.periods[0], 'device').replace(/\s+/g, ' '),
    )
    // The picture is decorative: the name is right beside it.
    expect(row.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    expect(within(section(t.asNeeded)).getByRole('link')).toHaveTextContent(formatAmount(1.5, 'capsule'))
  })

  it("names each row's link with spaces between its words: name, amount, then schedule (P1)", async () => {
    await renderAt('/meds', [metformin])

    const row = await within(await screen.findByRole('region', { name: t.active })).findByRole('link', { name: /Metformin/ })
    const summary = scheduleSummary(metformin.periods[0], 'device')
    // The dot between amount and schedule is hidden from screen readers; the words never run together.
    expect(row).toHaveAccessibleName(`Metformin ${formatAmount(1, 'tablet')} ${summary}`)
  })

  it('hides the heading of an empty section', async () => {
    await renderAt('/meds', [metformin])

    await waitFor(() => expect(namesIn(t.active)).toEqual(['Metformin']))
    expect(screen.queryByRole('heading', { name: t.asNeeded })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: t.finished })).not.toBeInTheDocument()
  })

  it('has Add a med at the top, which opens the add flow', async () => {
    await renderAt('/meds', [metformin])
    await waitFor(() => expect(namesIn(t.active)).toEqual(['Metformin']))

    expect(screen.getByRole('button', { name: t.addMed })).toHaveAttribute('aria-keyshortcuts', 'N')
    await press(t.addMed)

    expect(location.pathname).toBe('/meds/new')
  })

  it('with no meds, says so and offers Add a med', async () => {
    await renderAt('/meds')

    expect(await screen.findByText(t.empty)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 2 })).not.toBeInTheDocument()
    await press(t.addMed)
    expect(location.pathname).toBe('/meds/new')
  })

  it('restarts a finished med from its row with one tap, with Undo', async () => {
    await renderAt('/meds', [metformin, amoxicillin])
    await waitFor(() => expect(namesIn(t.finished)).toEqual(['Amoxicillin']))

    await press(t.restartMed('Amoxicillin'))

    await waitFor(() => expect(namesIn(t.active)).toEqual(['Amoxicillin', 'Metformin']))
    expect(screen.queryByRole('heading', { name: t.finished })).not.toBeInTheDocument()
    // Its Restart is gone: focus followed the med to Active.
    await waitFor(() => expect(within(section(t.active)).getByRole('link', { name: /Amoxicillin/ })).toHaveFocus())
    expect(toast()).toHaveTextContent(t.restarted('Amoxicillin'))
    await waitFor(() => expect(calls).toEqual(['sync']))

    await press(copy.common.undo)

    await waitFor(() => expect(namesIn(t.finished)).toEqual(['Amoxicillin']))
    expect((await db.meds.get(amoxicillin.id))?.status).toBe('finished')
    await waitFor(() => expect(calls).toEqual(['sync', 'sync']))
  })

  it("keeps a row's Restart off while it runs, so a double tap restarts once", async () => {
    const { restartMed } = await import('../data/meds')
    await renderAt('/meds', [amoxicillin])
    await waitFor(() => expect(namesIn(t.finished)).toEqual(['Amoxicillin']))

    await act(async () => {
      fireEvent.click(button(t.restartMed('Amoxicillin')))
      fireEvent.click(button(t.restartMed('Amoxicillin')))
    })

    await waitFor(() => expect(namesIn(t.active)).toEqual(['Amoxicillin']))
    expect(vi.mocked(restartMed)).toHaveBeenCalledTimes(1)
    expect((await db.meds.get(amoxicillin.id))?.periods).toHaveLength(2)
  })

  it('says so when a restart does not save, and lets you try again', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    write.fail = 'restartMed'
    await renderAt('/meds', [amoxicillin])
    await waitFor(() => expect(namesIn(t.finished)).toEqual(['Amoxicillin']))

    await press(t.restartMed('Amoxicillin'))

    await waitFor(() => expect(toast()).toHaveTextContent(t.saveFailed))
    expect(error).toHaveBeenCalledWith(expect.any(String), 'Error')
    expect(error.mock.calls.flat().join(' ')).not.toContain('Amoxicillin')
    expect(button(t.restartMed('Amoxicillin'))).toBeEnabled()
    expect(calls).toEqual([])
  })
})

describe('Finish, Restart and Delete', () => {
  it('Finish moves the med under Finished, and Restart there brings it back to Active', async () => {
    await renderAt(`/meds/${metformin.id}`, [metformin, ibuprofen])
    await press(await screen.findByRole('button', { name: t.finish('Metformin') }))

    await waitFor(() => expect(location.pathname).toBe('/meds'))
    expect(toast()).toHaveTextContent(t.finishedToast('Metformin'))
    await waitFor(() => expect(namesIn(t.finished)).toEqual(['Metformin']))
    expect(screen.queryByRole('heading', { name: t.active })).not.toBeInTheDocument()

    await press(t.restartMed('Metformin'))

    await waitFor(() => expect(namesIn(t.active)).toEqual(['Metformin']))
    expect((await db.meds.get(metformin.id))?.status).toBe('active')
  })

  it('Finish cancels exactly the snoozes it deleted, and its Undo re-sends only those still ahead', async () => {
    const ahead = makeSnooze({ id: 'ahead', medId: metformin.id, slotAt: NOW - 5 * MIN, fireAt: NOW + 5 * MIN })
    const passed = makeSnooze({ id: 'passed', medId: metformin.id, slotAt: NOW - 30 * MIN, fireAt: NOW - 20 * MIN })
    const other = makeSnooze({ id: 'other', medId: ibuprofen.id, slotAt: NOW - 5 * MIN, fireAt: NOW + 5 * MIN })
    await db.snoozes.bulkAdd([ahead, passed, other])
    await renderAt(`/meds/${metformin.id}`, [metformin, ibuprofen])

    await press(await screen.findByRole('button', { name: t.finish('Metformin') }))

    await waitFor(() => expect(calls).toEqual(['cancel:ahead', 'cancel:passed', 'sync']))
    expect(await db.snoozes.toArray()).toEqual([other])

    await press(copy.common.undo)

    await waitFor(() => expect(calls).toEqual(['cancel:ahead', 'cancel:passed', 'sync', 'snooze:ahead', 'sync']))
    expect((await db.meds.get(metformin.id))?.status).toBe('active')
    expect(await db.snoozes.count()).toBe(3)
  })

  it('Delete goes to Meds with a toast that stays, and Undo there brings back the med and its logs', async () => {
    const logs = [
      makeLog({ medId: metformin.id, slotAt: Date.parse('2026-12-10T08:00:00+08:00') }),
      makeLog({ medId: metformin.id, slotAt: Date.parse('2026-12-11T08:00:00+08:00') }),
    ]
    const snooze = makeSnooze({ id: 'snz', medId: metformin.id, slotAt: NOW - 5 * MIN, fireAt: NOW + 5 * MIN })
    await db.doseLogs.bulkAdd(logs)
    await db.snoozes.add(snooze)
    await renderAt(`/meds/${metformin.id}`, [metformin, ibuprofen])

    await press(await screen.findByRole('button', { name: t.deleteMed('Metformin') }))

    await waitFor(() => expect(location.pathname).toBe('/meds'))
    expect(toast()).toHaveTextContent(t.deleted('Metformin'))
    expect(await db.meds.get(metformin.id)).toBeUndefined()
    expect(await db.doseLogs.count()).toBe(0)
    await waitFor(() => expect(calls).toEqual(['cancel:snz', 'sync']))
    // Persistent (R64): Undo is the only way back, so the toast has Close and no timer.
    expect(button(copy.common.close)).toBeInTheDocument()
    await waitFor(() => expect(namesIn(t.asNeeded)).toEqual(['Ibuprofen']))
    expect(screen.queryByRole('heading', { name: t.active })).not.toBeInTheDocument()

    await press(copy.common.undo)

    await waitFor(() => expect(namesIn(t.active)).toEqual(['Metformin']))
    expect(await db.meds.get(metformin.id)).toEqual(metformin)
    expect(await db.doseLogs.where('medId').equals(metformin.id).sortBy('slotAt')).toEqual(
      [...logs].sort((a, b) => a.slotAt - b.slotAt),
    )
    await waitFor(() => expect(calls).toEqual(['cancel:snz', 'sync', 'snooze:snz', 'sync']))
  })

  it('a double press on Delete deletes once', async () => {
    const { deleteMed } = await import('../data/meds')
    await renderAt(`/meds/${metformin.id}`, [metformin])
    const del = await screen.findByRole('button', { name: t.deleteMed('Metformin') })

    await act(async () => {
      fireEvent.click(del)
      fireEvent.click(del)
    })

    await waitFor(() => expect(location.pathname).toBe('/meds'))
    expect(vi.mocked(deleteMed)).toHaveBeenCalledTimes(1)
  })

  it('never waits on the reminders: a sync that never ends still gives the toast and the list', async () => {
    // A sync that doesn't end while the test runs. It ends after, so the next test's reminders aren't held up.
    let end = () => {}
    vi.mocked(inAppNotifier.syncSchedule).mockImplementation(() => new Promise<void>((resolve) => (end = resolve)))
    onTestFinished(() => end())
    await renderAt(`/meds/${metformin.id}`, [metformin])

    await press(await screen.findByRole('button', { name: t.finish('Metformin') }))

    await waitFor(() => expect(location.pathname).toBe('/meds'))
    expect(toast()).toHaveTextContent(t.finishedToast('Metformin'))
  })

  it('a reminder failure is logged by its kind only, and the screen goes on', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(inAppNotifier.syncSchedule).mockRejectedValue(new TypeError('Metformin: network down'))
    await renderAt(`/meds/${metformin.id}`, [metformin])

    await press(await screen.findByRole('button', { name: t.finish('Metformin') }))

    await waitFor(() => expect(warn).toHaveBeenCalledWith(expect.any(String), 'TypeError'))
    expect(warn.mock.calls.flat().join(' ')).not.toContain('Metformin')
    expect(location.pathname).toBe('/meds')
  })

  it('says so when Finish or Delete does not save, and stays on the page', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    write.fail = 'finishMed'
    await renderAt(`/meds/${metformin.id}`, [metformin])
    const finish = await screen.findByRole('button', { name: t.finish('Metformin') })

    await press(finish)

    await waitFor(() => expect(toast()).toHaveTextContent(t.saveFailed))
    expect(location.pathname).toBe(`/meds/${metformin.id}`)
    expect(finish).toBeEnabled()

    write.fail = 'deleteMed'
    await press(t.deleteMed('Metformin'))

    await waitFor(() => expect(error).toHaveBeenCalledTimes(2))
    expect(location.pathname).toBe(`/meds/${metformin.id}`)
    expect(await db.meds.get(metformin.id)).toEqual(metformin)
    expect(calls).toEqual([])
  })

  it("R88: Delete's Undo pressed after a snooze's time has passed does not send that snooze again", async () => {
    const snooze = makeSnooze({ id: 'snz', medId: metformin.id, slotAt: NOW - 5 * MIN, fireAt: NOW + 5 * MIN })
    await db.snoozes.add(snooze)
    // No finished med: nothing on the Meds list shows Restart.
    const { setClock } = await renderAt(`/meds/${metformin.id}`, [metformin, ibuprofen])
    await press(await screen.findByRole('button', { name: t.deleteMed('Metformin') }))
    await waitFor(() => expect(calls).toEqual(['cancel:snz', 'sync']))
    expect(screen.queryByRole('heading', { name: t.finished })).not.toBeInTheDocument()

    setClock(NOW + 20 * MIN) // the toast stays (R64); the snooze's time goes by

    await press(copy.common.undo)

    await waitFor(() => expect(calls).toEqual(['cancel:snz', 'sync', 'sync']))
    expect(await db.snoozes.toArray()).toEqual([snooze]) // the data is back all the same
  })

  it("R88: Delete's Undo pressed while a snooze is still ahead sends it again", async () => {
    const snooze = makeSnooze({ id: 'snz', medId: metformin.id, slotAt: NOW - 5 * MIN, fireAt: NOW + 30 * MIN })
    await db.snoozes.add(snooze)
    const { setClock } = await renderAt(`/meds/${metformin.id}`, [metformin, ibuprofen])
    await press(await screen.findByRole('button', { name: t.deleteMed('Metformin') }))
    await waitFor(() => expect(calls).toEqual(['cancel:snz', 'sync']))

    setClock(NOW + 20 * MIN)

    await press(copy.common.undo)

    await waitFor(() => expect(calls).toEqual(['cancel:snz', 'sync', 'snooze:snz', 'sync']))
  })

  it('an Undo that fails says so, logged by its kind only, with no unhandled rejection', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    write.failUndo = true
    await renderAt(`/meds/${metformin.id}`, [metformin])
    await press(await screen.findByRole('button', { name: t.deleteMed('Metformin') }))
    await waitFor(() => expect(location.pathname).toBe('/meds'))

    await press(copy.common.undo)

    await waitFor(() => expect(toast()).toHaveTextContent(copy.common.undoFailed))
    expect(error).toHaveBeenCalledWith(expect.any(String), 'Error')
    expect(error.mock.calls.flat().join(' ')).not.toContain('Metformin')
    expect(await db.meds.get(metformin.id)).toBeUndefined()
    await waitFor(() => expect(calls).toEqual(['sync']))
  })

  it('a double press on Finish finishes once', async () => {
    const { finishMed } = await import('../data/meds')
    await renderAt(`/meds/${metformin.id}`, [metformin])
    const finish = await screen.findByRole('button', { name: t.finish('Metformin') })

    await act(async () => {
      fireEvent.click(finish)
      fireEvent.click(finish)
    })

    await waitFor(() => expect(location.pathname).toBe('/meds'))
    expect(vi.mocked(finishMed)).toHaveBeenCalledTimes(1)
  })
})

describe('Save, Finish and Delete: someone who left while it saved stays where they went (R113)', () => {
  /** A promise to hold the writes with, and the function that lets them go. */
  function gate() {
    let open = () => {}
    write.hold = new Promise<void>((resolve) => (open = resolve))
    return open
  }

  /** Lets the held write, its toast and any navigation after it settle. */
  async function settle() {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30))
    })
  }

  const actions: [string, () => Promise<void>][] = [
    [
      'Save',
      async () => {
        fireEvent.change(screen.getByRole('textbox', { name: t.name }), { target: { value: 'Metformin XR' } })
        await press(t.save)
      },
    ],
    ['Finish', () => press(t.finish('Metformin'))],
    ['Delete', () => press(t.deleteMed('Metformin'))],
  ]

  it.each(actions)('%s: a tab tapped while it saves, the form still on screen in the cross-fade, wins', async (_, start) => {
    const open = gate()
    await renderAt(`/meds/${metformin.id}`, [metformin])
    await screen.findByRole('button', { name: t.finish('Metformin') })

    await start()
    // The Today tab: the address changes at once, the screen a frame or two later, so the form is still here.
    act(() => history.pushState(null, '', '/today'))
    await act(async () => open())
    await settle()

    expect(location.pathname).toBe('/today')
  })

  it.each(actions)('%s: someone who left and came back to the edit page while it saved is not sent to Meds', async (_, start) => {
    const open = gate()
    await renderAt(`/meds/${metformin.id}`, [metformin])
    await screen.findByRole('button', { name: t.finish('Metformin') })

    await start()
    act(() => navigate({ name: 'today' }))
    await screen.findByRole('heading', { level: 1, name: copy.today.title })
    act(() => navigate({ name: 'medEdit', id: metformin.id }))
    await act(async () => open())
    await settle()

    expect(location.pathname).toBe(`/meds/${metformin.id}`)
  })

  it.each(actions)('%s: someone who stayed still goes to Meds', async (_, start) => {
    const open = gate()
    await renderAt(`/meds/${metformin.id}`, [metformin])
    await screen.findByRole('button', { name: t.finish('Metformin') })

    await start()
    await act(async () => open())

    await waitFor(() => expect(location.pathname).toBe('/meds'))
  })
})
