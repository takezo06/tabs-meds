import { act, screen } from '@testing-library/react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { copy } from './copy'
import { start } from './start'

// The app itself belongs to the screens' tests: a stand-in shows that it started.
vi.mock('./App', () => ({ default: () => <h1 tabIndex={-1}>App stand-in</h1> }))

let root: Root | undefined
let container: HTMLElement

beforeEach(() => {
  container = document.body.appendChild(document.createElement('div'))
})

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  container.remove()
  vi.restoreAllMocks()
})

/** Starts the app in `container` with the given database open, and lets it settle. */
async function startWith(open: () => Promise<unknown>, waitMs = 50) {
  await act(async () => {
    root = start(container, { open, readTheme: () => Promise.resolve('system'), waitMs })
    await new Promise((resolve) => setTimeout(resolve, 10))
  })
}

/** A storage error as a browser gives it, its message holding words that must never reach the log. */
const blocked = () => new DOMException('Metformin could not be saved', 'SecurityError')

describe('start', () => {
  it('starts the app once the database opens', async () => {
    await startWith(() => Promise.resolve())

    expect(await screen.findByRole('heading', { level: 1, name: 'App stand-in' })).toBeInTheDocument()
  })

  it('shows one plain screen, without the tab bar, when the database cannot open, and logs the kind only', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})

    await startWith(() => Promise.reject(blocked()))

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
    await startWith(() => new Promise((_, reject) => (fail = reject)), 0) // held up: the app goes ahead

    expect(await screen.findByRole('heading', { level: 1, name: 'App stand-in' })).toBeInTheDocument()

    await act(async () => fail(blocked()))

    expect(await screen.findByRole('heading', { level: 1, name: copy.common.storageTitle })).toBeInTheDocument()
    expect(screen.queryByText('App stand-in')).toBeNull()
    expect(logged.mock.calls[0]).toContain('SecurityError')
  })
})
