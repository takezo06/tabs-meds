// R7: one of the two places allowed to import @internationalized/date (React Aria's time value).
import { Time } from '@internationalized/date'
import { useContext, useEffect, useEffectEvent, useMemo, useState, type JSX } from 'react'
import {
  DateInput,
  DateSegment,
  FieldError,
  Label,
  Text,
  TimeField,
  TimeFieldStateContext,
  type TimeValue,
} from 'react-aria-components'
import type { LocalTime } from '../domain/types'
import { IconAlert } from './icons'
import './ui.css'

/** "08:30" -> 8:30; anything else -> no time. */
function toTime(value: LocalTime | null): Time | null {
  const match = value === null ? null : /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value)
  return match ? new Time(Number(match[1]), Number(match[2])) : null
}

/** 8:30 -> "08:30". */
function toLocalTime(time: TimeValue): LocalTime {
  return `${String(time.hour).padStart(2, '0')}:${String(time.minute).padStart(2, '0')}`
}

/**
 * A time of day, "HH:MM" in and out: a React Aria time field in parts (hour, minute,
 * and AM/PM on a 12-hour clock), each a 48 px target, set with the number keyboard or
 * the arrow keys. It gives null while any part is empty, so a form never keeps a time
 * the field no longer shows. `hourCycle` comes from the Time format setting
 * ('12h' -> 12, '24h' -> 24, 'device' -> undefined: the phone's own).
 */
export function TimeInput({
  label,
  value,
  onChange,
  hourCycle,
  errorMessage,
  description,
  autoFocus,
}: {
  label: string
  value: LocalTime | null
  /**
   * Gets "HH:MM" once every part is filled, and null while any part is empty: a
   * half-typed time never keeps a stale value for a form to save. The med form and
   * LogSheet read null as "no time yet".
   */
  onChange: (time: LocalTime | null) => void
  hourCycle?: 12 | 24
  errorMessage?: string
  description?: string
  autoFocus?: boolean
}): JSX.Element {
  // The same object for the same "HH:MM", so a re-render never disturbs a part being typed.
  const time = useMemo(() => toTime(value), [value])
  // The last whole time, kept under the parts while one of them is cleared and the owner
  // has null: given null, React Aria would empty every part.
  const [held, setHeld] = useState<Time | null>(null)
  if (value !== null && held !== null) setHeld(null) // the owner has a time again: nothing to hold
  return (
    <TimeField
      className="field time-field"
      value={value === null ? held : time}
      onChange={(next) => {
        setHeld(null)
        onChange(next === null ? null : toLocalTime(next))
      }}
      hourCycle={hourCycle}
      granularity="minute"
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
      <WholeParts
        ownerHasTime={value !== null}
        onPartCleared={(underneath) => {
          setHeld(underneath)
          onChange(null)
        }}
        onWhole={(whole) => {
          setHeld(null)
          onChange(toLocalTime(whole))
        }}
      />
    </TimeField>
  )
}

/**
 * React Aria gives a new time only when a change fills every part with a different
 * time, and null only when every part is cleared: with one part cleared it keeps the
 * last whole time. As in the browser's own time input, a time with an empty part is no
 * time here: this tells the owner null, then the time again once the parts are whole,
 * even if they spell the time that was there.
 */
function WholeParts({
  ownerHasTime,
  onPartCleared,
  onWhole,
}: {
  ownerHasTime: boolean
  onPartCleared: (underneath: Time) => void
  onWhole: (whole: Time) => void
}): null {
  const state = useContext(TimeFieldStateContext)
  const parts = state?.segments.filter((segment) => segment.isEditable) ?? []
  const empty = parts.filter((segment) => segment.isPlaceholder).length
  // The field's own value: the owner's time, or the held one (React Aria types it as never null).
  const underneath: Time | null = state?.timeValue ?? null
  const partCleared = empty > 0 && empty < parts.length
  // Runs when the parts change, never because the owner re-rendered: an owner that keeps
  // its time anyway is told once.
  const tell = useEffectEvent((time: Time) => {
    if (partCleared && ownerHasTime) onPartCleared(time)
    else if (empty === 0 && !ownerHasTime) onWhole(time)
  })
  useEffect(() => {
    if (underneath !== null) tell(underneath)
  }, [underneath, partCleared, empty, ownerHasTime])
  return null
}
