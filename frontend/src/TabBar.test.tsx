import { act, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { navigate } from './router'
import { TabBar } from './TabBar'

const tabBar = () => screen.queryByRole('navigation', { name: 'Main' })

describe('TabBar', () => {
  it('shows the four tabs as links, icon and word, with the current one marked', () => {
    history.replaceState(null, '', '/meds')

    render(<TabBar />)

    const links = within(tabBar()!).getAllByRole('link')
    expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Today', '/today'],
      ['Meds', '/meds'],
      ['History', '/history'],
      ['Settings', '/settings'],
    ])
    for (const link of links) expect(link.querySelector('svg[aria-hidden="true"]')).not.toBeNull()
    expect(links.filter((link) => link.getAttribute('aria-current') === 'page')).toEqual([links[1]])
  })

  it.each(['/meds/new', '/meds/0b6f5a52-7d1e-4c4f-9f1e-2a3b4c5d6e7f', '/history/report', '/missed', '/reminders', '/__kit'])(
    'is hidden at %s',
    (path) => {
      history.replaceState(null, '', path)

      render(<TabBar />)

      expect(tabBar()).toBeNull()
    },
  )
})

describe('--tabbar-height', () => {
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

  let barHeight = 72
  const published = () => document.documentElement.style.getPropertyValue('--tabbar-height')

  beforeEach(() => {
    FakeResizeObserver.all = []
    barHeight = 72
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
    // jsdom has no layout: the tab bar reports barHeight, everything else 0.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const height = this.matches('nav.tabbar') ? barHeight : 0
      return { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: height, width: 0, height, toJSON: () => ({}) }
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('publishes the tab bar height on the root element and follows its size', () => {
    render(<TabBar />)
    expect(published()).toBe('72px')

    const [observer] = FakeResizeObserver.all
    expect(observer.observed).toEqual([tabBar()])
    barHeight = 130 // e.g. the text got bigger and the tabs wrapped
    act(() => observer.resize())

    expect(published()).toBe('130px')
  })

  it('is 0px on screens without the tab bar, and is removed when it unmounts', () => {
    history.replaceState(null, '', '/meds/new')
    const { unmount } = render(<TabBar />)
    expect(published()).toBe('0px')

    act(() => navigate({ name: 'meds' }))
    expect(published()).toBe('72px')
    const observer = FakeResizeObserver.all.at(-1)!

    act(() => navigate({ name: 'medNew' }))
    expect(published()).toBe('0px')
    expect(observer.disconnected).toBe(true)

    unmount()
    expect(published()).toBe('')
  })

  it('still measures once where ResizeObserver is missing', () => {
    vi.stubGlobal('ResizeObserver', undefined)

    render(<TabBar />)

    expect(published()).toBe('72px')
  })
})
