import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import App from './App'
import { navigate } from './router'

// The screens belong to other tracks and change freely. The shell only needs each
// one to render a focusable <h1>, so these stand-ins name the screen they replace.
vi.mock('./screens/Today', () => ({ TodayScreen: () => <h1 tabIndex={-1}>Today screen</h1> }))
vi.mock('./screens/Meds', () => ({ MedsScreen: () => <h1 tabIndex={-1}>Meds screen</h1> }))
vi.mock('./screens/MedForm', () => ({
  MedFormScreen: ({ id }: { id?: string }) => <h1 tabIndex={-1}>{id === undefined ? 'New med' : `Edit med ${id}`}</h1>,
}))
vi.mock('./screens/History', () => ({ HistoryScreen: () => <h1 tabIndex={-1}>History screen</h1> }))
vi.mock('./screens/Report', () => ({ ReportScreen: () => <h1 tabIndex={-1}>Report screen</h1> }))
vi.mock('./screens/Settings', () => ({ SettingsScreen: () => <h1 tabIndex={-1}>Settings screen</h1> }))
vi.mock('./screens/Missed', () => ({ MissedScreen: () => <h1 tabIndex={-1}>Missed screen</h1> }))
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
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows the four tabs as links, icon and word, with Today current', () => {
    render(<App />)

    const links = within(tabBar()!).getAllByRole('link')
    expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Today', '/today'],
      ['Meds', '/meds'],
      ['History', '/history'],
      ['Settings', '/settings'],
    ])
    for (const link of links) expect(link.querySelector('svg[aria-hidden="true"]')).not.toBeNull()
    expect(links.filter((link) => link.getAttribute('aria-current') === 'page')).toEqual([links[0]])
    expect(heading('Today screen')).toBeInTheDocument()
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
    ['/__kit', 'Kit screen', false],
  ])('at %s shows "%s" (tab bar: %s)', (path, title, hasTabBar) => {
    history.replaceState(null, '', path)

    render(<App />)

    expect(heading(title)).toBeInTheDocument()
    expect(tabBar() !== null).toBe(hasTabBar)
  })
})

describe('--tabbar-height', () => {
  /** Stands in for the browser's ResizeObserver; `resize()` delivers a size change. */
  class FakeResizeObserver {
    static all: FakeResizeObserver[] = []
    observed: Element[] = []
    disconnected = false
    private readonly callback: ResizeObserverCallback
    constructor(callback: ResizeObserverCallback) {
      this.callback = callback
      FakeResizeObserver.all.push(this)
    }
    observe(target: Element) {
      this.observed.push(target)
    }
    unobserve() {}
    disconnect() {
      this.disconnected = true
    }
    resize() {
      this.callback([], this as unknown as ResizeObserver)
    }
  }

  let barHeight = 72
  const published = () => document.documentElement.style.getPropertyValue('--tabbar-height')

  beforeEach(() => {
    FakeResizeObserver.all = []
    barHeight = 72
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
    // jsdom has no layout: the tab bar reports barHeight, everything else 0.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const height = this.matches('nav.tabbar') ? barHeight : 0
      return { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: height, width: 0, height, toJSON: () => ({}) }
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('publishes the tab bar height on the root element and follows its size', () => {
    render(<App />)
    expect(published()).toBe('72px')

    const [observer] = FakeResizeObserver.all
    expect(observer.observed).toEqual([tabBar()])
    barHeight = 130 // e.g. the text got bigger and the tabs wrapped
    act(() => observer.resize())

    expect(published()).toBe('130px')
  })

  it('is 0px on screens without the tab bar, and is removed when the app unmounts', () => {
    history.replaceState(null, '', '/meds/new')
    const { unmount } = render(<App />)
    expect(published()).toBe('0px')

    act(() => navigate({ name: 'meds' }))
    expect(published()).toBe('72px')
    const observer = FakeResizeObserver.all.at(-1)!

    act(() => navigate({ name: 'medNew' }))
    expect(published()).toBe('0px')
    expect(observer.disconnected).toBe(true)

    unmount()
    expect(published()).toBe('')
  })

  it('still measures once where ResizeObserver is missing', () => {
    vi.stubGlobal('ResizeObserver', undefined)

    render(<App />)

    expect(published()).toBe('72px')
  })
})
