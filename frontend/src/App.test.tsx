import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import App from './App'
import { copy } from './copy'
import { navigate } from './router'

// The screens belong to other tracks and change freely. The shell only needs each
// one to render an <h1>, so these stand-ins name the screen they replace. The Missed
// stand-in can also play a screen that forgot its heading's tabIndex, or has no <h1>.
const missed = vi.hoisted(() => ({ heading: 'focusable' as 'focusable' | 'plain' | 'none' }))

// The Today stand-in also logs a dose with a toast, as the real screen will.
vi.mock('./screens/Today', async () => {
  const { useToast } = await import('./ui/Toast')
  return {
    TodayScreen: () => {
      const toast = useToast()
      return (
        <>
          <h1 tabIndex={-1}>Today screen</h1>
          <button type="button" onClick={() => toast({ message: 'Got it.', undo: () => {} })}>
            Take
          </button>
        </>
      )
    },
  }
})
vi.mock('./screens/Meds', () => ({ MedsScreen: () => <h1 tabIndex={-1}>Meds screen</h1> }))
vi.mock('./screens/MedForm', () => ({
  MedFormScreen: ({ id }: { id?: string }) => <h1 tabIndex={-1}>{id === undefined ? 'New med' : `Edit med ${id}`}</h1>,
}))
vi.mock('./screens/History', () => ({ HistoryScreen: () => <h1 tabIndex={-1}>History screen</h1> }))
vi.mock('./screens/Report', () => ({ ReportScreen: () => <h1 tabIndex={-1}>Report screen</h1> }))
vi.mock('./screens/Settings', () => ({ SettingsScreen: () => <h1 tabIndex={-1}>Settings screen</h1> }))
vi.mock('./screens/Missed', () => ({
  MissedScreen: () => {
    if (missed.heading === 'none') return <p>Missed screen, without a heading</p>
    if (missed.heading === 'plain') return <h1>Missed screen</h1>
    return <h1 tabIndex={-1}>Missed screen</h1>
  },
}))
vi.mock('./screens/Reminders', () => ({ RemindersScreen: () => <h1 tabIndex={-1}>Reminders screen</h1> }))
vi.mock('./screens/Kit', () => ({ KitScreen: () => <h1 tabIndex={-1}>Kit screen</h1> }))

const ID = '0b6f5a52-7d1e-4c4f-9f1e-2a3b4c5d6e7f'

const heading = (name: string) => screen.getByRole('heading', { level: 1, name })
const tabBar = () => screen.queryByRole('navigation', { name: 'Main' })

async function goBack() {
  await act(async () => {
    const popped = new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }))
    history.back()
    await popped
  })
}

describe('App shell', () => {
  let scrollTo: MockInstance<typeof window.scrollTo>

  beforeEach(() => {
    scrollTo = vi.spyOn(window, 'scrollTo')
    missed.heading = 'focusable'
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows Today with the tab bar, Today current', () => {
    render(<App />)

    expect(heading('Today screen')).toBeInTheDocument()
    const current = within(tabBar()!)
      .getAllByRole('link')
      .filter((link) => link.getAttribute('aria-current') === 'page')
    expect(current.map((link) => link.textContent)).toEqual(['Today'])
  })

  it('switches screens from the tab bar, then scrolls up and focuses the new heading', () => {
    render(<App />)

    fireEvent.click(screen.getByRole('link', { name: 'Meds' }))

    expect(location.pathname).toBe('/meds')
    expect(heading('Meds screen')).toHaveFocus()
    expect(scrollTo).toHaveBeenCalledWith(0, 0)
    expect(screen.getByRole('link', { name: 'Meds' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Today' })).not.toHaveAttribute('aria-current')
  })

  it('keeps a toast and its Undo on screen after moving to another screen: one ToastProvider wraps them all', () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Take' }))
    expect(screen.getByRole('status')).toHaveTextContent('Got it.')

    fireEvent.click(screen.getByRole('link', { name: 'Meds' }))

    expect(heading('Meds screen')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Got it.')
    expect(screen.getByRole('button', { name: copy.common.undo })).toBeInTheDocument()
  })

  it('leaves focus and scroll alone on first load', () => {
    render(
      <StrictMode>
        <App />
      </StrictMode>,
    )

    expect(heading('Today screen')).toBeInTheDocument()
    expect(document.body).toHaveFocus()
    expect(scrollTo).not.toHaveBeenCalled()
  })

  it('goes back to the previous screen on browser back and focuses its heading', async () => {
    render(<App />)
    fireEvent.click(screen.getByRole('link', { name: 'History' }))
    scrollTo.mockClear()

    await goBack()

    expect(heading('Today screen')).toHaveFocus()
    expect(scrollTo).toHaveBeenCalledWith(0, 0)
  })

  it('leaves focus and scroll alone when only the query string changes (same screen)', () => {
    history.replaceState(null, '', '/history/report?range=7')
    render(<App />)
    const before = heading('Report screen')
    const control = document.body.appendChild(document.createElement('button')) // e.g. a range choice
    control.focus()

    act(() => navigate({ name: 'report' }, { replace: true, search: '?range=30' }))

    expect(location.search).toBe('?range=30')
    expect(heading('Report screen')).toBe(before) // the same screen, not remounted
    expect(control).toHaveFocus()
    expect(scrollTo).not.toHaveBeenCalled()
    control.remove()
  })

  it("focuses the new heading even when the screen forgot to make it focusable", () => {
    missed.heading = 'plain'
    render(<App />)

    act(() => navigate({ name: 'missed' }))

    expect(heading('Missed screen')).toHaveAttribute('tabindex', '-1')
    expect(heading('Missed screen')).toHaveFocus()
  })

  it('focuses main when the new screen has no heading, only until focus moves on', () => {
    missed.heading = 'none'
    render(<App />)

    act(() => navigate({ name: 'missed' }))

    const main = screen.getByRole('main')
    expect(screen.getByText('Missed screen, without a heading')).toBeInTheDocument()
    expect(main).toHaveAttribute('tabindex', '-1')
    expect(main).toHaveFocus()
    expect(scrollTo).toHaveBeenCalledWith(0, 0)

    act(() => main.blur()) // focus moves on
    // Otherwise every later tap on plain text in main would focus all of main again.
    expect(main).not.toHaveAttribute('tabindex')
  })

  it.each([
    ['/', 'Today screen', true],
    ['/today', 'Today screen', true],
    ['/meds', 'Meds screen', true],
    ['/history', 'History screen', true],
    ['/settings', 'Settings screen', true],
    ['/meds/new', 'New med', false],
    [`/meds/${ID}`, `Edit med ${ID}`, false],
    ['/history/report?range=30', 'Report screen', false],
    ['/missed', 'Missed screen', false],
    ['/reminders', 'Reminders screen', false],
    ['/__kit', 'Kit screen', false], // loaded lazily, so it arrives a moment later
  ])('at %s shows "%s" (tab bar: %s)', async (path, title, hasTabBar) => {
    history.replaceState(null, '', path)

    render(<App />)

    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument()
    expect(tabBar() !== null).toBe(hasTabBar)
  })
})

describe('App: the command menu and shortcuts', () => {
  it('opens the menu on Ctrl+K; Meds chosen there shows Meds with its heading focused, not the opener', async () => {
    render(<App />)
    const take = screen.getByRole('button', { name: 'Take' })
    take.focus()
    fireEvent.keyDown(take, { key: 'k', ctrlKey: true })
    const dialog = await screen.findByRole('dialog', { name: copy.commands.title })
    await within(dialog).findByRole('menu') // the search has loaded (until then a field of the menu's own stands in)
    const search = within(dialog).getByRole('searchbox')
    fireEvent(search, new InputEvent('beforeinput', { inputType: 'insertText', data: 'meds', bubbles: true }))
    fireEvent.change(search, { target: { value: 'meds' } })
    await waitFor(() => expect(search).toHaveAttribute('aria-activedescendant'))
    fireEvent.keyDown(search, { key: 'Enter' })
    fireEvent.keyUp(search, { key: 'Enter' })
    await waitFor(() => expect(location.pathname).toBe('/meds'))
    await waitFor(() => expect(heading('Meds screen')).toHaveFocus())
    // and it stays there, after React Aria's focus restore has had its frame
    await act(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    expect(heading('Meds screen')).toHaveFocus()
  })

  it('goes to History on G then H', async () => {
    render(<App />)
    fireEvent.keyDown(document.body, { key: 'g' })
    fireEvent.keyDown(document.body, { key: 'h' })
    expect(location.pathname).toBe('/history')
    expect(heading('History screen')).toHaveFocus()
  })
})
