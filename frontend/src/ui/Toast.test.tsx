import { act, fireEvent, render, screen, within } from '@testing-library/react'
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
const closeButton = () => screen.getByRole('button', { name: copy.common.close })
const queryClose = () => screen.queryByRole('button', { name: copy.common.close })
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

  it('shows a check mark before the words only when asked, hidden from screen readers', () => {
    renderToasts()

    act(() => show({ message: 'Saved.' }))
    expect(document.querySelector('.toast-mark')).toBeNull()

    act(() => show({ message: 'Metformin added. You are set.', mark: true }))
    const mark = document.querySelector('.toast-mark')
    expect(mark).not.toBeNull()
    expect(mark).toHaveAttribute('aria-hidden', 'true')
    expect(region()).toHaveTextContent('Metformin added. You are set.')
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

  it('offers Close only on a persistent toast, after its Undo', () => {
    renderToasts()

    act(() => show({ message: 'Got it.', undo: () => {} }))
    expect(queryClose()).toBeNull()

    act(() => show({ message: 'Deleted Metformin.', undo: () => {}, persistent: true }))
    const card = region().parentElement!
    expect(within(card).getAllByRole('button').map((button) => button.textContent)).toEqual([copy.common.undo, copy.common.close])
  })

  it('Close takes a persistent toast away, calls onClose once and gives focus back', async () => {
    renderToasts()
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' })
    const undo = vi.fn()
    const onClose = vi.fn()
    act(() => elsewhere.focus())
    act(() => show({ message: 'Deleted Metformin.', undo, persistent: true, onClose }))

    act(() => closeButton().focus())
    await act(async () => pressWithKeyboard(closeButton()))

    expect(region()).toBeEmptyDOMElement()
    expect(queryClose()).toBeNull()
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(undo).not.toHaveBeenCalled()
    expect(elsewhere).toHaveFocus()
  })

  it("a persistent toast's Undo still works: once, then the toast closes (onClose once)", async () => {
    renderToasts()
    const undo = vi.fn()
    const onClose = vi.fn()
    act(() => show({ message: 'Deleted Metformin.', undo, persistent: true, onClose }))

    await act(async () => fireEvent.click(undoButton()))

    expect(undo).toHaveBeenCalledTimes(1)
    expect(region()).toBeEmptyDOMElement()
    expect(queryClose()).toBeNull()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('a newer toast replaces a persistent one, which closes (onClose) once', () => {
    renderToasts()
    const onClose = vi.fn()
    act(() => show({ message: 'Deleted Metformin.', undo: () => {}, persistent: true, onClose }))

    act(() => show({ message: 'Saved.' }))

    expect(region()).toHaveTextContent(/^Saved\.$/)
    expect(queryClose()).toBeNull()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("keeps Close off while the toast's own undo runs, so a persistent toast stays until that undo is done", async () => {
    renderToasts()
    const pending = deferred()
    const onClose = vi.fn()
    act(() => show({ message: 'Deleted Metformin.', undo: () => pending.promise, persistent: true, onClose }))

    fireEvent.click(undoButton())
    expect(closeButton()).toBeDisabled()
    fireEvent.click(closeButton())
    expect(region()).toHaveTextContent('Deleted Metformin.')
    expect(onClose).not.toHaveBeenCalled()

    await act(async () => pending.resolve())
    expect(region()).toBeEmptyDOMElement()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("keeps Close off while the toast's own undo runs, and when that undo fails, says so in its place, with Close on again", async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    renderToasts()
    const pending = deferred()
    const onClose = vi.fn()
    act(() => show({ message: 'Deleted Metformin.', undo: () => pending.promise, persistent: true, onClose }))
    fireEvent.click(undoButton())
    expect(closeButton()).toBeDisabled()

    await act(async () => pending.reject(new Error('blocked')))

    expect(region()).toHaveTextContent(copy.common.undoFailed)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(closeButton()).toBeEnabled()
    act(() => fireEvent.click(closeButton()))
    expect(region()).toBeEmptyDOMElement()
    logged.mockRestore()
  })

  it("an undo that fails after a newer toast took its place leaves that toast's Undo alone, and says so once it goes", async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    renderToasts()
    const pending = deferred()
    const first = vi.fn()
    act(() => show({ message: 'Deleted Metformin.', undo: () => pending.promise, persistent: true, onClose: first }))
    fireEvent.click(undoButton())
    act(() => show({ message: 'Deleted Vitamin D.', undo: () => {}, persistent: true }))

    await act(async () => pending.reject(new Error('blocked')))

    // The newer toast keeps its Undo: after a deletion, the only way back.
    expect(region()).toHaveTextContent(/^Deleted Vitamin D\.$/)
    expect(undoButton()).toBeInTheDocument()
    expect(first).toHaveBeenCalledTimes(1)

    act(() => fireEvent.click(closeButton()))

    expect(region()).toHaveTextContent(copy.common.undoFailed)
    expect(closeButton()).toBeInTheDocument() // persistent, as the toast whose undo failed was
    expect(logged).toHaveBeenCalledTimes(1)
    logged.mockRestore()
  })

  it('an undo that fails after a toast without Undo took its place says so at once', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    renderToasts()
    const pending = deferred()
    act(() => show({ message: 'Got it.', undo: () => pending.promise }))
    fireEvent.click(undoButton())
    act(() => show({ message: 'Saved.' }))

    await act(async () => pending.reject(new Error('blocked')))

    expect(region()).toHaveTextContent(copy.common.undoFailed)
    logged.mockRestore()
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

    it('stays for durationMs when given', () => {
      renderToasts()
      act(() => show({ message: 'Logged all 3 morning doses.', undo: () => {}, durationMs: 10_000 }))

      advance(9_999)
      expect(region()).toHaveTextContent('Logged all 3 morning doses.')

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

    it('keeps a persistent toast (Delete, Delete all data, Restore) until it is closed: still there after 60 s', () => {
      renderToasts()
      const onClose = vi.fn()
      act(() => show({ message: 'All data deleted.', undo: () => {}, persistent: true, onClose }))

      advance(60_000)

      expect(region()).toHaveTextContent('All data deleted.')
      expect(undoButton()).toBeInTheDocument()
      expect(closeButton()).toBeInTheDocument()
      expect(onClose).not.toHaveBeenCalled()
    })

    it('says an undo failed for as long as its toast would have stayed: 6 s after a timed one, until closed after a persistent one', async () => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
      renderToasts()
      act(() => show({ message: 'Got it.', undo: () => Promise.reject(new Error('blocked')) }))
      await act(async () => fireEvent.click(undoButton()))

      expect(region()).toHaveTextContent(copy.common.undoFailed)
      expect(queryClose()).toBeNull()
      advance(6_000)
      expect(region()).toBeEmptyDOMElement()

      act(() => show({ message: 'Deleted Metformin.', undo: () => Promise.reject(new Error('blocked')), persistent: true }))
      await act(async () => fireEvent.click(undoButton()))

      expect(region()).toHaveTextContent(copy.common.undoFailed)
      advance(60_000)
      expect(region()).toHaveTextContent(copy.common.undoFailed)
      expect(closeButton()).toBeInTheDocument()
      logged.mockRestore()
    })

    it('a late undo failure waits out a newer timed toast that has an Undo, then shows', async () => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
      renderToasts()
      const pending = deferred()
      act(() => show({ message: 'Got it.', undo: () => pending.promise }))
      fireEvent.click(undoButton())
      act(() => show({ message: 'Skipped.', undo: () => {} }))

      await act(async () => pending.reject(new Error('blocked')))
      expect(region()).toHaveTextContent(/^Skipped\.$/)

      advance(6_000)
      expect(region()).toHaveTextContent(copy.common.undoFailed)
      expect(queryClose()).toBeNull() // timed, as the toast whose undo failed was
      advance(6_000)
      expect(region()).toBeEmptyDOMElement()
      logged.mockRestore()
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

describe('--toast-height', () => {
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

  let room = 76
  const published = () => document.documentElement.style.getPropertyValue('--toast-height')

  beforeEach(() => {
    FakeResizeObserver.all = []
    room = 76
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
    // jsdom has no layout: the toast's host (the toast and its gap above the tab bar) is room px tall, everything else 0.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const height = this.matches('.toast-host') ? room : 0
      return { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: height, width: 0, height, toJSON: () => ({}) }
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('is published on <html> while a toast shows, follows its size, and is removed after', async () => {
    renderToasts()
    expect(published()).toBe('')

    act(() => show({ message: 'Got it.', undo: () => {} }))
    expect(published()).toBe('76px')

    const observer = FakeResizeObserver.all.at(-1)!
    room = 140 // a longer message, or larger text
    act(() => observer.resize())
    expect(published()).toBe('140px')

    await act(async () => fireEvent.click(undoButton()))
    expect(published()).toBe('')
    expect(observer.disconnected).toBe(true)
  })

  it('stays while one toast replaces another, and goes with the provider', () => {
    const { unmount } = renderToasts()
    act(() => show({ message: 'Saved.' }))
    act(() => show({ message: 'Got it.' }))
    expect(published()).toBe('76px')

    unmount()
    expect(published()).toBe('')
  })

  it('is still measured, for each new toast, where ResizeObserver is missing', () => {
    vi.stubGlobal('ResizeObserver', undefined)
    renderToasts()

    act(() => show({ message: 'Saved.' }))
    expect(published()).toBe('76px')

    room = 140 // a taller toast takes its place
    act(() => show({ message: 'Deleted Metformin and its 2 dose times.', undo: () => {}, persistent: true }))
    expect(published()).toBe('140px')
  })
})

describe('keyboard focus under a rising toast', () => {
  const scrolled = vi.fn()

  beforeEach(() => {
    scrolled.mockClear()
    // jsdom has no scrolling: a stand-in that records which element asked.
    Object.defineProperty(Element.prototype, 'scrollIntoView', { value: scrolled, configurable: true, writable: true })
  })

  afterEach(() => {
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
    vi.restoreAllMocks()
  })

  /** jsdom has no layout: the toast is the bottom of an 840 px window, the button named `name` sits at `top`. */
  function layOut(top: number, name = 'Elsewhere') {
    const rect = (y: number, height: number, width: number) => {
      const box = { x: 16, y, top: y, left: 16, right: 16 + width, bottom: y + height, width, height }
      return { ...box, toJSON: () => box }
    }
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.matches('.toast')) return rect(752, 76, 380)
      if (this.matches('button') && this.textContent === name) return rect(top, 48, 120)
      return rect(0, 0, 0)
    })
  }

  it('scrolls a control with keyboard focus out from under a toast that rises over it', () => {
    layOut(780)
    renderToasts()
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' })
    act(() => elsewhere.focus())

    act(() => show({ message: 'Saved.' }))

    expect(scrolled).toHaveBeenCalledWith({ block: 'nearest' })
    expect(scrolled.mock.contexts[0]).toBe(elsewhere)
    expect(elsewhere).toHaveFocus()
  })

  it('also scrolls keyboard focus clear that lands under a showing toast without scrolling there (a closing sheet gives focus back so)', () => {
    layOut(780)
    renderToasts()
    act(() => show({ message: 'Got it.', undo: () => {} }))
    expect(scrolled).not.toHaveBeenCalled()

    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' })
    act(() => elsewhere.focus())

    expect(scrolled).toHaveBeenCalledWith({ block: 'nearest' })
    expect(scrolled.mock.contexts[0]).toBe(elsewhere)
  })

  it('leaves the page where it is when the control in focus is clear of the toast', () => {
    layOut(100)
    renderToasts()
    act(() => screen.getByRole('button', { name: 'Elsewhere' }).focus())

    act(() => show({ message: 'Saved.' }))

    expect(scrolled).not.toHaveBeenCalled()
  })

  it('leaves a sheet alone: it sits over the toast', () => {
    layOut(780, 'Taken')
    renderToasts(
      <div role="dialog" aria-label="Metformin">
        <button type="button">Taken</button>
      </div>,
    )
    act(() => screen.getByRole('button', { name: 'Taken' }).focus())

    act(() => show({ message: 'Got it.', undo: () => {} }))

    expect(scrolled).not.toHaveBeenCalled()
  })
})
