import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NowProvider } from '../clock'
import { copy } from '../copy'
import { getSetting, setSetting } from '../data/settings'
import { db } from '../db/db'
import { formatTime } from '../domain/format'
import type { Med } from '../domain/types'
import { useReminderState } from '../features/reminders/useReminderState'
import type { ReminderState } from '../notify/notifier'
import { makeMed, resetDb } from '../test/db'
import { navigate } from '../router'
import { ToastProvider } from '../ui/Toast'
import { MedFormScreen } from './MedForm'
import { RemindersScreen } from './Reminders'
import { SettingsScreen } from './Settings'
import { TodayScreen } from './Today'

// Task I1: turning reminders on (/reminders and the first save), and showing when they are off
// (Today's line, Settings). The notifier is a stub: each test says what state() and enable() answer.

const notifier = vi.hoisted(() => ({
  state: vi.fn<() => Promise<ReminderState>>(),
  enable: vi.fn<() => Promise<ReminderState>>(),
  syncSchedule: vi.fn(async () => {}),
  snooze: vi.fn(async () => {}),
  cancelSnooze: vi.fn(async () => {}),
}))
vi.mock('../notify/notifier', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../notify/notifier')>()
  return { ...actual, useNotifier: () => notifier, activeNotifier: () => notifier }
})

const TZ = 'Asia/Manila'
/** 09:20 on Friday 11 December 2026 in Manila. */
const NOW = Date.parse('2026-12-11T09:20:00+08:00')
const at = (time: string, date = '2026-12-11'): number => Date.parse(`${date}T${time}:00+08:00`)
const MIN = 60_000
const DAY = 24 * 60 * MIN
const r = copy.reminders
const s = copy.settings
/** Text as Testing Library reads it: the no-break space in a time a plain one. */
const text = (words: string): string => words.replace(/\s+/g, ' ')
const time = (ms: number) => text(formatTime(ms, TZ, 'device'))

const daily = (...times: string[]): Med['periods'] => [{ schedule: { kind: 'daily', times }, startDate: '2026-12-01', from: 0 }]
const asNeeded: Med['periods'] = [{ schedule: { kind: 'asNeeded' }, startDate: '2026-12-01', from: 0 }]

const button = (name: string | RegExp) => screen.getByRole('button', { name })
const toast = () => document.querySelector('.toast[data-open]')

/** A promise to hand out, and the function that settles it. */
function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

/** Lets the live queries, effects and queued calls settle. */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30))
  })
}

function renderAt(path: string, node: ReactNode, now = NOW) {
  history.pushState(null, '', path)
  const tree = (value: number) => (
    <NowProvider value={value}>
      <ToastProvider>
        <main>{node}</main>
      </ToastProvider>
    </NowProvider>
  )
  const view = render(tree(now))
  return { ...view, setNow: (next: number) => view.rerender(tree(next)) }
}

beforeEach(async () => {
  await resetDb()
  notifier.state.mockReset().mockResolvedValue('off')
  notifier.enable.mockReset().mockResolvedValue('on')
  notifier.syncSchedule.mockClear()
  vi.stubGlobal('Notification', { permission: 'granted' })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('the first save', () => {
  const m = copy.meds

  /** Adds Metformin, daily at 10:00 (the new med's first time), or as needed. */
  async function addMetformin({ asNeededMed = false } = {}) {
    const view = renderAt('/meds/new', <MedFormScreen />)
    fireEvent.change(screen.getByRole('textbox', { name: m.name }), { target: { value: 'Metformin' } })
    fireEvent.click(button(m.next))
    await screen.findByRole('heading', { level: 1, name: m.whenTitle })
    if (asNeededMed) fireEvent.click(screen.getByRole('radio', { name: m.kinds.asNeeded }))
    fireEvent.click(button(m.next))
    await screen.findByRole('heading', { level: 1, name: m.lookTitle })
    fireEvent.click(button(m.skip))
    return view
  }

  it.each<ReminderState>(['off', 'needsInstall'])('goes to /reminders for that med when reminders are %s', async (state) => {
    notifier.state.mockResolvedValue(state)

    await addMetformin()

    await waitFor(() => expect(location.pathname).toBe('/reminders'))
    const [med] = await db.meds.toArray()
    expect(location.search).toBe(`?med=${med.id}`)
    expect(screen.getByText(m.welcome('Metformin'))).toBeInTheDocument()
    // afterWrite runs after the redirect and queues the notifier call (R81): it lands a moment later.
    await waitFor(() => expect(notifier.syncSchedule).toHaveBeenCalled())
  })

  it.each<ReminderState>(['on', 'denied', 'unsupported'])('goes to Today when reminders are %s', async (state) => {
    notifier.state.mockResolvedValue(state)

    await addMetformin()

    await waitFor(() => expect(location.pathname).toBe('/today'))
    expect(screen.getByText(m.welcome('Metformin'))).toBeInTheDocument()
  })

  it('goes to Today after the second med', async () => {
    await db.meds.add(makeMed({ name: 'Amlodipine' }))

    await addMetformin()

    await waitFor(() => expect(location.pathname).toBe('/today'))
    expect(notifier.state).not.toHaveBeenCalled()
  })

  it('goes to Today after an as-needed first med, which has no time to remind of', async () => {
    await addMetformin({ asNeededMed: true })

    await waitFor(() => expect(location.pathname).toBe('/today'))
    expect(notifier.state).not.toHaveBeenCalled()
  })

  it('goes to Today when the notifier takes longer than a second to answer', async () => {
    notifier.state.mockReturnValue(new Promise<ReminderState>(() => {}))

    await addMetformin()

    expect(location.pathname).toBe('/meds/new')
    await waitFor(() => expect(location.pathname).toBe('/today'), { timeout: 2000 })
  })

  it('stays where the person went when they left the form while the notifier was answering', async () => {
    const answer = deferred<ReminderState>()
    notifier.state.mockReturnValue(answer.promise)

    const view = await addMetformin()
    await screen.findByText(m.welcome('Metformin'))
    act(() => navigate({ name: 'meds' })) // the Meds tab, or Back
    view.unmount()
    await act(async () => answer.resolve('off'))
    await settle()

    expect(location.pathname).toBe('/meds')
    expect(notifier.syncSchedule).toHaveBeenCalled() // the reminders still hear of the new med
  })

  it('stays where the person went when the form is still on screen, as during the cross-fade to it', async () => {
    const answer = deferred<ReminderState>()
    notifier.state.mockReturnValue(answer.promise)

    await addMetformin()
    await screen.findByText(m.welcome('Metformin'))
    // The Meds tab: the address changes at once, the screen a moment later (the form stays mounted here).
    act(() => navigate({ name: 'meds' }))
    await act(async () => answer.resolve('off'))
    await settle()

    expect(location.pathname).toBe('/meds')
  })
})

describe('/reminders', () => {
  it('asks about the first dose of the med just added, from now', async () => {
    const med = makeMed({ periods: daily('08:00', '13:00') })
    await db.meds.add(med)

    renderAt(`/reminders?med=${med.id}`, <RemindersScreen />)

    expect(screen.getByRole('heading', { level: 1, name: r.title })).toBeInTheDocument()
    expect(await screen.findByText(text(r.ask(formatTime(at('13:00'), TZ, 'device'), 'Metformin')))).toBeInTheDocument()
    expect(time(at('13:00'))).toBe('1:00 PM')
  })

  it("asks about tomorrow's first dose when none is left today", async () => {
    const med = makeMed({ periods: daily('08:00') })
    await db.meds.add(med)

    renderAt(`/reminders?med=${med.id}`, <RemindersScreen />)

    expect(await screen.findByText(text(r.ask(formatTime(at('08:00', '2026-12-12'), TZ, 'device'), 'Metformin')))).toBeInTheDocument()
  })

  it('asks in general without a med, or for a med that is gone, finished or as needed', async () => {
    const finished = makeMed({ status: 'finished' })
    const whenNeeded = makeMed({ periods: asNeeded })
    await db.meds.bulkAdd([finished, whenNeeded])

    for (const search of ['', '?med=gone', `?med=${finished.id}`, `?med=${whenNeeded.id}`]) {
      const view = renderAt(`/reminders${search}`, <RemindersScreen />)
      expect(await screen.findByText(r.askAll)).toBeInTheDocument()
      view.unmount()
    }
  })

  it('Turn on calls enable() in the press itself, then says "Reminders are on." and goes to Today', async () => {
    renderAt('/reminders', <RemindersScreen />)
    await screen.findByText(r.askAll)

    fireEvent.click(button(r.turnOn))
    expect(notifier.enable).toHaveBeenCalledTimes(1) // nothing awaited before it: the browser keeps the gesture

    await waitFor(() => expect(location.pathname).toBe('/today'))
    expect(within(toast() as HTMLElement).getByText(r.on)).toBeInTheDocument()
  })

  it('shows Turning on while enable() runs, takes no second tap, and Not now still leaves', async () => {
    const answer = deferred<ReminderState>()
    notifier.enable.mockReturnValue(answer.promise)
    renderAt('/reminders', <RemindersScreen />)
    await screen.findByText(r.askAll)

    fireEvent.click(button(r.turnOn))
    const busy = await screen.findByRole('button', { name: r.turningOn })
    expect(busy).toBeDisabled()
    fireEvent.click(busy)
    expect(notifier.enable).toHaveBeenCalledTimes(1)

    fireEvent.click(button(r.notNow))
    expect(location.pathname).toBe('/today')
    await act(async () => answer.resolve('on'))
  })

  it('stays where the person went when they leave while enable() runs, the screen still showing', async () => {
    const answer = deferred<ReminderState>()
    notifier.enable.mockReturnValue(answer.promise)
    renderAt('/reminders', <RemindersScreen />)
    await screen.findByText(r.askAll)

    fireEvent.click(button(r.turnOn))
    await screen.findByRole('button', { name: r.turningOn })
    // A tab or Back: the address changes at once, the screen a moment later (it stays mounted here).
    act(() => navigate({ name: 'meds' }))
    await act(async () => answer.resolve('on'))
    await settle()

    expect(location.pathname).toBe('/meds')
  })

  it('denied: says reminders are blocked, how to allow them in Chrome, then Continue goes to Today', async () => {
    notifier.enable.mockResolvedValue('denied')
    renderAt('/reminders', <RemindersScreen />)
    await screen.findByText(r.askAll)

    fireEvent.click(button(r.turnOn))

    expect(await screen.findByText(s.reminderState.denied)).toBeInTheDocument()
    expect(screen.getByText(r.allowTitle)).toBeInTheDocument()
    const steps = screen.getAllByRole('listitem').map((item) => item.textContent)
    expect(steps).toEqual([...r.allowSteps])
    expect(screen.queryByRole('button', { name: r.turnOn })).toBeNull()

    fireEvent.click(button(r.continue))
    expect(location.pathname).toBe('/today')
  })

  it('off after a closed prompt: stays, with no message, and Turn on works again', async () => {
    vi.stubGlobal('Notification', { permission: 'default' })
    notifier.enable.mockResolvedValue('off')
    renderAt('/reminders', <RemindersScreen />)
    await screen.findByText(r.askAll)

    fireEvent.click(button(r.turnOn))

    await waitFor(() => expect(button(r.turnOn)).toBeEnabled())
    expect(screen.getByRole('alert')).toBeEmptyDOMElement()
    expect(location.pathname).toBe('/reminders')
  })

  it('off although allowed: says Tabs could not be reached, keeps both buttons', async () => {
    notifier.enable.mockResolvedValue('off')
    renderAt('/reminders', <RemindersScreen />)
    await screen.findByText(r.askAll)

    fireEvent.click(button(r.turnOn))

    expect(await screen.findByRole('alert')).toHaveTextContent(r.failed)
    expect(button(r.turnOn)).toBeEnabled()
    expect(button(r.notNow)).toBeEnabled()
  })

  it.each([
    ['a closed prompt', 'default'],
    ['Tabs could not be reached', 'granted'],
] as const)('after %s, Turn on has keyboard focus again', async (_case, permission) => {
    vi.stubGlobal('Notification', { permission })
    const answer = deferred<ReminderState>()
    notifier.enable.mockReturnValue(answer.promise)
    renderAt('/reminders', <RemindersScreen />)
    await screen.findByText(r.askAll)

    const turnOn = button(r.turnOn)
    act(() => turnOn.focus())
    fireEvent.click(turnOn)
    // A browser moves focus off a button once it is disabled (busy); jsdom doesn't, so do as it does.
    const busy = await screen.findByRole('button', { name: r.turningOn })
    act(() => busy.blur())
    expect(document.body).toHaveFocus()
    await act(async () => answer.resolve('off'))

    await waitFor(() => expect(button(r.turnOn)).toHaveFocus())
    if (permission === 'granted') expect(screen.getByRole('alert')).toHaveTextContent(r.failed)
  })

  it('a second screen showing the state follows enable() too: Today\'s line goes once reminders are on', async () => {
    await db.meds.add(makeMed({ periods: daily('08:00', '21:00') }))
    renderAt(
      '/reminders',
      <>
        <RemindersScreen />
        <TodayScreen />
      </>,
    )
    expect(await screen.findByText(r.offLine)).toBeInTheDocument()
    const asked = notifier.state.mock.calls.length

    notifier.state.mockResolvedValue('on') // enable() stores nothing here: only reminderStateChanged() can tell Today
    fireEvent.click(button(r.turnOn))

    await waitFor(() => expect(screen.queryByText(r.offLine)).toBeNull())
    expect(notifier.state.mock.calls.length).toBeGreaterThan(asked)
  })

  it('a failing enable() is logged by kind and says Tabs could not be reached', async () => {
    const logged = vi.spyOn(console, 'warn').mockImplementation(() => {})
    notifier.enable.mockRejectedValue(new TypeError('Metformin'))
    renderAt('/reminders', <RemindersScreen />)
    await screen.findByText(r.askAll)

    fireEvent.click(button(r.turnOn))

    expect(await screen.findByRole('alert')).toHaveTextContent(r.failed)
    expect(logged.mock.calls.flat().join(' ')).toContain('TypeError')
    expect(logged.mock.calls.flat().join(' ')).not.toContain('Metformin')
  })

  it('enable() answering needsInstall shows the install guide', async () => {
    notifier.enable.mockResolvedValue('needsInstall')
    renderAt('/reminders', <RemindersScreen />)
    await screen.findByText(r.askAll)

    fireEvent.click(button(r.turnOn))

    expect(await screen.findByText(r.installLead)).toBeInTheDocument()
  })

  it('Not now goes to Today without asking the browser', async () => {
    renderAt('/reminders', <RemindersScreen />)
    await screen.findByText(r.askAll)

    fireEvent.click(button(r.notNow))

    expect(location.pathname).toBe('/today')
    expect(notifier.enable).not.toHaveBeenCalled()
  })

  it('needsInstall (iPhone Safari): the install guide first, in three steps, and Got it goes to Today', async () => {
    notifier.state.mockResolvedValue('needsInstall')
    const { container } = renderAt('/reminders', <RemindersScreen />)

    expect(await screen.findByText(r.installLead)).toBeInTheDocument()
    const steps = screen.getAllByRole('listitem')
    expect(steps.map((step) => step.textContent)).toEqual(
      r.installSteps.map((step) => `${step.before}${step.strong}${step.after}`),
    )
    // The Share icon stands beside the word, hidden from screen readers.
    const icon = within(steps[0]).getByText(r.installSteps[0].strong).closest('strong')?.querySelector('svg')
    expect(icon).toHaveAttribute('aria-hidden', 'true')
    expect(screen.queryByRole('button', { name: r.turnOn })).toBeNull()
    expect(container.querySelector('h1')).toHaveTextContent(r.title)

    fireEvent.click(button(r.gotIt))
    expect(location.pathname).toBe('/today')
  })

  it('already on: says so, with a way back to Today', async () => {
    notifier.state.mockResolvedValue('on')
    renderAt('/reminders', <RemindersScreen />)

    expect(await screen.findByText(r.on)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: r.backToToday })).toHaveAttribute('href', '/today')
    expect(screen.queryByRole('button', { name: r.turnOn })).toBeNull()
  })

  it('unsupported: says what this browser cannot do, with a way back to Today', async () => {
    notifier.state.mockResolvedValue('unsupported')
    renderAt('/reminders', <RemindersScreen />)

    expect(await screen.findByText(s.reminderState.unsupported)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: r.backToToday })).toHaveAttribute('href', '/today')
  })

  it('has its heading on the first render, before the notifier answers', () => {
    notifier.state.mockReturnValue(new Promise<ReminderState>(() => {}))
    renderAt('/reminders', <RemindersScreen />)

    expect(screen.getByRole('heading', { level: 1, name: r.title })).toHaveAttribute('tabindex', '-1')
    expect(screen.queryByRole('button')).toBeNull()
  })
})

describe("Today's reminders-off line", () => {
  const line = () => screen.queryByText(r.offLine)

  async function showToday(meds: Med[], now = NOW) {
    await db.meds.bulkAdd(meds)
    const view = renderAt('/today', <TodayScreen />, now)
    await screen.findByRole('heading', { level: 1, name: copy.today.title })
    await settle()
    return view
  }

  it.each<ReminderState>(['off', 'denied', 'needsInstall'])('shows when reminders are %s, with Turn on and Hide', async (state) => {
    notifier.state.mockResolvedValue(state)
    await showToday([makeMed({ periods: daily('08:00', '21:00') })])

    expect(await screen.findByText(r.offLine)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: r.turnOnShort })).toHaveAttribute('href', '/reminders')
    expect(button(r.hideName)).toBeInTheDocument()
  })

  it.each<ReminderState>(['on', 'unsupported'])('does not show when reminders are %s', async (state) => {
    notifier.state.mockResolvedValue(state)
    await showToday([makeMed({ periods: daily('08:00', '21:00') })])

    expect(line()).toBeNull()
  })

  it('does not show while the notifier has not answered', async () => {
    notifier.state.mockReturnValue(new Promise<ReminderState>(() => {}))
    await showToday([makeMed({ periods: daily('08:00', '21:00') })])

    expect(line()).toBeNull()
  })

  it('does not show with only as-needed and finished meds: nothing to remind of', async () => {
    await showToday([makeMed({ periods: asNeeded }), makeMed({ status: 'finished' })])

    expect(line()).toBeNull()
  })

  it('Hide stores now + 7 days, and the line stays hidden until then, then comes back', async () => {
    const view = await showToday([makeMed({ periods: daily('08:00', '21:00') })])
    await screen.findByText(r.offLine)

    fireEvent.click(button(r.hideName))

    await waitFor(() => expect(line()).toBeNull())
    expect(await getSetting('remindersHiddenUntil')).toBe(NOW + 7 * DAY)
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus()

    view.setNow(NOW + 7 * DAY - MIN)
    await settle()
    expect(line()).toBeNull()

    view.setNow(NOW + 7 * DAY + MIN)
    expect(await screen.findByText(r.offLine)).toBeInTheDocument()
  })

  it('a Hide that fails to save says so, and logs only the kind of error', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(db.settings, 'put').mockRejectedValue(new DOMException('full', 'QuotaExceededError'))
    await showToday([makeMed({ periods: daily('08:00', '21:00') })])
    await screen.findByText(r.offLine)

    fireEvent.click(button(r.hideName))

    await waitFor(() => expect(toast()).toHaveTextContent(r.saveFailed))
    expect(line()).toBeInTheDocument()
    expect(logged.mock.calls.flat().join(' ')).toContain('QuotaExceededError')
  })
})

describe('Settings, Reminders', () => {
  async function showSettings(state: ReminderState) {
    notifier.state.mockResolvedValue(state)
    renderAt('/settings', <SettingsScreen />)
    expect(await screen.findByText(s.reminderState[state])).toBeInTheDocument()
    await settle()
  }

  const remindersLinks = () =>
    screen.queryAllByRole('link').filter((link) => link.getAttribute('href') === '/reminders')

  it('on: says so, with no action', async () => {
    await showSettings('on')
    expect(s.reminderState.on).toBe('Reminders are on for this phone.')
    expect(remindersLinks()).toEqual([])
  })

  it('off: Turn on reminders, a link to /reminders', async () => {
    await showSettings('off')
    expect(screen.getByRole('link', { name: r.turnOn })).toHaveAttribute('href', '/reminders')
  })

  it('denied: how to allow them again', async () => {
    await showSettings('denied')
    expect(screen.getByText(r.allowTitle)).toBeInTheDocument()
    expect(screen.getByText(r.allowSteps[1])).toBeInTheDocument()
    expect(remindersLinks()).toEqual([])
  })

  it('needsInstall: a link to the install guide', async () => {
    await showSettings('needsInstall')
    expect(screen.getByRole('link', { name: r.showHow })).toHaveAttribute('href', '/reminders')
  })

  it('unsupported: says what this browser cannot do, with no action', async () => {
    await showSettings('unsupported')
    expect(remindersLinks()).toEqual([])
  })
})

describe('useReminderState', () => {
  function Probe() {
    const state = useReminderState()
    return <p data-testid="state">{state ?? 'loading'}</p>
  }
  const shown = () => screen.getByTestId('state').textContent

  it('asks on mount, again when the device setting changes, and when the page is visible again', async () => {
    render(<Probe />)
    await waitFor(() => expect(shown()).toBe('off'))
    const calls = notifier.state.mock.calls.length

    notifier.state.mockResolvedValue('on')
    await act(async () => setSetting('device', { deviceId: 'd', token: 't', vapidKey: 'k' }))
    await waitFor(() => expect(shown()).toBe('on'))
    expect(notifier.state.mock.calls.length).toBeGreaterThan(calls)

    // G1 forgets a device the server no longer knows (401/404): reminders show as off at once.
    notifier.state.mockResolvedValue('off')
    await act(async () => setSetting('device', null))
    await waitFor(() => expect(shown()).toBe('off'))

    notifier.state.mockResolvedValue('denied')
    act(() => document.dispatchEvent(new Event('visibilitychange')))
    await waitFor(() => expect(shown()).toBe('denied'))
  })

  it('never lets an earlier, slower answer overwrite a newer one', async () => {
    const slow = deferred<ReminderState>()
    notifier.state.mockReturnValueOnce(slow.promise).mockResolvedValue('on')
    render(<Probe />)

    act(() => document.dispatchEvent(new Event('visibilitychange')))
    await waitFor(() => expect(shown()).toBe('on'))
    await act(async () => slow.resolve('off'))
    await settle()

    expect(shown()).toBe('on')
  })
})
