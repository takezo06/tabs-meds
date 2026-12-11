import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { COLORS, SHAPES } from '../domain/types'
import { MedIcon } from './MedIcon'

/** The icon's drawing, without the badge it sits on. */
function drawing(container: HTMLElement): string {
  return container.querySelector('.med-icon-shape')!.innerHTML
}

describe('MedIcon', () => {
  it('is an image named by its label', () => {
    render(<MedIcon look={{ shape: 'oval', color: 'white' }} label="White oval tablet" />)

    expect(screen.getByRole('img', { name: 'White oval tablet' })).toBeInTheDocument()
  })

  it('is hidden from screen readers without a label', () => {
    const { container } = render(<MedIcon look={{ shape: 'oval', color: 'white' }} label={null} />)

    expect(screen.queryByRole('img')).toBeNull()
    const svg = container.querySelector('svg')
    expect(svg).toHaveAttribute('aria-hidden', 'true')
    expect(svg).not.toHaveAttribute('aria-label')
  })

  it('draws each shape differently', () => {
    const drawings = SHAPES.map((shape) => {
      const { container, unmount } = render(<MedIcon look={{ shape, color: 'white' }} label={null} />)
      const result = drawing(container)
      unmount()
      return result
    })

    expect(new Set(drawings).size).toBe(SHAPES.length)
  })

  it('fills the shape with the med color, a different one for each color', () => {
    const fills = COLORS.map((color) => {
      const { container, unmount } = render(<MedIcon look={{ shape: 'capsule', color }} label={null} />)
      const fill = container.querySelector('.med-icon-body')!.getAttribute('fill')
      unmount()
      return fill
    })

    expect(fills[COLORS.indexOf('white')]).toBe('#FFFFFF')
    expect(new Set(fills).size).toBe(COLORS.length)
  })

  it('shows a neutral pill when the look is unknown', () => {
    const { container } = render(<MedIcon label="Med" />)

    expect(screen.getByRole('img', { name: 'Med' })).toBeInTheDocument()
    const body = container.querySelector('.med-icon-body')!
    expect(body).toHaveClass('med-icon-neutral')
    expect(body).not.toHaveAttribute('fill')
  })

  it('is 40 px by default and takes another size in px', () => {
    const { container, rerender } = render(<MedIcon label={null} />)
    expect(container.querySelector('svg')).toHaveAttribute('width', '40')
    expect(container.querySelector('svg')).toHaveAttribute('height', '40')

    rerender(<MedIcon label={null} size={56} />)

    expect(container.querySelector('svg')).toHaveAttribute('width', '56')
    expect(container.querySelector('svg')).toHaveAttribute('height', '56')
  })
})
