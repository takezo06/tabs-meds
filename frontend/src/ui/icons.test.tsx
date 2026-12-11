import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import * as icons from './icons'

describe('icons', () => {
  it.each(Object.entries(icons))('%s is a decorative line icon in the text color', (_, Icon) => {
    const { container } = render(<Icon />)

    const svg = container.querySelector('svg')!
    expect(svg).toHaveAttribute('aria-hidden', 'true')
    expect(svg).toHaveAttribute('stroke', 'currentColor')
    expect(svg).toHaveAttribute('fill', 'none')
    expect(svg).toHaveClass('icon')
    expect(svg.children.length).toBeGreaterThan(0)
  })

  it('draws every icon differently', () => {
    const drawings = Object.values(icons).map((Icon) => render(<Icon />).container.querySelector('svg')!.innerHTML)

    expect(new Set(drawings).size).toBe(drawings.length)
  })
})
