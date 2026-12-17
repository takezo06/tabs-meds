import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { copy } from '../../copy'
import { ToastProvider } from '../../ui/Toast'
import { CommandMenu } from './CommandMenu'

// The menu's search chunk fails to load while `chunk.fail` is on (offline before the app had
// saved it, or a chunk of an older version after an update), and loads again once it is off.
const chunk = vi.hoisted(() => ({ fail: true, loads: 0 }))
vi.mock('./CommandSearch', async () => {
  chunk.loads += 1
  if (chunk.fail) throw new TypeError('Failed to fetch dynamically imported module')
  return vi.importActual<typeof import('./CommandSearch')>('./CommandSearch')
})

/** A screen with its heading, and the menu, as App has them. */
function Harness() {
  const [open, setOpen] = useState(false)
  return (
    <ToastProvider>
      <main>
        <h1>Today screen</h1>
        <button type="button" onClick={() => setOpen(true)}>
          Opener
        </button>
      </main>
      <CommandMenu isOpen={open} onClose={() => setOpen(false)} />
    </ToastProvider>
  )
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('CommandMenu: the search fails to load', () => {
  it('says so inside the menu, keeps the app on screen, closes, and tries again on the next open', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {}) // React and the menu both log the failure
    render(<Harness />)
    const opener = screen.getByRole('button', { name: 'Opener' })
    opener.focus()
    fireEvent.click(opener)

    const dialog = await screen.findByRole('dialog', { name: copy.commands.title })
    expect(await within(dialog).findByText(copy.commands.loadFailed)).toBeInTheDocument()
    // The app is still there behind the menu (hidden from screen readers while the menu is open).
    expect(screen.getByRole('heading', { level: 1, name: 'Today screen', hidden: true })).toBeInTheDocument()

    // Focus stays in the menu, on Close, so Esc (pressed where focus is) closes it.
    await waitFor(() => expect(within(dialog).getByRole('button', { name: copy.common.close })).toHaveFocus())
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(opener).toHaveFocus())
    expect(screen.getByRole('heading', { level: 1, name: 'Today screen' })).toBeInTheDocument()

    // Close works too.
    fireEvent.click(opener)
    const failedAgain = await screen.findByRole('dialog', { name: copy.commands.title })
    expect(await within(failedAgain).findByText(copy.commands.loadFailed)).toBeInTheDocument()
    fireEvent.click(within(failedAgain).getByRole('button', { name: copy.common.close }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(opener).toHaveFocus())
    expect(screen.getByRole('heading', { level: 1, name: 'Today screen' })).toBeInTheDocument()

    // Back online: the next open loads the search.
    chunk.fail = false
    fireEvent.click(opener)
    const again = await screen.findByRole('dialog', { name: copy.commands.title })
    await within(again).findByRole('menu') // the search itself, not the field that stands in while it loads
    expect(within(again).getByRole('searchbox', { name: copy.commands.search })).toBeInTheDocument()
    expect(within(again).queryByText(copy.commands.loadFailed)).not.toBeInTheDocument()

    await act(async () => {
      fireEvent.keyDown(within(again).getByRole('searchbox'), { key: 'Escape' })
    })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })
})

describe('CommandMenu: the search arriving while the menu is open', () => {
  it('keeps the search it opened with (no remount mid-use, typed text kept)', async () => {
    chunk.fail = false
    vi.resetModules() // a fresh CommandMenu, whose search has not loaded yet
    const { CommandMenu: FreshMenu } = await import('./CommandMenu')
    // The search may come from this fresh set of modules or, loaded by the test above, from the
    // first: each finds its own toast provider.
    const { ToastProvider: FreshToastProvider } = await import('../../ui/Toast')
    function Parent({ tick }: { tick: number }) {
      return (
        <ToastProvider>
          <FreshToastProvider>
            <main data-tick={tick}>
              <h1>Today screen</h1>
            </main>
            <FreshMenu isOpen onClose={() => {}} />
          </FreshToastProvider>
        </ToastProvider>
      )
    }
    const view = render(<Parent tick={0} />)
    await screen.findByRole('menu') // the search itself, not the field that stands in while it loads
    const search = screen.getByRole('searchbox', { name: copy.commands.search })
    fireEvent.change(search, { target: { value: 'his' } })
    view.rerender(<Parent tick={1} />) // the chunk has loaded by now: a fresh pick would swap the search
    expect(screen.getByRole('searchbox', { name: copy.commands.search })).toBe(search)
    expect(search).toHaveValue('his')
  })
})
