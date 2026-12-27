import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runViewTransition } from '../viewTransition'
import { Page } from './Page'
import { SKELETON_DELAY_MS } from './useDelayed'
import { OPEN_MS } from './useOpening'

const show = (busy?: boolean) => <Page title="Today" busy={busy}>{null}</Page>
const opening = (container: HTMLElement) => container.querySelector('.page')!.hasAttribute('data-opening')
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms))

beforeEach(() => {
  vi.useFakeTimers()
  runViewTransition(() => {}, { kind: 'tab' })
})
afterEach(() => vi.useRealTimers())

describe('useOpening', () => {
  it('marks the page as opening until its blocks have risen, and not again on a later change', () => {
    const { container, rerender } = render(show())
    expect(opening(container)).toBe(true)

    wait(OPEN_MS)
    expect(opening(container)).toBe(false)

    rerender(show())
    expect(opening(container)).toBe(false)
  })

  it('waits for the data, and gives the blocks their full time once it is in', () => {
    const { container, rerender } = render(show(true))
    wait(SKELETON_DELAY_MS - 50)

    rerender(show(false))
    wait(OPEN_MS - 1)
    expect(opening(container)).toBe(true)
    wait(1)
    expect(opening(container)).toBe(false)
  })

  it('ends when a skeleton shows: what replaces it does not rise', () => {
    const { container, rerender } = render(show(true))

    wait(SKELETON_DELAY_MS)
    rerender(show(false))

    expect(opening(container)).toBe(false)
  })

  it('never marks a page the browser has already moved', () => {
    runViewTransition(() => {}, { skip: true })

    expect(opening(render(show()).container)).toBe(false)
  })
})
