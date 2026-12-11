import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { copy } from '../copy'
import { Banner } from './Banner'
import { ToastProvider } from './Toast'

const TITLE = 'Time for Metformin, 1 tablet.'
const BODY = 'After breakfast'

describe('Banner', () => {
  it('shows its title and body, and each action as a button that calls its onPress', () => {
    const take = vi.fn()
    const snooze = vi.fn()
    render(
      <Banner
        title={TITLE}
        body={BODY}
        actions={[
          { label: 'Take', onPress: take, variant: 'primary' },
          { label: 'Snooze 10 min', onPress: snooze },
        ]}
      />,
    )

    expect(screen.getByText(TITLE)).toBeInTheDocument()
    expect(screen.getByText(BODY)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Take' }))
    expect(take).toHaveBeenCalledTimes(1)
    expect(snooze).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Snooze 10 min' }))
    expect(snooze).toHaveBeenCalledTimes(1)
  })

  it('draws each action as the variant asked for, secondary when none is', () => {
    render(
      <Banner
        title={TITLE}
        actions={[
          { label: 'Take', onPress: () => {}, variant: 'primary' },
          { label: 'Snooze 10 min', onPress: () => {} },
        ]}
      />,
    )

    expect(screen.getByRole('button', { name: 'Take' })).toHaveClass('button-primary')
    expect(screen.getByRole('button', { name: 'Snooze 10 min' })).toHaveClass('button-secondary')
  })

  it('is a calm region named by its title: never role="alert"', () => {
    const { container } = render(<Banner title={TITLE} body={BODY} actions={[{ label: 'Take', onPress: () => {} }]} />)

    expect(screen.getByRole('region', { name: TITLE })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(container.querySelector('[aria-live="assertive"]')).toBeNull()
  })

  it('has a Close button only when it can be dismissed', () => {
    const onDismiss = vi.fn()
    const { rerender } = render(<Banner title={TITLE} actions={[{ label: 'Take', onPress: () => {} }]} />)
    expect(screen.queryByRole('button', { name: copy.common.close })).toBeNull()

    rerender(<Banner title={TITLE} actions={[{ label: 'Take', onPress: () => {} }]} onDismiss={onDismiss} />)
    fireEvent.click(screen.getByRole('button', { name: copy.common.close }))

    expect(onDismiss).toHaveBeenCalledTimes(1)
  })

  it('leaves out the body when there is none', () => {
    render(<Banner title={TITLE} actions={[{ label: 'Take', onPress: () => {} }]} />)

    const banner = screen.getByRole('region', { name: TITLE })
    expect(banner.textContent).toBe(`${TITLE}Take`)
  })

  it('is announced politely when it appears, through a live region that was on the page before it', () => {
    function Screen() {
      const [due, setDue] = useState(false)
      return (
        <>
          <button type="button" onClick={() => setDue(true)}>
            Dose is due
          </button>
          {due ? <Banner title={TITLE} body={BODY} actions={[{ label: 'Take', onPress: () => {} }]} /> : null}
        </>
      )
    }
    const { container } = render(
      <ToastProvider>
        <Screen />
      </ToastProvider>,
    )
    const politeBefore = [...container.querySelectorAll('[aria-live="polite"]')]
    expect(politeBefore.map((region) => region.textContent)).not.toContain(`${TITLE} ${BODY}`)

    act(() => fireEvent.click(screen.getByRole('button', { name: 'Dose is due' })))

    const announcer = politeBefore.find((region) => region.textContent === `${TITLE} ${BODY}`)
    expect(announcer, 'a polite region that existed before the banner now holds its words').toBeDefined()
    expect(within(screen.getByRole('region', { name: TITLE })).queryByText(`${TITLE} ${BODY}`)).toBeNull()
  })

  it('clears its announcement when it goes, so nobody reads it later', () => {
    const { container, rerender } = render(
      <ToastProvider>
        <Banner title={TITLE} actions={[{ label: 'Take', onPress: () => {} }]} />
      </ToastProvider>,
    )
    const spoken = () => [...container.querySelectorAll('[aria-live="polite"]')].map((region) => region.textContent).join('')
    expect(spoken()).toContain(TITLE)

    rerender(<ToastProvider>{null}</ToastProvider>)

    expect(spoken()).not.toContain(TITLE)
  })
})
