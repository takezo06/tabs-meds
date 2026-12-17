import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { ChoiceGroup } from './ChoiceGroup'

type Theme = 'system' | 'light' | 'dark'

const OPTIONS = [
  { value: 'system', label: 'Same as phone', description: 'Follows your phone' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
] as const satisfies readonly { value: Theme; label: string; description?: string }[]

/** A screen that keeps the choice, as Settings will. */
function ThemeChoice({ initial = null, onChange }: { initial?: Theme | null; onChange?: (theme: Theme) => void }) {
  const [theme, setTheme] = useState<Theme | null>(initial)
  return (
    <ChoiceGroup
      label="Theme"
      value={theme}
      onChange={(next) => {
        onChange?.(next)
        setTheme(next)
      }}
      options={OPTIONS}
    />
  )
}

const radio = (name: string) => screen.getByRole('radio', { name })

describe('ChoiceGroup', () => {
  it('is a radio group named by its label, one radio per option, named by its words alone', () => {
    render(<ThemeChoice />)

    const group = screen.getByRole('radiogroup', { name: 'Theme' })
    expect(within(group).getAllByRole('radio').map((input) => input.getAttribute('value'))).toEqual(['system', 'light', 'dark'])
    expect(radio('Same as phone')).toHaveAccessibleDescription('Follows your phone')
    expect(radio('Light')).toHaveAccessibleDescription('')
    expect(screen.getByText('Theme')).toBeVisible()
  })

  it('marks the chosen option for everyone: checked, and a check mark beside it', () => {
    render(<ThemeChoice initial="light" />)

    expect(radio('Light')).toBeChecked()
    expect(radio('Dark')).not.toBeChecked()
    const marked = screen.getAllByRole('radio').map((input) => input.closest('label')!.querySelector('svg') !== null)
    expect(marked).toEqual([false, true, false])
    expect(radio('Light').closest('label')!.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })

  it('does not animate the mark of the option chosen at first', () => {
    render(<ThemeChoice initial="light" />)

    expect(radio('Light').closest('label')!.querySelector('.choice-mark')).not.toHaveAttribute('data-enter')
  })

  it('animates the mark of a newly chosen option', () => {
    render(<ThemeChoice initial="light" />)

    fireEvent.click(radio('Dark'))

    expect(radio('Dark').closest('label')!.querySelector('.choice-mark')).toHaveAttribute('data-enter')
    expect(radio('Light').closest('label')!.querySelector('.choice-mark')).not.toHaveAttribute('data-enter')
  })

  it("calls onChange with the option's value when an option is tapped", () => {
    const onChange = vi.fn()
    render(<ThemeChoice onChange={onChange} />)

    fireEvent.click(screen.getByText('Dark'))

    expect(onChange).toHaveBeenCalledWith('dark')
    expect(radio('Dark')).toBeChecked()
  })

  it('takes a tap anywhere on the card, the description included', () => {
    const onChange = vi.fn()
    render(<ThemeChoice initial="dark" onChange={onChange} />)

    fireEvent.click(screen.getByText('Follows your phone'))

    expect(onChange).toHaveBeenCalledWith('system')
  })

  it('is one tab stop, on the chosen option, and the arrow keys move the choice', () => {
    const onChange = vi.fn()
    render(<ThemeChoice initial="light" onChange={onChange} />)

    expect(screen.getAllByRole('radio').map((input) => input.tabIndex)).toEqual([-1, 0, -1])

    act(() => radio('Light').focus())
    fireEvent.keyDown(radio('Light'), { key: 'ArrowDown' })

    expect(onChange).toHaveBeenLastCalledWith('dark')
    expect(radio('Dark')).toBeChecked()
    expect(radio('Dark')).toHaveFocus()
  })

  it('with nothing chosen yet, is still one group of radios: the browser stops on it once (e2e/kit.spec.ts presses Tab)', () => {
    render(<ThemeChoice />)
    const radios = screen.getAllByRole('radio') as HTMLInputElement[]

    expect(radios.map((input) => input.checked)).toEqual([false, false, false])
    expect(radios.map((input) => input.type)).toEqual(['radio', 'radio', 'radio'])
    expect(radios[0].name).not.toBe('')
    expect(new Set(radios.map((input) => input.name)).size).toBe(1)
  })

  it('shows an error message under the options and ties it to them', () => {
    render(
      <ChoiceGroup label="How often?" value={null} onChange={() => {}} options={OPTIONS} errorMessage="Pick how often you take it." />,
    )

    expect(screen.getByText('Pick how often you take it.')).toBeVisible()
    expect(radio('Light')).toHaveAccessibleDescription('Pick how often you take it.')
    expect(screen.getByRole('radiogroup', { name: 'How often?' })).toHaveAttribute('aria-invalid', 'true')
  })

  it('has no error message unless given one', () => {
    render(<ThemeChoice />)

    expect(screen.getByRole('radiogroup', { name: 'Theme' })).not.toHaveAttribute('aria-invalid')
    expect(radio('Light')).toHaveAccessibleDescription('')
  })

  it('lays options out as a list by default, or in columns that wrap', () => {
    const { rerender } = render(<ChoiceGroup label="Theme" value={null} onChange={() => {}} options={OPTIONS} />)
    const options = () => screen.getByRole('radio', { name: 'Light' }).closest('[data-layout]')
    expect(options()).toHaveAttribute('data-layout', 'list')

    rerender(<ChoiceGroup label="Theme" value={null} onChange={() => {}} options={OPTIONS} layout="grid" />)

    expect(options()).toHaveAttribute('data-layout', 'grid')
  })

  it('takes any content as an option label, such as a swatch with its name', () => {
    render(
      <ChoiceGroup
        label="Color"
        value="white"
        onChange={() => {}}
        layout="grid"
        options={[
          {
            value: 'white',
            label: (
              <>
                <span className="swatch" aria-hidden="true" />
                White
              </>
            ),
          },
          { value: 'yellow', label: 'Yellow' },
        ]}
      />,
    )

    expect(screen.getByRole('radio', { name: 'White' })).toBeChecked()
  })
})
