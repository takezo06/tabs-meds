import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { copy } from '../copy'
import type { DoseStatus } from '../domain/types'
import { StatusChip } from './StatusChip'

const STATUSES: DoseStatus[] = ['taken', 'due', 'later', 'missed', 'skipped']

describe('StatusChip', () => {
  it.each(STATUSES)('says %s in words, with its icon hidden from screen readers', (status) => {
    const { container } = render(<StatusChip status={status} />)

    const chip = container.firstElementChild!
    expect(chip.textContent).toBe(copy.status[status])
    expect(chip.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })

  it('adds the time after the word: Taken 8:02', () => {
    const { container } = render(<StatusChip status="taken" time="8:02" />)

    expect(container.textContent).toBe(`${copy.status.taken} 8:02`)
  })

  it('shows the time exactly as given', () => {
    // domain/format.ts gives "8:02 AM", with a plain space.
    const { container } = render(<StatusChip status="taken" time="8:02 AM" />)

    expect(container.textContent).toBe(`${copy.status.taken} 8:02 AM`)
  })

  it('keeps the word and the time each in one piece, so large text wraps only between them', () => {
    render(<StatusChip status="due" time="8:00 AM" />)

    // Each is its own element, which ui.css keeps on one line (e2e/kit.spec.ts checks the lines).
    expect(screen.getByText(copy.status.due)).toBeInTheDocument()
    expect(screen.getByText('8:00 AM')).toBeInTheDocument()
  })

  it('gives each status its own icon, with Later and Due now told apart', () => {
    const icons = STATUSES.map((status) => {
      const { container, unmount } = render(<StatusChip status={status} />)
      const drawing = container.querySelector('svg')!.innerHTML
      unmount()
      return drawing
    })

    expect(new Set(icons).size).toBe(STATUSES.length)
  })
})
