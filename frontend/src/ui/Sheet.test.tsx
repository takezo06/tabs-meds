import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { copy } from '../copy'
import { Button } from './Button'
import { Sheet } from './Sheet'

const TITLE = 'Metformin, 8:00 AM'

/** A screen with a button that opens a sheet, as the app's screens will have. */
function Screen({ onClose }: { onClose?: () => void }) {
  const [isOpen, setOpen] = useState(false)
  return (
    <>
      <Button variant="secondary" onPress={() => setOpen(true)}>
        Log Metformin
      </Button>
      <Sheet
        isOpen={isOpen}
        onClose={() => {
          onClose?.()
          setOpen(false)
        }}
        title={TITLE}
      >
        <Button variant="primary" onPress={() => {}}>
          Taken
        </Button>
        <Button variant="secondary" onPress={() => {}}>
          Skipped
        </Button>
      </Sheet>
    </>
  )
}

/** Opens the sheet from the keyboard, so the opening button has focus first. */
function open() {
  const opener = screen.getByRole('button', { name: 'Log Metformin' })
  act(() => opener.focus())
  fireEvent.keyDown(opener, { key: 'Enter' })
  fireEvent.keyUp(opener, { key: 'Enter' })
  return { opener, sheet: screen.getByRole('dialog', { name: TITLE }) }
}

describe('Sheet', () => {
  it('shows nothing while closed', () => {
    render(
      <Sheet isOpen={false} onClose={() => {}} title={TITLE}>
        <p>Inside</p>
      </Sheet>,
    )

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByText('Inside')).toBeNull()
  })

  it('opens as a dialog named by its title, takes focus, and has a Close button', () => {
    render(<Screen />)

    const { sheet } = open()

    expect(within(sheet).getByRole('heading', { level: 2, name: TITLE })).toBeInTheDocument()
    expect(within(sheet).getByRole('button', { name: copy.common.close })).toBeInTheDocument()
    expect(within(sheet).getByRole('button', { name: 'Taken' })).toBeInTheDocument()
    expect(sheet).toContainElement(document.activeElement as HTMLElement)
  })

  it('closes on Esc and gives focus back to the button that opened it', async () => {
    const onClose = vi.fn()
    render(<Screen onClose={onClose} />)
    const { opener } = open()

    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })

    expect(onClose).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it('closes from its Close button', async () => {
    const onClose = vi.fn()
    render(<Screen onClose={onClose} />)
    const { opener, sheet } = open()

    fireEvent.click(within(sheet).getByRole('button', { name: copy.common.close }))

    expect(onClose).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it('calls onClose once for a Close pressed again while the sheet leaves', async () => {
    const onClose = vi.fn()
    render(<Screen onClose={onClose} />)
    const { sheet } = open()
    const close = within(sheet).getByRole('button', { name: copy.common.close })

    fireEvent.click(close)
    expect(close.isConnected, 'the sheet still there, on its way out').toBe(true)
    act(() => close.focus())
    fireEvent.keyDown(close, { key: 'Enter' })
    fireEvent.keyUp(close, { key: 'Enter' })

    expect(onClose).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('closes on a tap outside it', async () => {
    const onClose = vi.fn()
    render(<Screen onClose={onClose} />)
    const { sheet } = open()
    const outside = sheet.closest('.sheet-overlay')!

    fireEvent.pointerDown(outside, { button: 0, pointerId: 1, pointerType: 'touch' })
    fireEvent.click(outside, { button: 0 })

    expect(onClose).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('has a grab handle that is only a picture: hidden from screen readers and never focused', () => {
    render(<Screen />)
    const { sheet } = open()
    const handle = sheet.closest('.sheet')!.querySelector<HTMLElement>('.sheet-handle')

    expect(handle).not.toBeNull()
    expect(handle).toHaveAttribute('aria-hidden', 'true')
    expect(handle).not.toHaveAttribute('tabindex')
    expect(handle!.querySelector('button, a, input, [tabindex]')).toBeNull()
    act(() => handle!.focus())
    expect(handle).not.toHaveFocus()
  })

  it('keeps focus inside: Tab from its last button goes round to its first', () => {
    render(<Screen />)
    const { sheet } = open()
    const buttons = within(sheet).getAllByRole('button')
    expect(buttons.map((button) => button.textContent)).toEqual([copy.common.close, 'Taken', 'Skipped'])
    act(() => buttons[2].focus())

    fireEvent.keyDown(buttons[2], { key: 'Tab' })

    expect(buttons[0]).toHaveFocus()
  })
})
