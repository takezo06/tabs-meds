import { useId, useRef, type JSX } from 'react'
import { copy } from '../../copy'
import { Button } from '../../ui/Button'
import { IconAlert } from '../../ui/icons'
import { useEnterOnChange } from '../../ui/useEnterOnChange'
import './medform.css'

/**
 * A number set with two buttons, − and +, around what it means in words ("1½ tablets",
 * "Every 8 hours"). The words are a polite live region, so a screen reader hears each
 * change. At either end a press does nothing: the button stays, so keyboard focus is
 * never lost to a button that turned off under it. An error shows under it in words.
 */
export function Stepper({
  label,
  valueText,
  lessLabel,
  moreLabel,
  onLess,
  onMore,
  errorMessage,
}: {
  label: string
  valueText: string
  lessLabel: string
  moreLabel: string
  onLess: () => void
  onMore: () => void
  errorMessage?: string
}): JSX.Element {
  const labelId = useId()
  const errorId = useId()
  // The words come from the side of the button pressed: up from below for more, down from above for less.
  const words = useRef<HTMLSpanElement>(null)
  const direction = useRef(1)
  useEnterOnChange(words, valueText, () => ({ y: 10 * direction.current }))
  const press = (way: 1 | -1, act: () => void) => () => {
    direction.current = way
    act()
  }
  return (
    <div
      role="group"
      className="field medform-stepper-field"
      aria-labelledby={labelId}
      aria-describedby={errorMessage ? errorId : undefined}
      data-invalid={errorMessage ? true : undefined}
    >
      <span id={labelId} className="field-label">
        {label}
      </span>
      <div className="medform-stepper">
        <Button variant="secondary" onPress={press(-1, onLess)}>
          <span className="medform-stepper-sign" aria-hidden="true">
            {copy.meds.minusSign}
          </span>
          <span className="visually-hidden">{lessLabel}</span>
        </Button>
        <output className="medform-stepper-value" aria-live="polite">
          <span ref={words} className="medform-stepper-words">
            {valueText}
          </span>
        </output>
        <Button variant="secondary" onPress={press(1, onMore)}>
          <span className="medform-stepper-sign" aria-hidden="true">
            {copy.meds.plusSign}
          </span>
          <span className="visually-hidden">{moreLabel}</span>
        </Button>
      </div>
      {errorMessage ? (
        <p id={errorId} className="field-error medform-error">
          <IconAlert />
          {errorMessage}
        </p>
      ) : null}
    </div>
  )
}
