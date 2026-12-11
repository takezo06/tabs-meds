import { act, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { LocalTime } from '../domain/types'
import { TimeInput } from './TimeInput'

/** A form that keeps the time, as the med form and the log sheet will. */
function DoseTime({
  initial,
  hourCycle,
  onChange,
}: {
  initial: LocalTime | null
  hourCycle?: 12 | 24
  onChange?: (time: LocalTime | null) => void
}) {
  const [time, setTime] = useState<LocalTime | null>(initial)
  return (
    <TimeInput
      label="Dose time"
      value={time}
      hourCycle={hourCycle}
      onChange={(next) => {
        onChange?.(next)
        setTime(next)
      }}
    />
  )
}

const parts = () => screen.getAllByRole('spinbutton')
const shown = () => parts().map((part) => part.textContent)
const part = (name: 'hour' | 'minute' | 'AM/PM') => screen.getByRole('spinbutton', { name: new RegExp(`^${name},`) })

/** Types into a part as a phone keyboard does: one beforeinput event per character. */
function type(target: HTMLElement, text: string) {
  for (const data of text) {
    act(() => {
      const focused = document.activeElement instanceof HTMLElement ? document.activeElement : target
      focused.dispatchEvent(new InputEvent('beforeinput', { data, inputType: 'insertText', bubbles: true, cancelable: true }))
    })
  }
}

describe('TimeInput', () => {
  it('shows "08:00" as 8:00 AM on a 12-hour phone, in an hour, a minute and an AM/PM part', () => {
    render(<DoseTime initial="08:00" />)

    expect(shown()).toEqual(['8', '00', 'AM'])
    expect(screen.getByRole('group', { name: 'Dose time' })).toBeInTheDocument()
    expect(part('hour')).toHaveAccessibleName(/Dose time/)
    expect(screen.getByText('Dose time')).toBeVisible()
  })

  it('follows the Time format setting: 12-hour or 24-hour, whatever the phone does', () => {
    const { unmount } = render(<DoseTime initial="21:05" hourCycle={12} />)
    expect(shown()).toEqual(['9', '05', 'PM'])
    unmount()

    render(<DoseTime initial="21:05" hourCycle={24} />)
    expect(shown()).toEqual(['21', '05'])
  })

  it('gives back "HH:MM" when a part changes with the arrow keys', () => {
    const onChange = vi.fn()
    render(<DoseTime initial="08:00" onChange={onChange} />)

    fireEvent.keyDown(part('minute'), { key: 'ArrowUp' })
    expect(onChange).toHaveBeenLastCalledWith('08:01')

    fireEvent.keyDown(part('hour'), { key: 'ArrowDown' })
    expect(onChange).toHaveBeenLastCalledWith('07:01')

    fireEvent.keyDown(part('AM/PM'), { key: 'ArrowUp' })
    expect(onChange).toHaveBeenLastCalledWith('19:01')
    expect(shown()).toEqual(['7', '01', 'PM'])
  })

  it('takes a time typed on the number keyboard', () => {
    const onChange = vi.fn()
    render(<DoseTime initial="08:00" onChange={onChange} />)

    act(() => part('hour').focus())
    type(part('hour'), '9')
    type(part('minute'), '15')
    type(part('AM/PM'), 'p')

    expect(onChange).toHaveBeenLastCalledWith('21:15')
    expect(shown()).toEqual(['9', '15', 'PM'])
  })

  it('reads and writes midnight and noon the right way round', () => {
    const onChange = vi.fn()
    const { unmount } = render(<DoseTime initial="00:30" onChange={onChange} />)
    expect(shown()).toEqual(['12', '30', 'AM'])

    fireEvent.keyDown(part('AM/PM'), { key: 'ArrowUp' })
    expect(onChange).toHaveBeenLastCalledWith('12:30')
    unmount()

    render(<DoseTime initial="23:30" hourCycle={24} onChange={onChange} />)
    fireEvent.keyDown(part('hour'), { key: 'ArrowUp' })
    expect(onChange).toHaveBeenLastCalledWith('00:30')
    expect(shown()).toEqual(['00', '30'])
  })

  it('moves one part at a time: a minute past 59 wraps to 00 and the hour stays, as on the phone', () => {
    const onChange = vi.fn()
    render(<DoseTime initial="12:00" hourCycle={24} onChange={onChange} />)

    fireEvent.keyDown(part('minute'), { key: 'ArrowDown' })

    expect(onChange).toHaveBeenLastCalledWith('12:59')
  })

  it('shows an empty field for no time, and gives a time once every part is filled', () => {
    const onChange = vi.fn()
    render(<DoseTime initial={null} hourCycle={24} onChange={onChange} />)
    expect(parts().every((element) => element.hasAttribute('data-placeholder'))).toBe(true)

    act(() => part('hour').focus())
    type(part('hour'), '07')
    expect(onChange).not.toHaveBeenCalledWith(expect.stringMatching(/:/))

    type(part('minute'), '45')
    expect(onChange).toHaveBeenLastCalledWith('07:45')
  })

  it('gives null while a part is cleared, keeping the other parts, and the time once they are whole', () => {
    const onChange = vi.fn()
    render(<DoseTime initial="08:30" hourCycle={24} onChange={onChange} />)
    act(() => part('minute').focus())

    fireEvent.keyDown(part('minute'), { key: 'Backspace' }) // 30 -> 3
    expect(onChange).toHaveBeenLastCalledWith('08:03')
    fireEvent.keyDown(part('minute'), { key: 'Backspace' }) // 3 -> empty

    expect(onChange).toHaveBeenLastCalledWith(null)
    expect(part('minute')).toHaveAttribute('data-placeholder')
    expect(part('hour')).not.toHaveAttribute('data-placeholder')
    expect(shown()[0]).toBe('08')

    type(part('minute'), '45')
    expect(onChange).toHaveBeenLastCalledWith('08:45')
  })

  it('gives the time back when the cleared part is typed as it was', () => {
    const onChange = vi.fn()
    render(<DoseTime initial="08:30" hourCycle={24} onChange={onChange} />)
    act(() => part('minute').focus())
    fireEvent.keyDown(part('minute'), { key: 'Backspace' })
    fireEvent.keyDown(part('minute'), { key: 'Backspace' })
    expect(onChange).toHaveBeenLastCalledWith(null)

    type(part('minute'), '3') // the 08:03 it held

    expect(onChange).toHaveBeenLastCalledWith('08:03')
    expect(shown()).toEqual(['08', '03'])
  })

  it('gives null once every part is cleared', () => {
    const onChange = vi.fn()
    render(<DoseTime initial="08:05" hourCycle={24} onChange={onChange} />)
    act(() => part('minute').focus())

    fireEvent.keyDown(part('minute'), { key: 'Backspace' })
    fireEvent.keyDown(part('hour'), { key: 'Backspace' })

    expect(onChange).toHaveBeenLastCalledWith(null)
    expect(parts().every((element) => element.hasAttribute('data-placeholder'))).toBe(true)
  })

  it('tells an owner that keeps its time anyway only once', () => {
    const onChange = vi.fn()
    function KeepsItsTime() {
      const [time, setTime] = useState<LocalTime | null>('08:30')
      return (
        <TimeInput
          label="Taken at"
          value={time}
          hourCycle={24}
          onChange={(next) => {
            onChange(next)
            if (next !== null) setTime(next)
          }}
        />
      )
    }
    render(<KeepsItsTime />)
    act(() => part('minute').focus())

    fireEvent.keyDown(part('minute'), { key: 'Backspace' })
    fireEvent.keyDown(part('minute'), { key: 'Backspace' })
    fireEvent.keyDown(part('minute'), { key: 'Backspace' })

    expect(onChange.mock.calls).toEqual([['08:03'], [null]])
  })

  it('shows a description and an error message, tied to the field', () => {
    render(
      <TimeInput
        label="Taken at"
        value="09:15"
        onChange={() => {}}
        description="When you took it."
        errorMessage="Pick a time that has passed."
      />,
    )

    expect(screen.getByText('When you took it.')).toBeVisible()
    expect(screen.getByText('Pick a time that has passed.')).toBeVisible()
    expect(part('hour')).toHaveAccessibleDescription(/When you took it\..*Pick a time that has passed\./)
    expect(part('hour')).toHaveAttribute('aria-invalid', 'true')
  })

  it('is not invalid without an error message', () => {
    render(<TimeInput label="Taken at" value="09:15" onChange={() => {}} />)

    expect(part('hour')).not.toHaveAttribute('aria-invalid')
  })

  it('can take focus on its hour as it appears', () => {
    render(<TimeInput label="Taken at" value="09:15" onChange={() => {}} autoFocus />)

    expect(part('hour')).toHaveFocus()
  })

  it('shows a new value from its owner', () => {
    const { rerender } = render(<TimeInput label="Taken at" value="09:15" onChange={() => {}} hourCycle={24} />)

    rerender(<TimeInput label="Taken at" value="18:40" onChange={() => {}} hourCycle={24} />)

    expect(shown()).toEqual(['18', '40'])
  })
})
