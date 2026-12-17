import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { copy } from '../../copy'
import { ToastProvider } from '../../ui/Toast'

// The menu's search chunk held back until a test lets it go: the menu opened before the app
// had loaded its search (just after start, on a slow phone).
const chunk = vi.hoisted(() => {
  let open = () => {}
  const gate = new Promise<void>((resolve) => (open = resolve))
  return { gate, open: () => open() }
})
vi.mock('./CommandSearch', async () => {
  await chunk.gate
  return vi.importActual<typeof import('./CommandSearch')>('./CommandSearch')
})

describe('CommandMenu: keys typed while the search loads', () => {
  it('are kept: the search shows at once, holds what is typed, and the loaded search starts from it, focused, caret at the end', async () => {
    const { CommandMenu } = await import('./CommandMenu')
    render(
      <ToastProvider>
        <main>
          <h1>Today screen</h1>
        </main>
        <CommandMenu isOpen onClose={() => {}} />
      </ToastProvider>,
    )
    const dialog = await screen.findByRole('dialog', { name: copy.commands.title })
    const waiting = await within(dialog).findByRole('searchbox', { name: copy.commands.search })
    await waitFor(() => expect(waiting).toHaveFocus())
    expect(waiting).toHaveClass('command-input')
    fireEvent.change(waiting, { target: { value: 'his' } })
    expect(waiting).toHaveValue('his')
    fireEvent.keyDown(waiting, { key: 'Enter' }) // nothing to choose yet: nothing happens
    fireEvent.keyUp(waiting, { key: 'Enter' })
    expect(screen.getByRole('dialog', { name: copy.commands.title })).toBeInTheDocument()

    await act(async () => chunk.open())
    await waitFor(() => expect(within(dialog).queryByRole('menu')).toBeInTheDocument())
    const search = within(dialog).getByRole('searchbox', { name: copy.commands.search })
    expect(search).toHaveValue('his')
    await waitFor(() => expect(search).toHaveFocus())
    expect((search as HTMLInputElement).selectionStart).toBe(3)
    expect((search as HTMLInputElement).selectionEnd).toBe(3)
    expect(within(dialog).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['History'])
  })
})
