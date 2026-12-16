import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { copy } from '../copy'
import { pathOf, type Route } from '../router'
import { Page } from './Page'

describe('Page', () => {
  it('shows its title as an h1 that App can focus, and its content, inside no <main> of its own', () => {
    const { container } = render(
      <Page title="Today">
        <p>2 of 4 taken</p>
      </Page>,
    )

    const title = screen.getByRole('heading', { level: 1, name: 'Today' })
    expect(title).toHaveAttribute('tabindex', '-1')
    expect(screen.getByText('2 of 4 taken')).toBeInTheDocument()
    expect(container.querySelector('main')).toBeNull()
  })

  it('shows the eyebrow with the title, read right after it', () => {
    render(
      <Page title="Today" eyebrow="Saturday, 5 December">
        <p>2 of 4 taken</p>
      </Page>,
    )

    const title = screen.getByRole('heading', { level: 1, name: 'Today' })
    const eyebrow = screen.getByText('Saturday, 5 December')
    // App focuses the h1 after a navigation; a screen reader then reads on into the date.
    expect(title.nextElementSibling).toBe(eyebrow)
    expect(eyebrow.closest('hgroup')).toBe(title.closest('hgroup'))
  })

  it('has no eyebrow or back link unless given', () => {
    const { container } = render(<Page title="Today">{null}</Page>)

    expect(screen.queryByRole('link')).toBeNull()
    expect(container.querySelector('hgroup')!.children).toHaveLength(1)
  })

  it('keeps its content straight under the page unless it is told whether it is busy', () => {
    const { container } = render(
      <Page title="Today">
        <p>2 of 4 taken</p>
      </Page>,
    )

    // The Missed screen lays its content out as the page's own children.
    expect(screen.getByText('2 of 4 taken').parentElement).toBe(container.querySelector('.page'))
    expect(container.querySelector('[aria-busy]')).toBeNull()
  })

  it('puts aria-busy on the region of its content while busy, never on the title, and takes it off when done', () => {
    const { container, rerender } = render(
      <Page title="Today" busy>
        <p>loading</p>
      </Page>,
    )

    const region = container.querySelector('[aria-busy]')!
    expect(region).toHaveAttribute('aria-busy', 'true')
    expect(region).toContainElement(screen.getByText('loading'))
    expect(region).not.toContainElement(screen.getByRole('heading', { level: 1, name: 'Today' }))
    expect(container.querySelectorAll('[aria-busy]')).toHaveLength(1)

    rerender(
      <Page title="Today" busy={false}>
        <p>loaded</p>
      </Page>,
    )

    // The same region, no longer busy: the attribute is gone, not "false".
    expect(container.querySelector('[aria-busy]')).toBeNull()
    expect(screen.getByText('loaded').parentElement).toBe(region)
  })

  it.each([
    [{ name: 'today' }, copy.nav.today, '/today'],
    [{ name: 'meds' }, copy.nav.meds, '/meds'],
    [{ name: 'history' }, copy.nav.history, '/history'],
    [{ name: 'settings' }, copy.nav.settings, '/settings'],
  ] satisfies [Route, string, string][])('links back to a tab screen by its tab name: %o', (route, name, href) => {
    render(<Page title="Missed dose" back={route}>{null}</Page>)

    const link = screen.getByRole('link', { name })
    expect(link).toHaveAttribute('href', href)
    expect(within(link).getByText(name)).toBeInTheDocument()
    expect(link.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })

  it.each([
    [{ name: 'medNew' }, copy.common.medNew],
    [{ name: 'medEdit', id: 'med-1' }, copy.common.medEdit],
    [{ name: 'report' }, copy.common.report],
    [{ name: 'missed' }, copy.common.missed],
    [{ name: 'reminders' }, copy.common.reminders],
  ] satisfies [Route, string][])('links back to a screen without a tab by its name: %o', (route, name) => {
    render(
      <Page title="Reminders" back={route}>
        {null}
      </Page>,
    )

    expect(screen.getByRole('link', { name })).toHaveAttribute('href', pathOf(route))
  })

  it('says Back for the UI kit page, which no screen links back to', () => {
    render(
      <Page title="Reminders" back={{ name: 'kit' }}>
        {null}
      </Page>,
    )

    expect(screen.getByRole('link', { name: copy.common.back })).toHaveAttribute('href', pathOf({ name: 'kit' }))
  })

  it('goes back in place when the back link is tapped', () => {
    history.replaceState(null, '', '/missed')
    render(<Page title="You missed your 8 AM dose." back={{ name: 'today' }}>{null}</Page>)

    fireEvent.click(screen.getByRole('link', { name: copy.nav.today }))

    expect(location.pathname).toBe('/today')
  })
})
