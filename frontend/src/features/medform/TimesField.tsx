import { useId, useRef, useState, type FocusEvent, type JSX } from 'react'
import { useNow, deviceTimeZone } from '../../clock'
import { copy } from '../../copy'
import { useSetting } from '../../data/settings'
import { formatLocalTime, hourCycleOf } from '../../text/format'
import { Button } from '../../ui/Button'
import { IconAlert } from '../../ui/icons'
import { TimeInput } from '../../ui/TimeInput'
import { useChangeCount } from '../../ui/useChangeCount'
import { newTimeEntry, nextRoundHour, sameEntries, tidyTimes, type TimeEntry } from './draft'
import './medform.css'

/**
 * The times of an every-day or some-days med: one TimeInput each, with Remove beside
 * it, and Add a time, which adds the next free round hour and moves focus there. When
 * focus leaves the list, the times sort and repeats go. An error shows beside each
 * time that is not filled in, or under the list when the list itself is wrong.
 */
export function TimesField({
  times,
  onChange,
  errorMessage,
}: {
  times: TimeEntry[]
  onChange: (times: TimeEntry[]) => void
  errorMessage?: string
}): JSX.Element {
  const now = useNow()
  const timeFormat = useSetting('timeFormat')
  const labelId = useId()
  const errorId = useId()
  const addRef = useRef<HTMLDivElement>(null)
  // The time just added takes focus when it first shows; kept here, so a step shown
  // again never pulls focus back to it.
  const [added, setAdded] = useState<string | null>(null)
  const live = useChangeCount(times.length) > 0 // a time added from here on settles in (medform.css)
  const hasEmpty = times.some((entry) => entry.value === null)
  const listError = errorMessage && !hasEmpty ? errorMessage : undefined

  function add() {
    const entry = newTimeEntry(
      nextRoundHour(
        now,
        deviceTimeZone(),
        times.map((time) => time.value),
      ),
    )
    setAdded(entry.id)
    onChange([...times, entry])
  }

  function remove(id: string) {
    onChange(times.filter((entry) => entry.id !== id))
    // The field and its button go: focus goes on to Add a time, which stays.
    addRef.current?.querySelector('button')?.focus()
  }

  function onBlur(event: FocusEvent<HTMLDivElement>) {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
    const tidy = tidyTimes(times)
    if (!sameEntries(tidy, times)) onChange(tidy)
  }

  return (
    <div
      role="group"
      className="field"
      aria-labelledby={labelId}
      aria-describedby={listError ? errorId : undefined}
      data-invalid={listError ? true : undefined}
      onBlur={onBlur}
    >
      <span id={labelId} className="field-label">
        {copy.meds.times}
      </span>
      {times.length > 0 ? (
        <ul className="medform-times" data-live={live || undefined}>
          {times.map((entry, index) => (
            <li key={entry.id} className="medform-time">
              <TimeInput
                label={copy.meds.time(times.length > 1 ? index + 1 : null)}
                value={entry.value}
                onChange={(value) => onChange(times.map((time) => (time.id === entry.id ? { ...time, value } : time)))}
                hourCycle={hourCycleOf(timeFormat)}
                errorMessage={entry.value === null ? errorMessage : undefined}
                autoFocus={entry.id === added}
              />
              <Button variant="quiet" onPress={() => remove(entry.id)}>
                <span aria-hidden="true">{copy.meds.remove}</span>
                <span className="visually-hidden">
                  {copy.meds.removeTime(entry.value === null ? copy.meds.emptyTime : formatLocalTime(entry.value, timeFormat))}
                </span>
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {listError ? (
        <p id={errorId} className="field-error medform-error">
          <IconAlert />
          {listError}
        </p>
      ) : null}
      <div ref={addRef} className="medform-add">
        <Button variant="secondary" onPress={add}>
          {copy.meds.addTime}
        </Button>
      </div>
    </div>
  )
}
