import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NowProvider } from '../../clock'
import { copy } from '../../copy'
import { logDose } from '../../data/logs'
import { db } from '../../db/db'
import { formatTime } from '../../domain/format'
import { TodayScreen } from '../../screens/Today'
import { makeMed, resetDb } from '../../test/db'
import { stubMatchMedia } from '../../test/matchMedia'
import { ToastProvider } from '../../ui/Toast'
import { FINE_POINTER } from '../../ui/useMediaQuery'
import { resetTakeGuard } from '../doses/actions'
import { pressClock, SETTLE_MS } from '../doses/pressGuard'
import { CommandMenu } from './CommandMenu'
import { CommandSearch } from './CommandSearch'

// The real log write, which a test can hold at a gate until it opens.
const write = vi.hoisted(() => ({ gate: null as Promise<void> | null }))
vi.mock('../../data/logs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../data/logs')>()
  return {
    ...actual,
    logDose: vi.fn(async (...args: Parameters<typeof actual.logDose>) => {
      if (write.gate !== null) await write.gate
      return actual.logDose(...args)
    }),
  }
})

// Not a Mac: hints read Ctrl+K.
vi.mock('./keys', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./keys')>()
  return { ...actual, isMacLike: () => false }
})

/** 08:05 on Saturday 5 December 2026 in Manila: Metformin's 08:00 dose is due. */
const NOW = Date.parse('2026-12-05T08:05:00+08:00')
const daily = (...times: string[]) => [{ schedule: { kind: 'daily' as const, times }, startDate: '2026-12-01', from: 0 }]
const metformin = makeMed({ name: 'Metformin', periods: daily('08:00', '21:00') })
const text = (words: string) => words.replace(/\s+/g, ' ')

/** The menu with a button that opens it, as App has it, and optionally Today beside it. */
function Harness({ withToday = false }: { withToday?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <ToastProvider>
      <NowProvider value={NOW}>
        <button type="button" onClick={() => setOpen(true)}>
          Opener
        </button>
        {withToday ? <TodayScreen /> : null}
        <CommandMenu isOpen={open} onClose={() => setOpen(false)} />
      </NowProvider>
    </ToastProvider>
  )
}

/** Renders the harness, focuses the opener and opens the menu with it. */
async function openMenu(options: { withToday?: boolean } = {}) {
  render(<Harness {...options} />)
  const opener = screen.getByRole('button', { name: 'Opener' })
  opener.focus()
  fireEvent.click(opener)
  const dialog = await screen.findByRole('dialog', { name: copy.commands.title })
  await within(dialog).findByRole('menu') // the search has loaded (until then a field of the menu's own stands in)
  const search = within(dialog).getByRole('searchbox', { name: copy.commands.search })
  return { opener, dialog, search }
}

const items = () => screen.queryAllByRole('menuitem').map((item) => text(item.textContent ?? ''))
/** Types `value` as a person does: forward typing (beforeinput insertText), which moves the arrow focus to the first match. */
async function typeIn(search: HTMLElement, value: string) {
  fireEvent(search, new InputEvent('beforeinput', { inputType: 'insertText', data: value, bubbles: true }))
  fireEvent.change(search, { target: { value } })
  // React Aria marks the first match (aria-activedescendant) a moment later.
  await waitFor(() => expect(search).toHaveAttribute('aria-activedescendant'))
}
const press = (target: HTMLElement, key: string) => {
  fireEvent.keyDown(target, { key })
  fireEvent.keyUp(target, { key })
}
const toast = () => document.querySelector('.toast[data-open]')

/** R120's clock (pressGuard.ts), held still: a test moves it on with settle(). */
const clock = { now: 1_000_000 }
/** Lets SETTLE_MS pass on R120's clock: a Take or Snooze that just appeared in the menu can now be chosen. */
const settle = () => {
  clock.now += SETTLE_MS
}
/** Gives any deferred choice (the top match waits for the end of the key press) time to run, then a frame or two. */
const aMoment = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)))

beforeEach(async () => {
  await resetDb()
  resetTakeGuard()
  write.gate = null
  vi.mocked(logDose).mockClear()
  clock.now = 1_000_000
  vi.spyOn(pressClock, 'now').mockImplementation(() => clock.now)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.mocked(pressClock.now).mockRestore()
})

describe('CommandMenu', () => {
  it('is a labelled dialog that focuses its search field and lists the screens', async () => {
    const { search } = await openMenu()
    expect(search).toHaveFocus()
    expect(screen.getByRole('menu')).toBeInTheDocument()
    expect(items()).toEqual(['Today', 'Meds', 'History', 'Settings', 'Reminders', 'Add a med'])
  })

  it('filters by what is typed: "his" leaves History', async () => {
    const { search } = await openMenu()
    await typeIn(search, 'his')
    expect(items()).toEqual(['History'])
  })

  it('says so when nothing matches', async () => {
    const { search } = await openMenu()
    fireEvent.change(search, { target: { value: 'zzz' } })
    for (const command of ['Today', 'Meds', 'History', 'Settings', 'Reminders', 'Add a med']) {
      expect(screen.queryByRole('menuitem', { name: command })).not.toBeInTheDocument()
    }
    expect(screen.getByText(copy.commands.noMatch)).toBeInTheDocument()
  })

  it('goes to History on Enter, closing first and going once it has closed', async () => {
    const { search } = await openMenu()
    await typeIn(search, 'his')
    press(search, 'Enter')
    // Closed at once; the command runs after React Aria has put focus back (a frame later).
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(location.pathname).toBe('/')
    await waitFor(() => expect(location.pathname).toBe('/history'))
  })

  it('runs the top match on Enter when no item has the arrow focus (typed before the list was ready)', async () => {
    const { search } = await openMenu()
    fireEvent.change(search, { target: { value: 'set' } }) // no forward typing: nothing gets the arrow focus
    expect(search).not.toHaveAttribute('aria-activedescendant')
    press(search, 'Enter')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(location.pathname).toBe('/settings'))
  })

  it('runs the item the arrows are on, not the top match', async () => {
    const { search } = await openMenu()
    await typeIn(search, 'me') // Meds, then Add a med
    expect(items()).toEqual(['Meds', 'Add a med'])
    press(search, 'ArrowDown')
    await waitFor(() => expect(search.getAttribute('aria-activedescendant')).toBe(screen.getByRole('menuitem', { name: 'Add a med' }).id))
    press(search, 'Enter')
    await waitFor(() => expect(location.pathname).toBe('/meds/new'))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(location.pathname).toBe('/meds/new')
  })

  it('does nothing on Enter in an empty search: no top match, the menu stays open', async () => {
    const { search } = await openMenu()
    expect(search).toHaveValue('')
    expect(search).not.toHaveAttribute('aria-activedescendant') // nothing highlighted
    press(search, 'Enter')
    await aMoment()
    expect(screen.getByRole('dialog', { name: copy.commands.title })).toBeInTheDocument()
    expect(location.pathname).toBe('/')
  })

  it('runs the Go item the arrows are on in an empty search: ArrowDown to Today, Enter goes there', async () => {
    const { search } = await openMenu()
    press(search, 'ArrowDown')
    await waitFor(() => expect(search.getAttribute('aria-activedescendant')).toBe(screen.getByRole('menuitem', { name: 'Today' }).id))
    press(search, 'Enter')
    await waitFor(() => expect(location.pathname).toBe('/today'))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('does nothing on Enter when nothing matches', async () => {
    const { search } = await openMenu()
    fireEvent.change(search, { target: { value: 'zzz' } })
    press(search, 'Enter')
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(location.pathname).toBe('/')
  })

  it('closes on Esc and puts focus back where it was, running nothing', async () => {
    const { opener, search } = await openMenu()
    press(search, 'Escape')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(opener).toHaveFocus())
    expect(location.pathname).toBe('/')
  })

  it('has no Do items when there are no meds', async () => {
    await openMenu()
    await act(() => new Promise((resolve) => setTimeout(resolve, 50))) // the data has loaded
    expect(screen.queryByText(copy.commands.doHeading)).not.toBeInTheDocument()
    expect(items()).not.toContain(text(copy.today.snooze))
    expect(items().some((item) => item.startsWith(copy.today.take))).toBe(false)
  })

  it('offers the Next card\u2019s Take and Snooze while a dose is due, with the card\u2019s labels', async () => {
    await db.meds.put(metformin)
    await openMenu()
    expect(await screen.findByRole('menuitem', { name: 'Take Metformin' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: copy.today.snooze })).toBeInTheDocument()
    expect(screen.getByText(copy.commands.doHeading)).toBeInTheDocument()
  })

  it('takes the dose as the Next card does: logged, with the Undo toast, focus back where it was', async () => {
    await db.meds.put(metformin)
    const { opener, search } = await openMenu()
    await screen.findByRole('menuitem', { name: 'Take Metformin' })
    await typeIn(search, 'take')
    settle()
    press(search, 'Enter')
    await waitFor(() => expect(toast()).not.toBeNull())
    expect(text(toast()?.textContent ?? '')).toContain(text(copy.today.logged(formatTime(NOW, 'Asia/Manila', 'device'))))
    expect(within(toast() as HTMLElement).getByRole('button', { name: copy.common.undo })).toBeInTheDocument()
    const logs = await db.doseLogs.where('medId').equals(metformin.id).toArray()
    expect(logs.map((log) => log.action)).toEqual(['taken'])
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it('shares the Next card\u2019s double-tap guard (R74): while the menu\u2019s Take writes, the card\u2019s is off, and one log is written', async () => {
    await db.meds.put(metformin)
    let open = () => {}
    write.gate = new Promise<void>((resolve) => {
      open = resolve
    })
    const { search } = await openMenu({ withToday: true })
    await screen.findByRole('menuitem', { name: 'Take Metformin' })
    await typeIn(search, 'take')
    settle()
    press(search, 'Enter')
    await waitFor(() => expect(logDose).toHaveBeenCalledTimes(1)) // held at the gate
    const card = screen.getByRole('region', { name: /^Next/ })
    const cardTake = within(card).getByRole('button', { name: 'Take Metformin' })
    expect(cardTake).toBeDisabled()
    fireEvent.click(cardTake)
    open()
    await waitFor(() => expect(toast()).not.toBeNull())
    expect(logDose).toHaveBeenCalledTimes(1)
    expect(await db.doseLogs.where('medId').equals(metformin.id).count()).toBe(1)
  })

  it('offers Take as off while the Next card\u2019s Take of the same dose is still writing (R74)', async () => {
    await db.meds.put(metformin)
    let open = () => {}
    write.gate = new Promise<void>((resolve) => {
      open = resolve
    })
    render(<Harness withToday />)
    const card = await screen.findByRole('region', { name: /^Next/ })
    fireEvent.click(within(card).getByRole('button', { name: 'Take Metformin' }))
    await waitFor(() => expect(logDose).toHaveBeenCalledTimes(1)) // held at the gate
    fireEvent.click(screen.getByRole('button', { name: 'Opener' }))
    const take = await screen.findByRole('menuitem', { name: 'Take Metformin' })
    expect(take).toHaveAttribute('aria-disabled', 'true')
    open()
    await waitFor(() => expect(toast()).not.toBeNull())
    expect(logDose).toHaveBeenCalledTimes(1)
  })

  it('never takes a dose on Enter with no item highlighted: "take" + Enter logs nothing and leaves the menu open', async () => {
    await db.meds.put(metformin)
    const { search } = await openMenu()
    await screen.findByRole('menuitem', { name: 'Take Metformin' })
    settle()
    fireEvent.change(search, { target: { value: 'take' } }) // no forward typing: nothing highlighted
    expect(search).not.toHaveAttribute('aria-activedescendant')
    press(search, 'Enter')
    await aMoment()
    expect(screen.getByRole('dialog', { name: copy.commands.title })).toBeInTheDocument()
    expect(logDose).not.toHaveBeenCalled()
    expect(toast()).toBeNull()
  })

  it('ignores a Take chosen within SETTLE_MS of it appearing in the menu (R120), then takes it once settled', async () => {
    await db.meds.put(metformin)
    const { search } = await openMenu()
    await screen.findByRole('menuitem', { name: 'Take Metformin' })
    await typeIn(search, 'take') // highlighted, but it has only just appeared
    clock.now += SETTLE_MS - 1
    press(search, 'Enter')
    await aMoment()
    expect(screen.getByRole('dialog', { name: copy.commands.title })).toBeInTheDocument()
    expect(logDose).not.toHaveBeenCalled()

    clock.now += 1
    press(search, 'Enter')
    await waitFor(() => expect(toast()).not.toBeNull())
    expect(logDose).toHaveBeenCalledTimes(1)
  })

  it('an Enter on a highlighted Snooze not yet settled runs nothing: not the top match either, and the menu stays open', async () => {
    await db.meds.put(metformin)
    const { search } = await openMenu()
    const snooze = await screen.findByRole('menuitem', { name: copy.today.snooze })
    press(search, 'ArrowUp') // an empty search: up from the search field highlights the last item, Snooze
    await waitFor(() => expect(search.getAttribute('aria-activedescendant')).toBe(snooze.id))
    press(search, 'Enter') // within SETTLE_MS of Snooze appearing: ignored (R120)
    await aMoment()
    expect(screen.getByRole('dialog', { name: copy.commands.title })).toBeInTheDocument()
    expect(location.pathname).toBe('/')
    expect(await db.snoozes.count()).toBe(0)
  })

  it('the same with a search that matches a Go item too: "o" leaves Today, but a highlighted unsettled Snooze + Enter does not go there', async () => {
    await db.meds.put(metformin)
    const { search } = await openMenu()
    const snooze = await screen.findByRole('menuitem', { name: copy.today.snooze })
    await typeIn(search, 'o') // Today, History, Take Metformin, Snooze: the first is highlighted
    expect(items()).toContain('Today')
    for (let i = 0; i < 6 && search.getAttribute('aria-activedescendant') !== snooze.id; i++) press(search, 'ArrowDown')
    expect(search.getAttribute('aria-activedescendant')).toBe(snooze.id)
    press(search, 'Enter')
    await aMoment()
    expect(screen.getByRole('dialog', { name: copy.commands.title })).toBeInTheDocument()
    expect(location.pathname).toBe('/')
    expect(await db.snoozes.count()).toBe(0)

    settle() // once settled, the same Enter snoozes
    press(search, 'Enter')
    await waitFor(() => expect(toast()).not.toBeNull())
    expect(await db.snoozes.count()).toBe(1)
    expect(location.pathname).toBe('/')
  })

  it('a press on an unsettled Snooze holds back only that press: a later Enter still runs the top match', async () => {
    await db.meds.put(metformin)
    const { search } = await openMenu()
    fireEvent.click(await screen.findByRole('menuitem', { name: copy.today.snooze })) // ignored (R120)
    await aMoment()
    fireEvent.change(search, { target: { value: 'set' } }) // no forward typing: Snooze filtered out, nothing on screen highlighted
    expect(document.getElementById(search.getAttribute('aria-activedescendant') ?? '')).toBeNull()
    press(search, 'Enter')
    await waitFor(() => expect(location.pathname).toBe('/settings'))
    expect(await db.snoozes.count()).toBe(0)
  })

  it('ignores a press on Snooze within SETTLE_MS of it appearing', async () => {
    await db.meds.put(metformin)
    await openMenu()
    const snooze = await screen.findByRole('menuitem', { name: copy.today.snooze })
    fireEvent.click(snooze)
    await aMoment()
    expect(screen.getByRole('dialog', { name: copy.commands.title })).toBeInTheDocument()
    expect(await db.snoozes.count()).toBe(0)
    settle()
    fireEvent.click(snooze)
    await waitFor(() => expect(toast()).not.toBeNull())
    expect(await db.snoozes.count()).toBe(1)
  })

  it('runs the chosen command two frames after the menu closes, not one (after React Aria puts focus back)', async () => {
    const { search } = await openMenu()
    await typeIn(search, 'his')
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
    try {
      press(search, 'Enter')
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(location.pathname).toBe('/')
      act(() => vi.advanceTimersToNextFrame())
      expect(location.pathname).toBe('/')
      act(() => vi.advanceTimersToNextFrame())
      expect(location.pathname).toBe('/history')
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows each shortcut beside its item with a mouse or trackpad', async () => {
    stubMatchMedia([FINE_POINTER])
    const { dialog } = await openMenu()
    expect(within(dialog).getByText('G then T')).toBeInTheDocument()
    expect(within(dialog).getByText('N')).toBeInTheDocument()
    expect(within(screen.getByRole('menuitem', { name: /^Today/ })).getByText('G then T').tagName).toBe('KBD')
  })

  it('shows no shortcuts on a touch screen', async () => {
    stubMatchMedia([])
    const { dialog } = await openMenu()
    expect(within(dialog).queryByText('G then T')).not.toBeInTheDocument()
    expect(dialog.querySelector('kbd')).toBeNull()
  })
})

describe('CommandSearch', () => {
  it('makes one choice per open: an item chosen, then Enter, still chooses once', async () => {
    const onChoose = vi.fn()
    render(
      <ToastProvider>
        <NowProvider value={NOW}>
          <CommandSearch onChoose={onChoose} />
        </NowProvider>
      </ToastProvider>,
    )
    const search = screen.getByRole('searchbox', { name: copy.commands.search })
    fireEvent.click(screen.getByRole('menuitem', { name: 'History' }))
    expect(onChoose).toHaveBeenCalledTimes(1)
    press(search, 'Enter')
    await aMoment()
    expect(onChoose).toHaveBeenCalledTimes(1)
    expect(onChoose.mock.calls[0][0]).toMatchObject({ id: 'history' })
  })
})
