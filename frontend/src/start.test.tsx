import { act, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { copy } from './copy'
import { THEME_WAIT_MS } from './features/settings/startTheme'
import { start } from './start'

// The app itself belongs to the screens' tests: a stand-in shows that it started.
vi.mock('./App', () => ({ default: () => <h1 tabIndex={-1}>App stand-in</h1> }))

let stop: (() => void) | undefined
let container: HTMLElement

beforeEach(() => {
  container = document.body.appendChild(document.createElement('div'))
})

afterEach(() => {
  // Unmounts and ends the theme's live query, so nothing runs on after the test.
  act(() => stop?.())
  stop = undefined
  container.remove()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** Starts the app in `container` with the given database open (the theme reads as System at once). */
function startWith(open: () => Promise<unknown>, waitMs = 50) {
  act(() => {
    stop = start(container, { open, readTheme: () => Promise.resolve('system'), waitMs })
  })
}

/** A storage error as a browser gives it, its message holding words that must never reach the log. */
const blocked = () => new DOMException('Metformin could not be saved', 'SecurityError')

describe('start', () => {
  it('starts the app once the database opens', async () => {
    startWith(() => Promise.resolve())

    expect(await screen.findByRole('heading', { level: 1, name: 'App stand-in' })).toBeInTheDocument()
  })

  it('shows one plain screen, without the tab bar, when the database cannot open, and logs the kind only', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})

    startWith(() => Promise.reject(blocked()))

    expect(await screen.findByRole('heading', { level: 1, name: copy.common.storageTitle })).toBeInTheDocument()
    expect(screen.getByText(copy.common.storageBody)).toBeInTheDocument()
    expect(screen.queryByText('App stand-in')).toBeNull()
    expect(screen.queryByRole('navigation')).toBeNull()
    expect(logged).toHaveBeenCalledTimes(1)
    expect(logged.mock.calls[0]).toContain('SecurityError')
    expect(JSON.stringify(logged.mock.calls)).not.toContain('Metformin')
  })

  it('swaps the app for that screen when the database fails after a slow start', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    let fail: (error: unknown) => void = () => {}
    startWith(() => new Promise((_, reject) => (fail = reject)), 0) // held up: the app goes ahead

    expect(await screen.findByRole('heading', { level: 1, name: 'App stand-in' })).toBeInTheDocument()

    await act(async () => fail(blocked()))

    expect(await screen.findByRole('heading', { level: 1, name: copy.common.storageTitle })).toBeInTheDocument()
    expect(screen.queryByText('App stand-in')).toBeNull()
    expect(logged.mock.calls[0]).toContain('SecurityError')
  })

  it('with the open and the theme read both held up, starts the app after one wait, not two', async () => {
    vi.useFakeTimers()
    const never = () => new Promise<never>(() => {})
    act(() => {
      stop = start(container, { open: never, readTheme: never })
    })

    await act(() => vi.advanceTimersByTimeAsync(THEME_WAIT_MS - 1))
    expect(screen.queryByText('App stand-in')).toBeNull()

    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(screen.getByRole('heading', { level: 1, name: 'App stand-in' })).toBeInTheDocument()
  })
})
