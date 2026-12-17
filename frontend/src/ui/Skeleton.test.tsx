import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { SkeletonBlock, SkeletonGroup } from './Skeleton'

describe('SkeletonBlock', () => {
  it('is a gray block hidden from screen readers, with no words in it', () => {
    const { container } = render(<SkeletonBlock />)

    const block = container.firstElementChild!
    expect(block).toHaveClass('skeleton')
    expect(block).toHaveAttribute('aria-hidden', 'true')
    expect(block).toBeEmptyDOMElement()
  })

  it('takes its width and height from the props; a block with no height is one line of text', () => {
    const { container } = render(
      <>
        <SkeletonBlock width="8rem" height="2.5rem" />
        <SkeletonBlock width="6rem" />
      </>,
    )

    const [sized, line] = Array.from(container.querySelectorAll<HTMLElement>('.skeleton'))
    expect(sized.style.getPropertyValue('--skeleton-width')).toBe('8rem')
    expect(sized.style.getPropertyValue('--skeleton-height')).toBe('2.5rem')
    expect(sized).not.toHaveAttribute('data-line')
    expect(line.style.getPropertyValue('--skeleton-width')).toBe('6rem')
    expect(line.style.getPropertyValue('--skeleton-height')).toBe('')
    expect(line).toHaveAttribute('data-line')
  })
})

describe('SkeletonGroup', () => {
  it('hides everything inside from screen readers', () => {
    const { container } = render(
      <SkeletonGroup>
        <SkeletonBlock />
      </SkeletonGroup>,
    )

    expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true')
    expect(container.firstElementChild).toHaveClass('skeleton-group')
    expect(container.querySelectorAll('.skeleton')).toHaveLength(1)
  })
})
