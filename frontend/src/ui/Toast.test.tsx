import { act, fireEvent, render, screen } from '@testing-library/react'
import { useEffect, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { copy } from '../copy'
import { ToastProvider, useToast } from './Toast'

/** The function useToast() gives, caught from inside the provider. */
let show: ReturnType<typeof useToast>

function Capture() {
  const toast = useToast()
  useEffect(() => {
    show = toast
  }, [toast])
  return null
}

/** A provider as App mounts it, with a button elsewhere on the screen for focus to come from. */
function renderToasts(children?: ReactNode) {
  return render(
    <ToastProvider>
      <Capture />
      <button type="button">Elsewhere</button>
      {children}
    </ToastProvider>,
  )
}

/** A promise settled from the test, like an undo still writing to the database. */
function deferred() {
  let resolve!: () => void
  let reject!: (error: unknown) => void
  const promise = new Promise<void>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const region = () => screen.getByRole('status')
const undoButton = () => screen.getByRole('button', { name: copy.common.undo })
const queryUndo = () => screen.queryByRole('button', { name: copy.common.undo })
const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms))

function pressWithKeyboard(button: HTMLElement) {
  fireEvent.keyDown(button, { key: 'Enter' })
  fireEvent.keyUp(button, { key: 'Enter' })
}

describe('ToastProvider and useToast', () => {
  it('keeps one polite status region on the page, empty until a toast shows', () => {
    renderToasts()
    const status = region()

    expect(status).toHaveAttribute('aria-live', 'polite')
    expect(status).toBeEmptyDOMElement()

    act(() => show({ message: 'Saved.' }))

    // The same element, there all along: screen readers announce what changes in it.
    expect(region()).toBe(status)
    expect(status).toHaveTextContent('Saved.')
  })

  it('offers Undo only when the toast has an undo', () => {
    renderToasts()

    act(() => show({ message: 'Saved.' }))
    expect(queryUndo()).toBeNull()

    act(() => show({ message: 'Got it.', undo: () => {} }))
    expect(undoButton()).toBeInTheDocument()
  })

  it('Undo calls undo once, stays until undo has finished, then closes and calls onClose once', async () => {
    renderToasts()
    const pending = deferred()
    const undo = vi.fn(() => pending.promise)
    const onClose = vi.fn()
    act(() => show({ message: 'Got it.', undo, onClose }))

    fireEvent.click(undoButton())
    fireEvent.click(undoButton()) // a second tap while the first undo runs

    expect(undo).toHaveBeenCalledTimes(1)
    expect(region()).toHaveTextContent('Got it.')
    expect(onClose).not.toHaveBeenCalled()

    await act(async () => pending.resolve())

    expect(region()).toBeEmptyDOMElement()
    expect(queryUndo()).toBeNull()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('a new toast replaces the one on screen, which closes (onClose) exactly once', () => {
    renderToasts()
    const first = vi.fn()
    const second = vi.fn()

    act(() => show({ message: 'Metformin added.', onClose: first }))
    act(() => show({ message: 'Got it.', undo: () => {}, onClose: second }))

    expect(region()).toHaveTextContent(/^Got it\.$/)
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).not.toHaveBeenCalled()

    act(() => show({ message: 'Skipped.' }))

    expect(region()).toHaveTextContent(/^Skipped\.$/)
    expect(queryUndo()).toBeNull()
    expect(first).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('announces a toast again when it repeats the words of the one before', () => {
    renderToasts()
    act(() => show({ message: 'Skipped.' }))
    const before = region().firstElementChild

    act(() => show({ message: 'Skipped.' }))

    // New words node: screen readers read additions, so the repeat is announced.
    expect(region().firstElementChild).not.toBe(before)
    expect(region()).toHaveTextContent(/^Skipped\.$/)
  })

  it('says so when undo fails, without logging what failed beyond its kind, and closes the toast once', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    renderToasts()
    const onClose = vi.fn()
    const failure = new Error('Metformin could not be restored')
    failure.name = 'DatabaseClosedError'
    act(() => show({ message: 'Got it.', undo: () => Promise.reject(failure), onClose }))

    await act(async () => fireEvent.click(undoButton()))

    expect(region()).toHaveTextContent(copy.common.undoFailed)
    expect(queryUndo()).toBeNull()
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(logged).toHaveBeenCalledTimes(1)
    expect(logged.mock.calls[0].join(' ')).toContain('DatabaseClosedError')
    expect(logged.mock.calls[0].join(' ')).not.toContain('Metformin')
    logged.mockRestore()
  })

  it('also catches an undo that throws instead of rejecting', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    renderToasts()
    act(() =>
      show({
        message: 'Got it.',
        undo: () => {
          throw new TypeError('no such log')
        },
      }),
    )

    await act(async () => fireEvent.click(undoButton()))

    expect(region()).toHaveTextContent(copy.common.undoFailed)
    expect(logged).toHaveBeenCalledTimes(1)
    logged.mockRestore()
  })

  it('gives keyboard focus back to where it came from when Undo closes the toast', async () => {
    renderToasts()
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' })
    act(() => elsewhere.focus())
    act(() => show({ message: 'Got it.', undo: () => {} }))

    act(() => undoButton().focus())
    await act(async () => pressWithKeyboard(undoButton()))

    expect(queryUndo()).toBeNull()
    expect(elsewhere).toHaveFocus()
  })

  it('needs a ToastProvider, and says so', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(() => render(<Capture />)).toThrow(/ToastProvider/)
    logged.mockRestore()
  })

  describe('timing', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('closes by itself after 6 seconds, calling onClose once', () => {
      renderToasts()
      const onClose = vi.fn()
      act(() => show({ message: 'Saved.', onClose }))

      advance(5_999)
      expect(region()).toHaveTextContent('Saved.')

      advance(1)
      expect(region()).toBeEmptyDOMElement()
      expect(onClose).toHaveBeenCalledTimes(1)

      advance(60_000)
      expect(onClose).toHaveBeenCalledTimes(1)
    })

    it('stays for durationMs when given (Delete all data and Restore use 10 seconds)', () => {
      renderToasts()
      act(() => show({ message: 'All data deleted.', undo: () => {}, durationMs: 10_000 }))

      advance(9_999)
      expect(region()).toHaveTextContent('All data deleted.')

      advance(1)
      expect(region()).toBeEmptyDOMElement()
    })

    it('starts a new toast with its own full time', () => {
      renderToasts()
      act(() => show({ message: 'Saved.' }))
      advance(5_000)

      act(() => show({ message: 'Got it.' }))
      advance(5_999)
      expect(region()).toHaveTextContent('Got it.')

      advance(1)
      expect(region()).toBeEmptyDOMElement()
    })

    it('stops the clock while the pointer is on the toast, and runs out the rest after', () => {
      renderToasts()
      const onClose = vi.fn()
      act(() => show({ message: 'Got it.', undo: () => {}, onClose }))
      advance(4_000)

      fireEvent.pointerEnter(screen.getByText('Got it.'))
      advance(60_000)
      expect(region()).toHaveTextContent('Got it.')

      fireEvent.pointerLeave(screen.getByText('Got it.'))
      advance(1_999)
      expect(region()).toHaveTextContent('Got it.')

      advance(1)
      expect(region()).toBeEmptyDOMElement()
      expect(onClose).toHaveBeenCalledTimes(1)
    })

    it('stops the clock while Undo has keyboard focus, so a slow hand can reach it', () => {
      renderToasts()
      act(() => show({ message: 'Got it.', undo: () => {} }))
      advance(5_000)

      act(() => undoButton().focus())
      advance(60_000)
      expect(undoButton()).toBeInTheDocument()

      act(() => screen.getByRole('button', { name: 'Elsewhere' }).focus())
      advance(999)
      expect(region()).toHaveTextContent('Got it.')

      advance(1)
      expect(region()).toBeEmptyDOMElement()
    })

    it('keeps the toast while its undo runs, however long that takes', async () => {
      renderToasts()
      const pending = deferred()
      const onClose = vi.fn()
      act(() => show({ message: 'Got it.', undo: () => pending.promise, onClose }))
      advance(5_000)

      fireEvent.click(undoButton())
      advance(60_000)
      expect(region()).toHaveTextContent('Got it.')
      expect(onClose).not.toHaveBeenCalled()

      await act(async () => pending.resolve())
      expect(region()).toBeEmptyDOMElement()
      expect(onClose).toHaveBeenCalledTimes(1)
    })

    it('a toast replaced while its undo runs closes once, and its undo leaves the newer toast alone', async () => {
      renderToasts()
      const pending = deferred()
      const first = vi.fn()
      act(() => show({ message: 'Got it.', undo: () => pending.promise, onClose: first }))
      fireEvent.click(undoButton())

      act(() => show({ message: 'Snoozed.' }))
      expect(first).toHaveBeenCalledTimes(1)

      await act(async () => pending.resolve())
      expect(region()).toHaveTextContent('Snoozed.')
      expect(first).toHaveBeenCalledTimes(1)
    })

    it('a slow hover never leaves a later toast stuck: the next toast runs its own time', () => {
      renderToasts()
      act(() => show({ message: 'Saved.' }))
      fireEvent.pointerEnter(screen.getByText('Saved.'))
      fireEvent.pointerLeave(screen.getByText('Saved.'))
      advance(6_000)
      expect(region()).toBeEmptyDOMElement()

      act(() => show({ message: 'Got it.' }))
      advance(6_000)
      expect(region()).toBeEmptyDOMElement()
    })
  })
})
