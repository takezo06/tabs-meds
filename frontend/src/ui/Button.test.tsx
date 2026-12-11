import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Button } from './Button'
import { IconCheck } from './icons'

describe('Button', () => {
  it('is a plain button that fires onPress on keyboard Enter', () => {
    const onPress = vi.fn()
    render(
      <Button variant="primary" onPress={onPress}>
        Take
      </Button>,
    )
    const button = screen.getByRole('button', { name: 'Take' })
    expect(button.tagName).toBe('BUTTON')
    expect(button).toHaveAttribute('type', 'button')

    fireEvent.keyDown(button, { key: 'Enter' })
    fireEvent.keyUp(button, { key: 'Enter' })

    expect(onPress).toHaveBeenCalledTimes(1)
    expect(onPress).toHaveBeenCalledWith()
  })

  it('fires onPress on a tap or click', () => {
    const onPress = vi.fn()
    render(
      <Button variant="secondary" onPress={onPress}>
        Snooze
      </Button>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Snooze' }))

    expect(onPress).toHaveBeenCalledTimes(1)
  })

  it('does nothing while disabled', () => {
    const onPress = vi.fn()
    render(
      <Button variant="primary" onPress={onPress} isDisabled>
        Take
      </Button>,
    )
    const button = screen.getByRole('button', { name: 'Take' })

    fireEvent.click(button)
    fireEvent.keyDown(button, { key: 'Enter' })
    fireEvent.keyUp(button, { key: 'Enter' })

    expect(button).toBeDisabled()
    expect(onPress).not.toHaveBeenCalled()
  })

  it('keeps an icon beside its word, hidden from screen readers', () => {
    render(
      <Button variant="primary" size="large" onPress={() => {}}>
        <IconCheck />
        Take
      </Button>,
    )

    const button = screen.getByRole('button', { name: 'Take' })
    expect(button.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })

  it('has a danger variant for Delete, a press like any other', () => {
    const onPress = vi.fn()
    render(
      <Button variant="danger" onPress={onPress}>
        Delete
      </Button>,
    )
    const button = screen.getByRole('button', { name: 'Delete' })

    fireEvent.click(button)

    expect(button).toHaveClass('button', 'button-danger', 'button-normal')
    expect(onPress).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['primary', 'large'],
    ['secondary', 'normal'],
    ['quiet', undefined],
    ['danger', undefined],
  ] as const)('styles the %s variant at %s size', (variant, size) => {
    render(
      <Button variant={variant} size={size} onPress={() => {}}>
        Go
      </Button>,
    )

    const button = screen.getByRole('button', { name: 'Go' })
    expect(button).toHaveClass('button', `button-${variant}`, `button-${size ?? 'normal'}`)
  })
})
