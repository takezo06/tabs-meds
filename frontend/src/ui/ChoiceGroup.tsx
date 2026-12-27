import { useId, useRef, type JSX, type ReactNode } from 'react'
import { FieldError, Label, RadioButton, RadioField, RadioGroup, Text } from 'react-aria-components'
import { CheckMark } from './CheckMark'
import { IconAlert } from './icons'
import { useGlide } from './useGlide'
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
 * never rests on color alone; a change glides the edge and the fill over from the card
 * chosen before (useGlide.ts). `grid` lays the cards in columns that wrap (shapes,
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
  const cards = useRef<HTMLDivElement>(null)
  useGlide(cards, value)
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
      <div ref={cards} className="choice-options" data-layout={layout}>
        {options.map((option) => (
          <ChoiceOption key={option.value} {...option} isChosen={option.value === value} />
        ))}
      </div>
      <FieldError className="field-error">
        <IconAlert />
        {errorMessage}
      </FieldError>
    </RadioGroup>
  )
}

function ChoiceOption({ value, label, description, isChosen }: Choice<string> & { isChosen: boolean }): JSX.Element {
  // The radio is named by its label alone; the description is read after it.
  const labelId = useId()
  return (
    <RadioField value={value} className="choice-field" data-chosen={isChosen || undefined} aria-labelledby={labelId}>
      <RadioButton className="choice">
        {({ isSelected }) => (
          <>
            <CheckMark isSelected={isSelected} />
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
