import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NowProvider } from '../../clock'
import { copy } from '../../copy'
import { addMed } from '../../data/meds'
import { setSetting } from '../../data/settings'
import { db } from '../../db/db'
import { formatLocalTime } from '../../text/format'
import { inAppNotifier } from '../../notify/notifier'
import { MedFormScreen } from '../../screens/MedForm'
import { navigate } from '../../router'
import { makeMed, resetDb } from '../../test/db'
import { ToastProvider } from '../../ui/Toast'

// addMed is the real one (it writes to fake-indexeddb), watched so a test can read its call.
vi.mock('../../data/meds', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/meds')>()
  return { ...actual, addMed: vi.fn(actual.addMed) }
})

/** 09:20 on Friday 2026-12-11 in Manila: a new time starts at the next round hour, 10:00. */
const NOW = Date.parse('2026-12-11T09:20:00+08:00')
const t = copy.meds

function renderAddMed(now = NOW) {
  history.pushState(null, '', '/meds/new')
  return render(
    <NowProvider value={now}>
      <ToastProvider>
        <main>
          <MedFormScreen />
        </main>
      </ToastProvider>
    </NowProvider>,
  )
}

/** Presses a React Aria button with the keyboard, as Enter does. */
function pressKey(element: HTMLElement, key = 'Enter') {
  act(() => element.focus())
  fireEvent.keyDown(element, { key })
  fireEvent.keyUp(element, { key })
}

const button = (name: string | RegExp) => screen.getByRole('button', { name })
const heading = () => screen.getByRole('heading', { level: 1 })
const nameField = () => screen.getByRole('textbox', { name: t.name })
const radio = (name: string) => screen.getByRole('radio', { name })
/** The amount in words between − and +: the step's live preview line. */
const amountText = () => within(screen.getByRole('group', { name: t.amount })).getByRole('status')

/** The hour part of a time field, found by the field's label. */
function hourOf(label: string) {
  const group = screen.getByRole('group', { name: label })
  return within(group).getByRole('spinbutton', { name: /^hour,/ })
}

async function typeName(name: string) {
  fireEvent.change(nameField(), { target: { value: name } })
}

async function next() {
  pressKey(button(t.next))
  await waitFor(() => expect(heading()).toHaveFocus())
}

let syncSchedule: ReturnType<typeof vi.spyOn>

beforeEach(async () => {
  await resetDb()
  vi.mocked(addMed).mockClear()
  syncSchedule = vi.spyOn(inAppNotifier, 'syncSchedule')
})

afterEach(() => {
  syncSchedule.mockRestore()
})

describe('Add a med', () => {
  it('starts at step 1 of 3, "What do you take?", with the name field focused and 1 tablet chosen', async () => {
    renderAddMed()

    expect(heading()).toHaveTextContent(t.whatTitle)
    expect(screen.getByText(t.step(1, 3))).toBeInTheDocument()
    await waitFor(() => expect(nameField()).toHaveFocus())
    expect(radio(t.units.tablet)).toBeChecked()
    expect(amountText()).toHaveTextContent('1 tablet')
    expect(screen.getByRole('link', { name: copy.nav.today })).toHaveAttribute('href', '/today')
  })

  // 200 presses take about a second alone, but can pass the usual 5 s when every core is busy.
  it('stops the amount at 100', async () => {
    renderAddMed()
    for (let i = 0; i < 200; i++) pressKey(button(t.more))
    expect(amountText()).toHaveTextContent('100 tablets')
  }, 20_000)

  it('steps the amount in halves, never below ½, and the preview follows the unit', async () => {
    renderAddMed()
    const preview = amountText()

    pressKey(button(t.less))
    expect(preview).toHaveTextContent('½ tablet')
    pressKey(button(t.less))
    expect(preview).toHaveTextContent('½ tablet')
    pressKey(button(t.more))
    pressKey(button(t.more))
    expect(preview).toHaveTextContent('1½ tablets')
    fireEvent.click(radio(t.units.ml))
    expect(preview).toHaveTextContent('1½ ml')
  })

  it('completes the three steps with the keyboard only and saves what was entered', async () => {
    renderAddMed()

    // Step 1: the name is focused already.
    await waitFor(() => expect(nameField()).toHaveFocus())
    await typeName('  Metformin ')
    pressKey(button(t.more)) // 1½
    act(() => radio(t.units.tablet).focus())
    fireEvent.keyDown(radio(t.units.tablet), { key: 'ArrowDown' }) // capsule
    expect(radio(t.units.capsule)).toBeChecked()
    await next()

    // Step 2: every day, one time ready at the next round hour.
    expect(heading()).toHaveTextContent(t.whenTitle)
    expect(screen.getByText(t.step(2, 3))).toBeInTheDocument()
    expect(radio(t.kinds.daily)).toBeChecked()
    const first = hourOf(t.time(null))
    expect(first).toHaveTextContent('10')
    act(() => first.focus())
    fireEvent.keyDown(first, { key: 'ArrowDown' })
    fireEvent.keyDown(first, { key: 'ArrowDown' }) // 08:00
    pressKey(button(t.addTime)) // 10:00, the next round hour after now
    const second = hourOf(t.time(2))
    await waitFor(() => expect(second).toHaveFocus())
    fireEvent.keyDown(second, { key: 'ArrowDown' })
    fireEvent.keyDown(second, { key: 'ArrowDown' })
    fireEvent.keyDown(second, { key: 'ArrowDown' }) // 07:00
    await next()

    // Step 3: a yellow oval.
    expect(heading()).toHaveTextContent(t.lookTitle)
    act(() => radio(t.shapes.round).focus())
    fireEvent.keyDown(radio(t.shapes.round), { key: 'ArrowRight' })
    expect(radio(t.shapes.oval)).toBeChecked()
    act(() => radio(copy.format.colors.white).focus())
    fireEvent.keyDown(radio(copy.format.colors.white), { key: 'ArrowRight' })
    expect(radio(copy.format.colors.yellow)).toBeChecked()
    expect(screen.getByRole('img', { name: 'Yellow oval capsule' })).toBeInTheDocument()
    pressKey(button(t.save))

    await waitFor(() => expect(location.pathname).toBe('/today'))
    expect(addMed).toHaveBeenCalledTimes(1)
    expect(addMed).toHaveBeenCalledWith(
      {
        name: 'Metformin',
        amount: 1.5,
        unit: 'capsule',
        look: { shape: 'oval', color: 'yellow' },
        schedule: { kind: 'daily', times: ['07:00', '08:00'] },
        startDate: '2026-12-11',
      },
      NOW,
    )
    expect(syncSchedule).toHaveBeenCalledTimes(1)
    expect(screen.getByText(t.welcome('Metformin'))).toBeInTheDocument()
    expect(await db.meds.count()).toBe(1)
  })

  it('never waits on the reminders: a sync that does not finish still gives the toast and Today', async () => {
    syncSchedule.mockReturnValue(new Promise<void>(() => {}))
    renderAddMed()
    await typeName('Metformin')
    await next()
    await next()
    pressKey(button(t.save))

    await waitFor(() => expect(location.pathname).toBe('/today'))
    expect(screen.getByText(t.welcome('Metformin'))).toBeInTheDocument()
    expect(syncSchedule).toHaveBeenCalledTimes(1)
    expect(await db.meds.count()).toBe(1)
  })

  it('saves with no look when Skip is pressed on step 3', async () => {
    renderAddMed()
    await typeName('Losartan')
    await next()
    await next()
    fireEvent.click(radio(t.shapes.capsule)) // picked, then skipped
    pressKey(button(t.skip))

    await waitFor(() => expect(addMed).toHaveBeenCalledTimes(1))
    const [saved] = vi.mocked(addMed).mock.calls[0]
    expect(saved).toEqual({
      name: 'Losartan',
      amount: 1,
      unit: 'tablet',
      schedule: { kind: 'daily', times: ['10:00'] },
      startDate: '2026-12-11',
    })
    expect('look' in saved).toBe(false)
    await waitFor(() => expect(location.pathname).toBe('/today'))
  })

  it('shows an error next to the name in words on Next, focuses it, and stays on step 1', async () => {
    renderAddMed()
    act(() => heading().focus())
    pressKey(button(t.next))

    await waitFor(() => expect(nameField()).toHaveFocus())
    expect(heading()).toHaveTextContent(t.whatTitle)
    expect(nameField()).toHaveAttribute('aria-invalid', 'true')
    expect(nameField()).toHaveAccessibleDescription(expect.stringContaining(t.errors.name))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('goes Back one step and keeps every entry', async () => {
    renderAddMed()
    await typeName('Metformin')
    pressKey(button(t.more))
    await next()
    fireEvent.click(radio(t.kinds.asNeeded))
    fireEvent.change(screen.getByRole('textbox', { name: t.note }), { target: { value: 'for headache' } })
    await next()

    pressKey(button(t.back))
    await waitFor(() => expect(heading()).toHaveFocus())
    expect(heading()).toHaveTextContent(t.whenTitle)
    expect(radio(t.kinds.asNeeded)).toBeChecked()
    expect(screen.getByRole('textbox', { name: t.note })).toHaveValue('for headache')

    pressKey(button(t.back))
    await waitFor(() => expect(heading()).toHaveTextContent(t.whatTitle))
    expect(nameField()).toHaveValue('Metformin')
    expect(amountText()).toHaveTextContent('1½ tablets')
  })

  it('lists the weekdays Monday first, each named in full, and stores Sunday as 0', async () => {
    renderAddMed()
    await typeName('Vitamin D')
    await next()
    fireEvent.click(radio(t.kinds.weekdays))

    const days = within(screen.getByRole('group', { name: t.days })).getAllByRole('checkbox')
    expect(days.map((day) => day.getAttribute('aria-label'))).toEqual(
      ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
    )
    expect(days[0].closest('label')).toHaveTextContent('Mon')

    pressKey(button(t.next))
    await waitFor(() => expect(days[0]).toHaveFocus())
    expect(screen.getByText(t.errors.days)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('checkbox', { name: 'Sunday' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Wednesday' }))
    expect(screen.queryByText(t.errors.days)).toBeNull()
    await next()
    pressKey(button(t.skip))

    await waitFor(() => expect(addMed).toHaveBeenCalledTimes(1))
    expect(vi.mocked(addMed).mock.calls[0][0].schedule).toEqual({ kind: 'weekdays', days: [0, 3], times: ['10:00'] })
  })

  it('takes every few hours as a whole number from 1 to 24 with a first dose time', async () => {
    renderAddMed()
    await typeName('Amoxicillin')
    await next()
    fireEvent.click(radio(t.kinds.interval))

    const hours = screen.getByRole('group', { name: t.everyHours })
    expect(within(hours).getByRole('status')).toHaveTextContent(t.hours(8))
    pressKey(within(hours).getByRole('button', { name: t.fewerHours }))
    pressKey(within(hours).getByRole('button', { name: t.fewerHours }))
    expect(within(hours).getByRole('status')).toHaveTextContent(t.hours(6))
    expect(hourOf(t.firstDose)).toHaveTextContent('10')
    await next()
    pressKey(button(t.skip))

    await waitFor(() => expect(addMed).toHaveBeenCalledTimes(1))
    expect(vi.mocked(addMed).mock.calls[0][0].schedule).toEqual({ kind: 'interval', everyHours: 6, startTime: '10:00' })
  })

  it('removes a time with a button that names it, and needs a time before Next', async () => {
    renderAddMed()
    await typeName('Metformin')
    await next()

    pressKey(button(t.removeTime(formatLocalTime('10:00', 'device'))))
    pressKey(button(t.next))

    await waitFor(() => expect(button(t.addTime)).toHaveFocus())
    expect(screen.getByText(t.errors.noTimes)).toBeInTheDocument()
    expect(heading()).toHaveTextContent(t.whenTitle)
  })

  it('adds a time at the next free round hour, sorts the times and drops repeats when focus leaves them', async () => {
    renderAddMed(Date.parse('2026-12-11T23:20:00+08:00'))
    await typeName('Metformin')
    await next()

    expect(hourOf(t.time(null))).toHaveTextContent('12') // 00:00, 12 AM
    pressKey(button(t.addTime)) // 00:00 is taken: 01:00
    expect(hourOf(t.time(2))).toHaveTextContent('1')
    const second = hourOf(t.time(2))
    fireEvent.keyDown(second, { key: 'ArrowDown' }) // 00:00, the same as the first
    pressKey(button(t.addTime)) // 01:00
    // Focus leaves the times for the note: repeats go and the rest sort.
    act(() => screen.getByRole('textbox', { name: t.note }).focus())

    const times = screen.getAllByRole('group', { name: /^Time/ })
    expect(times).toHaveLength(2)
    expect(within(times[0]).getByRole('spinbutton', { name: /^hour,/ })).toHaveTextContent('12')
    expect(within(times[1]).getByRole('spinbutton', { name: /^hour,/ })).toHaveTextContent('1')
  })

  it('shows times in 24-hour form when the Time format setting says so', async () => {
    await setSetting('timeFormat', '24h')
    renderAddMed(Date.parse('2026-12-11T14:20:00+08:00'))
    await typeName('Metformin')
    await next()

    await waitFor(() => expect(hourOf(t.time(null))).toHaveTextContent('15'))
    expect(screen.queryByRole('spinbutton', { name: /^AM\/PM,/ })).toBeNull()
  })

  it('starts today unless changed, and needs an end date once "Stop on a date" is on', async () => {
    renderAddMed()
    await typeName('Amoxicillin')
    await next()

    expect(screen.getByText(t.startsToday)).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: t.startDate })).toBeNull()
    pressKey(button(t.changeStart))
    const start = await screen.findByRole('group', { name: t.startDate })
    expect(within(start).getAllByRole('spinbutton').map((part) => part.textContent)).toEqual(['12', '11', '2026'])

    fireEvent.click(screen.getByRole('checkbox', { name: t.stopOnDate }))
    pressKey(button(t.next))
    const end = screen.getByRole('group', { name: t.endDate })
    await waitFor(() => expect(within(end).getAllByRole('spinbutton')[0]).toHaveFocus())
    expect(screen.getByText(t.errors.endDate)).toBeInTheDocument()
    expect(heading()).toHaveTextContent(t.whenTitle)
  })

  it('does nothing on a second press of Save while the first is saving', async () => {
    renderAddMed()
    await typeName('Metformin')
    await next()
    await next()

    const save = button(t.save)
    pressKey(save)
    pressKey(save)
    pressKey(button(t.skip))

    await waitFor(() => expect(location.pathname).toBe('/today'))
    expect(addMed).toHaveBeenCalledTimes(1)
    expect(await db.meds.count()).toBe(1)
  })

  it('saves a picked shape with the first color when no color is picked, as the preview shows', async () => {
    renderAddMed()
    await typeName('Metformin')
    await next()
    await next()
    fireEvent.click(radio(t.shapes.capsule))
    expect(screen.getByRole('img', { name: 'White capsule' })).toBeInTheDocument()
    pressKey(button(t.save))

    await waitFor(() => expect(addMed).toHaveBeenCalledTimes(1))
    expect(vi.mocked(addMed).mock.calls[0][0].look).toEqual({ shape: 'capsule', color: 'white' })
    await waitFor(() => expect(location.pathname).toBe('/today'))
  })

  it('saves a picked color with the first shape when no shape is picked, as the preview shows', async () => {
    renderAddMed()
    await typeName('Metformin')
    await next()
    await next()
    fireEvent.click(radio(copy.format.colors.blue))
    expect(screen.getByRole('img', { name: 'Blue round tablet' })).toBeInTheDocument()
    pressKey(button(t.save))

    await waitFor(() => expect(addMed).toHaveBeenCalledTimes(1))
    expect(vi.mocked(addMed).mock.calls[0][0].look).toEqual({ shape: 'round', color: 'blue' })
    await waitFor(() => expect(location.pathname).toBe('/today'))
  })
})

describe('Add a med: someone who left while it saved stays where they went (R113)', () => {
  /** Holds the next addMed until the returned function lets it go. */
  function holdAddMed() {
    const real = vi.mocked(addMed).getMockImplementation()!
    let open = () => {}
    const held = new Promise<void>((resolve) => (open = resolve))
    vi.mocked(addMed).mockImplementationOnce(async (...args) => {
      await held
      return real(...args)
    })
    return open
  }

  /** Adds Metformin, a second med (so no reminders offer: the plain way back to Today), and holds its write. */
  async function saveSecondMed() {
    await db.meds.add(makeMed({ id: 'med-amlodipine', name: 'Amlodipine' }))
    const open = holdAddMed()
    const view = renderAddMed()
    await typeName('Metformin')
    await next()
    await next()
    pressKey(button(t.skip))
    await waitFor(() => expect(addMed).toHaveBeenCalledTimes(1))
    return { open, view }
  }

  async function settle() {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30))
    })
  }

  it('a tab tapped while it saves, the form still on screen in the cross-fade, wins', async () => {
    const { open } = await saveSecondMed()

    act(() => navigate({ name: 'meds' })) // the Meds tab: the address now, the screen a frame later
    await act(async () => open())
    await settle()

    expect(location.pathname).toBe('/meds')
    expect(await db.meds.count()).toBe(2) // saved all the same
  })

  it('someone who left and came back to the add flow while it saved is not sent to Today', async () => {
    const { open, view } = await saveSecondMed()

    act(() => navigate({ name: 'meds' }))
    view.unmount()
    act(() => navigate({ name: 'medNew' })) // back to Add a med: a new form, not this one
    await act(async () => open())
    await settle()

    expect(location.pathname).toBe('/meds/new')
  })

  it('someone who stayed still goes to Today', async () => {
    const { open } = await saveSecondMed()

    await act(async () => open())

    await waitFor(() => expect(location.pathname).toBe('/today'))
  })
})
