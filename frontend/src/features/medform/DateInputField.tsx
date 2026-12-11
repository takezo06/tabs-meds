// R7: the med form's date fields may import @internationalized/date (React Aria's date value).
import { parseDate } from '@internationalized/date'
import { useContext, useEffect, useEffectEvent, useState, type JSX } from 'react'
import { DateField, DateFieldStateContext, DateInput, DateSegment, FieldError, Label, Text } from 'react-aria-components'
import type { LocalDate } from '../../domain/types'
import { IconAlert } from '../../ui/icons'
import './medform.css'

/**
 * A date, "YYYY-MM-DD" in and out: a React Aria date field in parts (month, day, year
 * in the phone's order), each a 48 px target, drawn like the kit's TimeInput. No
 * calendar pop-up: the parts are enough. It tells the owner null while any part is
 * empty, so a half-cleared date is never kept as the date it was.
 *
 * The field keeps its own parts: `initial` is read when it first shows. `placeholder`
 * is the date the arrow keys start from in an empty field (today).
 */
export function DateInputField({
  label,
  initial,
  placeholder,
  onChange,
  description,
  errorMessage,
  autoFocus,
}: {
  label: string
  initial: LocalDate | null
  placeholder: LocalDate
  onChange: (date: LocalDate | null) => void
  description?: string
  errorMessage?: string
  autoFocus?: boolean
}): JSX.Element {
  const [defaultValue] = useState(() => (initial === null ? null : parseDate(initial)))
  const [placeholderValue] = useState(() => parseDate(placeholder))
  return (
    <DateField
      className="field time-field"
      defaultValue={defaultValue}
      placeholderValue={placeholderValue}
      granularity="day"
      isInvalid={Boolean(errorMessage)}
      validationBehavior="aria"
      autoFocus={autoFocus}
    >
      <Label className="field-label">{label}</Label>
      <DateInput className="time-input">{(segment) => <DateSegment segment={segment} className="time-segment" />}</DateInput>
      {description ? (
        <Text slot="description" className="field-description">
          {description}
        </Text>
      ) : null}
      <FieldError className="field-error">
        <IconAlert />
        {errorMessage}
      </FieldError>
      <WholeDate onChange={onChange} />
    </DateField>
  )
}

/** Tells the owner the date once every part is filled, and null while any part is empty. */
function WholeDate({ onChange }: { onChange: (date: LocalDate | null) => void }): null {
  const state = useContext(DateFieldStateContext)
  const parts = state?.segments.filter((segment) => segment.isEditable) ?? []
  const whole = parts.length > 0 && parts.every((segment) => !segment.isPlaceholder)
  const date = whole && state?.value ? state.value.toString().slice(0, 10) : null
  const tell = useEffectEvent((next: LocalDate | null) => onChange(next))
  useEffect(() => tell(date), [date])
  return null
}
