import { act, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { navigate } from '../../router'
import { useShortcuts } from './useShortcuts'

// The keyboard is a Mac's or not, as each test says.
const platform = vi.hoisted(() => ({ mac: false }))
vi.mock('./keys', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./keys')>()
  return { ...actual, isMacLike: () => platform.mac }
})

function Shortcuts({ openMenu }: { openMenu: () => void }) {
  useShortcuts(openMenu)
  return (
    <div>
      <button type="button">Somewhere</button>
      <input aria-label="Name" />
      <div role="spinbutton" tabIndex={0} aria-label="Hour" aria-valuenow={8} />
      <div role="dialog" aria-label="A sheet">
        <button type="button">In the sheet</button>
      </div>
    </div>
  )
}

function setup() {
  const openMenu = vi.fn()
  const view = render(<Shortcuts openMenu={openMenu} />)
  const get = (name: string) => view.getByRole(name === 'Name' ? 'textbox' : 'button', { name })
  return { openMenu, view, somewhere: get('Somewhere'), input: get('Name'), inSheet: get('In the sheet') }
}

/** Presses each key on `target`, one after the other. */
function type(target: Element, keys: string, init: Partial<KeyboardEventInit> = {}) {
  for (const key of keys) fireEvent.keyDown(target, { key, ...init })
}

beforeEach(() => {
  platform.mac = false
  vi.useFakeTimers()
  act(() => navigate({ name: 'meds' })) // a screen none of the tests below goes to by accident
})

afterEach(() => {
  vi.useRealTimers()
})

describe('useShortcuts: the command menu', () => {
  it('opens on Ctrl+K off a Mac, and on ⌘K on a Mac', () => {
    const { openMenu, somewhere } = setup()
    fireEvent.keyDown(somewhere, { key: 'k', ctrlKey: true })
    expect(openMenu).toHaveBeenCalledTimes(1)

    platform.mac = true
    fireEvent.keyDown(somewhere, { key: 'k', metaKey: true })
    expect(openMenu).toHaveBeenCalledTimes(2)
  })

  it('opens from a text field too, as Ctrl+K types nothing', () => {
    const { openMenu, input } = setup()
    fireEvent.keyDown(input, { key: 'K', ctrlKey: true })
    expect(openMenu).toHaveBeenCalledTimes(1)
  })

  it("does nothing on the other platform's key, with Shift or Alt, or inside a dialog", () => {
    const { openMenu, somewhere, inSheet } = setup()
    platform.mac = true
    fireEvent.keyDown(somewhere, { key: 'k', ctrlKey: true })
    platform.mac = false
    fireEvent.keyDown(somewhere, { key: 'k', metaKey: true })
    fireEvent.keyDown(somewhere, { key: 'K', ctrlKey: true, shiftKey: true })
    fireEvent.keyDown(somewhere, { key: 'k', ctrlKey: true, altKey: true })
    fireEvent.keyDown(inSheet, { key: 'k', ctrlKey: true })
    expect(openMenu).not.toHaveBeenCalled()
  })
  it("keeps the browser's own Ctrl+K from acting inside a dialog too, while opening nothing there", () => {
    const { openMenu, inSheet } = setup()
    const notPrevented = fireEvent.keyDown(inSheet, { key: 'k', ctrlKey: true })
    expect(notPrevented).toBe(false)
    expect(openMenu).not.toHaveBeenCalled()
  })
})

describe('useShortcuts: going places', () => {
  it('goes to Today, Meds, History and Settings on G then T, M, H, S', () => {
    const { somewhere } = setup()
    type(somewhere, 'gt')
    expect(location.pathname).toBe('/today')
    type(somewhere, 'gh')
    expect(location.pathname).toBe('/history')
    type(somewhere, 'gs')
    expect(location.pathname).toBe('/settings')
    type(somewhere, 'gm')
    expect(location.pathname).toBe('/meds')
  })

  it('takes the second key within a second of G only', () => {
    const { somewhere } = setup()
    type(somewhere, 'g')
    act(() => vi.advanceTimersByTime(1100))
    type(somewhere, 't')
    expect(location.pathname).toBe('/meds')

    type(somewhere, 'g')
    act(() => vi.advanceTimersByTime(900))
    type(somewhere, 't')
    expect(location.pathname).toBe('/today')
  })

  it('needs G first: T, M, H or S alone go nowhere', () => {
    const { somewhere } = setup()
    type(somewhere, 'thst')
    expect(location.pathname).toBe('/meds')
  })

  it('opens Add a med on N', () => {
    const { somewhere } = setup()
    type(somewhere, 'n')
    expect(location.pathname).toBe('/meds/new')
  })

  it('works with Caps Lock on (an upper-case key without Shift)', () => {
    const { somewhere } = setup()
    type(somewhere, 'GT')
    expect(location.pathname).toBe('/today')
  })
})

describe('useShortcuts: never while typing, in a dialog, or with a modifier', () => {
  it('ignores letters typed in a text field and in a time segment', () => {
    const { input, view } = setup()
    type(input, 'n')
    type(input, 'gt')
    const hour = view.getByRole('spinbutton', { name: 'Hour' })
    type(hour, 'n')
    type(hour, 'gh')
    expect(location.pathname).toBe('/meds')
  })

  it('ignores a G typed in a field, so a later key outside it is no sequence', () => {
    const { input, somewhere } = setup()
    type(input, 'g')
    type(somewhere, 't')
    expect(location.pathname).toBe('/meds')
  })

  it('ignores letters with focus inside a dialog', () => {
    const { inSheet } = setup()
    type(inSheet, 'n')
    type(inSheet, 'gt')
    expect(location.pathname).toBe('/meds')
  })

  it('ignores Alt+N, Ctrl+N, ⌘N, Shift+N, a held-down N and a key mid-composition', () => {
    const { somewhere } = setup()
    type(somewhere, 'n', { altKey: true })
    type(somewhere, 'n', { ctrlKey: true })
    type(somewhere, 'n', { metaKey: true })
    type(somewhere, 'N', { shiftKey: true })
    type(somewhere, 'n', { repeat: true })
    type(somewhere, 'n', { isComposing: true })
    expect(location.pathname).toBe('/meds')
  })

  it('stops listening once unmounted', () => {
    const { somewhere, view, openMenu } = setup()
    const target = somewhere.ownerDocument.body
    view.unmount()
    type(target, 'n')
    fireEvent.keyDown(target, { key: 'k', ctrlKey: true })
    expect(location.pathname).toBe('/meds')
    expect(openMenu).not.toHaveBeenCalled()
  })
})
