import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isAt, Link, navigate, parsePath, pathOf, useRoute, type Route } from './router'

const ID = '0b6f5a52-7d1e-4c4f-9f1e-2a3b4c5d6e7f'

const ROUTES: [Route, string][] = [
  [{ name: 'today' }, '/today'],
  [{ name: 'meds' }, '/meds'],
  [{ name: 'medNew' }, '/meds/new'],
  [{ name: 'medEdit', id: ID }, `/meds/${ID}`],
  [{ name: 'history' }, '/history'],
  [{ name: 'report' }, '/history/report'],
  [{ name: 'settings' }, '/settings'],
  [{ name: 'missed' }, '/missed'],
  [{ name: 'reminders' }, '/reminders'],
  [{ name: 'kit' }, '/__kit'],
]

function RouteProbe() {
  return <p data-testid="route">{JSON.stringify(useRoute())}</p>
}

const shownRoute = (): Route => JSON.parse(screen.getByTestId('route').textContent ?? 'null')

/** Shows the query string, re-rendered as the route is. */
function SearchProbe() {
  useRoute()
  return <p data-testid="search">{location.search}</p>
}

/**
 * A browser with view transitions and motion allowed (jsdom has neither). Each start is
 * recorded, and its update waits until `runUpdates`, as a browser runs it once the old
 * screen is captured.
 */
function browserWithViewTransitions() {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query }))
  const updates: (() => unknown)[] = []
  const start = vi.fn((update: () => unknown) => {
    updates.push(update)
    return { ready: Promise.resolve(), updateCallbackDone: Promise.resolve(), finished: Promise.resolve(), skipTransition: () => {} }
  })
  Object.defineProperty(document, 'startViewTransition', { configurable: true, value: start })
  return {
    start,
    runUpdates: () =>
      act(() => {
        for (const update of updates.splice(0)) update()
      }),
  }
}

/** The popstate of a browser back or forward, which may say the browser already animated it. */
function popState(hasUAVisualTransition?: boolean) {
  const event = new PopStateEvent('popstate', { state: null })
  if (hasUAVisualTransition !== undefined) Object.defineProperty(event, 'hasUAVisualTransition', { value: hasUAVisualTransition })
  act(() => {
    window.dispatchEvent(event)
  })
}

/** Browser back: history.back() fires popstate in a later task. */
async function goBack() {
  await act(async () => {
    const popped = new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }))
    history.back()
    await popped
  })
}

/**
 * Records whether anything before the window prevented the click's default action,
 * then prevents it so jsdom doesn't try to load the link (it can't, and says so).
 */
function watchDefaultAction() {
  let prevented: boolean | undefined
  const listener = (event: Event) => {
    prevented = event.defaultPrevented
    event.preventDefault()
  }
  window.addEventListener('click', listener)
  return {
    prevented: () => prevented,
    stop: () => window.removeEventListener('click', listener),
  }
}

describe('parsePath and pathOf', () => {
  it.each(ROUTES)('%j is at %s and back', (route, path) => {
    expect(pathOf(route)).toBe(path)
    expect(parsePath(path)).toEqual(route)
  })

  it('reads the root and unknown paths as today', () => {
    for (const path of ['/', '', '/nope', '/Today', '/meds/new/more', '/history/report/x', '/settings/x']) {
      expect(parsePath(path), path).toEqual({ name: 'today' })
    }
  })

  it('ignores the query string, the hash and a trailing slash', () => {
    expect(parsePath('/history/report?range=30')).toEqual({ name: 'report' })
    expect(parsePath('/meds/?from=today#top')).toEqual({ name: 'meds' })
  })

  it('encodes med ids so any id survives the round trip', () => {
    const route: Route = { name: 'medEdit', id: 'a b/c?d' }
    expect(pathOf(route)).toBe('/meds/a%20b%2Fc%3Fd')
    expect(parsePath(pathOf(route))).toEqual(route)
  })

  it('reads a malformed id as today', () => {
    expect(parsePath('/meds/%E0%A4%A')).toEqual({ name: 'today' })
  })

  describe('the UI kit page', () => {
    afterEach(() => {
      vi.unstubAllEnvs()
    })

    it('exists in development', () => {
      vi.stubEnv('DEV', true)
      vi.stubEnv('MODE', 'development')
      expect(parsePath('/__kit')).toEqual({ name: 'kit' })
    })

    it('exists in the e2e build', () => {
      vi.stubEnv('DEV', false)
      vi.stubEnv('MODE', 'e2e')
      expect(parsePath('/__kit')).toEqual({ name: 'kit' })
    })

    it('is Today in a production build', () => {
      vi.stubEnv('DEV', false)
      vi.stubEnv('MODE', 'production')
      expect(parsePath('/__kit')).toEqual({ name: 'today' })
    })
  })
})

describe('isAt', () => {
  it("reads the address bar, as the router reads it: '/' is Today's page, a query string or trailing slash aside", () => {
    expect(isAt({ name: 'today' })).toBe(true) // at '/'
    history.pushState(null, '', '/reminders/?med=1')
    expect(isAt({ name: 'reminders' })).toBe(true)
    expect(isAt({ name: 'today' })).toBe(false)
  })
})

describe('navigate and useRoute', () => {
  it('push a history entry and re-render', () => {
    render(<RouteProbe />)
    expect(shownRoute()).toEqual({ name: 'today' })
    const entries = history.length

    act(() => navigate({ name: 'medEdit', id: ID }))

    expect(location.pathname).toBe(`/meds/${ID}`)
    expect(history.length).toBe(entries + 1)
    expect(shownRoute()).toEqual({ name: 'medEdit', id: ID })
  })

  it('replace the current entry when asked', () => {
    render(<RouteProbe />)
    const entries = history.length

    act(() => navigate({ name: 'meds' }, { replace: true }))

    expect(location.pathname).toBe('/meds')
    expect(history.length).toBe(entries)
    expect(shownRoute()).toEqual({ name: 'meds' })
  })

  it('append a query string to the path', () => {
    render(<RouteProbe />)

    act(() => navigate({ name: 'report' }, { search: '?range=30' }))

    expect(location.pathname).toBe('/history/report')
    expect(location.search).toBe('?range=30')
    expect(shownRoute()).toEqual({ name: 'report' })
  })

  it('return to the previous route on browser back', async () => {
    render(<RouteProbe />)
    act(() => navigate({ name: 'meds' }))
    act(() => navigate({ name: 'settings' }))

    await goBack()

    expect(location.pathname).toBe('/meds')
    expect(shownRoute()).toEqual({ name: 'meds' })
  })
})

describe('screen changes', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    Reflect.deleteProperty(document, 'startViewTransition')
  })

  it('cross-fade to another screen, rendering it when the browser runs the update', () => {
    const { start, runUpdates } = browserWithViewTransitions()
    render(<RouteProbe />)

    act(() => navigate({ name: 'meds' }))

    expect(location.pathname).toBe('/meds')
    expect(start).toHaveBeenCalledTimes(1)
    expect(shownRoute()).toEqual({ name: 'today' }) // the old screen, until the browser has captured it
    runUpdates()
    expect(shownRoute()).toEqual({ name: 'meds' })
  })

  it('do not cross-fade when only the query string changes', () => {
    history.replaceState(null, '', '/history/report?range=7')
    const { start } = browserWithViewTransitions()
    render(<SearchProbe />)

    act(() => navigate({ name: 'report' }, { replace: true, search: '?range=30' }))

    expect(start).not.toHaveBeenCalled()
    expect(screen.getByTestId('search')).toHaveTextContent('?range=30')
  })

  it('cross-fade on browser back or forward', () => {
    const { start, runUpdates } = browserWithViewTransitions()
    render(<RouteProbe />)
    history.pushState(null, '', '/meds') // where the browser has gone by its popstate

    popState()

    expect(start).toHaveBeenCalledTimes(1)
    runUpdates()
    expect(shownRoute()).toEqual({ name: 'meds' })
  })

  it('do not cross-fade a back or forward the browser already animated (a back swipe)', () => {
    const { start } = browserWithViewTransitions()
    render(<RouteProbe />)
    history.pushState(null, '', '/meds')

    popState(true)

    expect(start).not.toHaveBeenCalled()
    expect(shownRoute()).toEqual({ name: 'meds' })
  })
})

describe('Link', () => {
  it('is a real link to the route path', () => {
    render(<Link to={{ name: 'medNew' }}>Add a med</Link>)
    expect(screen.getByRole('link', { name: 'Add a med' })).toHaveAttribute('href', '/meds/new')
  })

  it('handles a plain click inside the app, without loading a page', () => {
    render(
      <>
        <RouteProbe />
        <Link to={{ name: 'meds' }}>Meds</Link>
      </>,
    )
    const entries = history.length

    const notPrevented = fireEvent.click(screen.getByRole('link', { name: 'Meds' }))

    expect(notPrevented).toBe(false)
    expect(location.pathname).toBe('/meds')
    expect(history.length).toBe(entries + 1)
    expect(shownRoute()).toEqual({ name: 'meds' })
  })

  it.each([
    ['Ctrl', { ctrlKey: true }],
    ['Cmd', { metaKey: true }],
    ['Shift', { shiftKey: true }],
    ['Alt', { altKey: true }],
    ['middle-button', { button: 1 }],
  ])('leaves a %s click to the browser', (_, init) => {
    render(<Link to={{ name: 'meds' }}>Meds</Link>)
    const action = watchDefaultAction()

    fireEvent.click(screen.getByRole('link', { name: 'Meds' }), init)
    action.stop()

    expect(action.prevented()).toBe(false)
    expect(location.pathname).toBe('/')
  })

  it('leaves a click on a link with a target to the browser', () => {
    render(<Link to={{ name: 'meds' }}>Meds</Link>)
    const link = screen.getByRole('link', { name: 'Meds' })
    link.setAttribute('target', '_blank')
    const action = watchDefaultAction()

    fireEvent.click(link)
    action.stop()

    expect(action.prevented()).toBe(false)
    expect(location.pathname).toBe('/')
  })

  it('does nothing with a click something else already handled', () => {
    render(
      <div onClickCapture={(event) => event.preventDefault()}>
        <Link to={{ name: 'meds' }}>Meds</Link>
      </div>,
    )

    fireEvent.click(screen.getByRole('link', { name: 'Meds' }))

    expect(location.pathname).toBe('/')
  })

  it('marks the link to the current page with aria-current', () => {
    render(
      <>
        <Link to={{ name: 'today' }}>Today</Link>
        <Link to={{ name: 'meds' }}>Meds</Link>
      </>,
    )
    const today = screen.getByRole('link', { name: 'Today' })
    const meds = screen.getByRole('link', { name: 'Meds' })
    expect(today).toHaveAttribute('aria-current', 'page')
    expect(meds).not.toHaveAttribute('aria-current')

    fireEvent.click(meds)

    expect(meds).toHaveAttribute('aria-current', 'page')
    expect(today).not.toHaveAttribute('aria-current')
  })

  it('adds no history entry when it points at the current page, like a plain link', () => {
    history.replaceState(null, '', '/meds')
    render(<Link to={{ name: 'meds' }}>Meds</Link>)
    const entries = history.length

    const notPrevented = fireEvent.click(screen.getByRole('link', { name: 'Meds' }))

    expect(notPrevented).toBe(false)
    expect(history.length).toBe(entries)
    expect(location.pathname).toBe('/meds')
  })
})
