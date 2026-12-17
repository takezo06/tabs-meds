import { useId, type JSX, type ReactNode } from 'react'
import { FieldError, Label, RadioButton, RadioField, RadioGroup, Text } from 'react-aria-components'
import { IconAlert, IconCheck } from './icons'
import { useChangeCount } from './useChangeCount'
import './ui.css'

/** One option: its value, the words (or a swatch and words) on its card, and an optional line under them. */
export interface Choice<T extends string> {
  value: T
  label: ReactNode
  description?: string
}

/**
 * Pick one of a few: a React Aria radio group drawn as large cards (one tab stop, the
 * arrow keys move the choice). The whole card takes the tap, description included.
 * The chosen card shows a check in a filled circle and a heavier edge, so the choice
 * never rests on color alone. `grid` lays the cards in columns that wrap (shapes,
 * colors); at large text they fall back to one column.
 */
export function ChoiceGroup<T extends string>({
  label,
  value,
  onChange,
  options,
  layout = 'list',
  errorMessage,
}: {
  label: string
  value: T | null
  onChange: (value: T) => void
  options: readonly Choice<T>[]
  layout?: 'list' | 'grid'
  errorMessage?: string
}): JSX.Element {
  // The newly chosen card's mark animates after a change, never on first render.
  const changes = useChangeCount(value)
  return (
    <RadioGroup
      className="field choice-group"
      value={value}
      // Only the options' own values can be chosen, and each of them is a T.
      onChange={(chosen) => onChange(chosen as T)}
      isInvalid={Boolean(errorMessage)}
      validationBehavior="aria"
    >
      <Label className="field-label">{label}</Label>
      <div className="choice-options" data-layout={layout}>
        {options.map((option) => (
          <ChoiceOption key={option.value} {...option} changes={changes} />
        ))}
      </div>
      <FieldError className="field-error">
        <IconAlert />
        {errorMessage}
      </FieldError>
    </RadioGroup>
  )
}

function ChoiceOption({ value, label, description, changes }: Choice<string> & { changes: number }): JSX.Element {
  // The radio is named by its label alone; the description is read after it.
  const labelId = useId()
  return (
    <RadioField value={value} className="choice-field" aria-labelledby={labelId}>
      <RadioButton className="choice">
        {({ isSelected }) => (
          <>
            <span
              key={isSelected && changes > 0 ? changes : 0}
              className="choice-mark"
              data-enter={isSelected && changes > 0 ? true : undefined}
            >
              {isSelected ? <IconCheck /> : null}
            </span>
            <span className="choice-text">
              <span id={labelId} className="choice-label">
                {label}
              </span>
              {description ? (
                <Text slot="description" className="choice-description">
                  {description}
                </Text>
              ) : null}
            </span>
          </>
        )}
      </RadioButton>
    </RadioField>
  )
}
