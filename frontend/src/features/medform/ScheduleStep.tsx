import { useState, type JSX } from 'react'
import { Checkbox, CheckboxGroup, FieldError, Label } from 'react-aria-components'
import { deviceTimeZone, useNow } from '../../clock'
import { copy } from '../../copy'
import { useSetting } from '../../data/settings'
import { todayDate } from '../../domain/doses'
import type { Schedule } from '../../domain/types'
import { Button } from '../../ui/Button'
import { ChoiceGroup, type Choice } from '../../ui/ChoiceGroup'
import { CheckMark } from '../../ui/CheckMark'
import { IconAlert } from '../../ui/icons'
import { TimeInput } from '../../ui/TimeInput'
import { useChangeCount } from '../../ui/useChangeCount'
import { DateInputField } from './DateInputField'
import { type MedDraft } from './draft'
import { MedTextField } from './NameStep'
import { Stepper } from './Stepper'
import { TimesField } from './TimesField'
import type { MedErrors } from './validate'
import './medform.css'
import { hourCycleOf } from '../../text/format'

type Kind = Schedule['kind']

const KIND_CHOICES: readonly Choice<Kind>[] = [
  { value: 'daily', label: copy.meds.kinds.daily },
  { value: 'weekdays', label: copy.meds.kinds.weekdays, description: copy.meds.kindHints.weekdays },
  { value: 'interval', label: copy.meds.kinds.interval, description: copy.meds.kindHints.interval },
  { value: 'asNeeded', label: copy.meds.kinds.asNeeded, description: copy.meds.kindHints.asNeeded },
]

/** Weekday numbers (0 = Sunday, as stored) in the order the app shows them: Monday first. */
const MONDAY_FIRST = [1, 2, 3, 4, 5, 6, 0] as const

/**
 * Step 2, "When?": how often, then what that needs (days, times, every how many
 * hours), an optional note on when to take it, the start date (today unless changed)
 * and an optional last day.
 */
export function ScheduleStep({
  draft,
  onChange,
  errors,
}: {
  draft: MedDraft
  onChange: (change: Partial<MedDraft>) => void
  errors: MedErrors
}): JSX.Element {
  const now = useNow()
  const timeFormat = useSetting('timeFormat')
  const today = todayDate(now, deviceTimeZone())
  // Focus goes to a field just opened (start date), never to one shown again with the step.
  const [opened, setOpened] = useState(false)
  // Once a choice here has changed which fields show, a field that appears settles in (medform.css).
  const live = useChangeCount(`${draft.kind}|${draft.stopOnDate}|${draft.startShown}`) > 0

  return (
    <div className="medform-fields" data-live={live || undefined}>
      <ChoiceGroup
        label={copy.meds.howOften}
        value={draft.kind}
        onChange={(kind) => onChange({ kind })}
        options={KIND_CHOICES}
      />

      {draft.kind === 'weekdays' ? (
        <WeekdaysField days={draft.days} onChange={(days) => onChange({ days })} errorMessage={errors.schedule} />
      ) : null}
      {draft.kind === 'daily' || draft.kind === 'weekdays' ? (
        <TimesField times={draft.times} onChange={(times) => onChange({ times })} errorMessage={errors.times} />
      ) : null}
      {draft.kind === 'interval' ? (
        <>
          <Stepper
            label={copy.meds.everyHours}
            valueText={copy.meds.hours(draft.everyHours)}
            lessLabel={copy.meds.fewerHours}
            moreLabel={copy.meds.moreHours}
            onLess={() => onChange({ everyHours: Math.max(1, draft.everyHours - 1) })}
            onMore={() => onChange({ everyHours: Math.min(24, draft.everyHours + 1) })}
            errorMessage={errors.schedule}
          />
          <TimeInput
            label={copy.meds.firstDose}
            value={draft.startTime}
            onChange={(startTime) => onChange({ startTime })}
            hourCycle={hourCycleOf(timeFormat)}
            errorMessage={errors.times}
          />
        </>
      ) : null}

      <MedTextField
        label={copy.meds.note}
        description={copy.meds.noteHint}
        name="note"
        value={draft.note}
        onChange={(note) => onChange({ note })}
        errorMessage={errors.note}
      />

      {draft.startShown ? (
        <DateInputField
          label={copy.meds.startDate}
          initial={draft.startDate}
          placeholder={today}
          onChange={(startDate) => onChange({ startDate })}
          errorMessage={errors.startDate}
          autoFocus={opened}
        />
      ) : (
        <p className="medform-start">
          <span>{copy.meds.startsToday}</span>
          <span aria-hidden="true">{copy.meds.separator}</span>
          <Button
            variant="quiet"
            onPress={() => {
              setOpened(true)
              onChange({ startShown: true })
            }}
          >
            <span aria-hidden="true">{copy.meds.change}</span>
            <span className="visually-hidden">{copy.meds.changeStart}</span>
          </Button>
        </p>
      )}

      <Checkbox
        className="choice medform-check"
        isSelected={draft.stopOnDate}
        onChange={(stopOnDate) => onChange({ stopOnDate })}
      >
        {({ isSelected }) => (
          <>
            <CheckMark isSelected={isSelected} className="medform-check-mark" />
            <span className="choice-label">{copy.meds.stopOnDate}</span>
          </>
        )}
      </Checkbox>
      {draft.stopOnDate ? (
        <DateInputField
          label={copy.meds.endDate}
          description={copy.meds.endDateHint}
          initial={draft.endDate}
          placeholder={draft.startDate ?? today}
          onChange={(endDate) => onChange({ endDate })}
          errorMessage={errors.endDate}
        />
      ) : null}
    </div>
  )
}

/**
 * Which days: seven checkboxes, Monday first, each showing its short name with the
 * full name for screen readers. A checked day shows a check and a heavier edge.
 */
function WeekdaysField({
  days,
  onChange,
  errorMessage,
}: {
  days: number[]
  onChange: (days: number[]) => void
  errorMessage?: string
}): JSX.Element {
  return (
    <CheckboxGroup
      className="field"
      value={days.map(String)}
      onChange={(chosen) => onChange(chosen.map(Number))}
      isInvalid={Boolean(errorMessage)}
      validationBehavior="aria"
    >
      <Label className="field-label">{copy.meds.days}</Label>
      <div className="medform-days">
        {MONDAY_FIRST.map((day) => (
          <Checkbox key={day} value={String(day)} aria-label={copy.format.weekdays[day]} className="choice medform-day">
            {({ isSelected }) => (
              <>
                <CheckMark isSelected={isSelected} className="medform-check-mark" />
                <span className="choice-label">{copy.format.weekdaysShort[day]}</span>
              </>
            )}
          </Checkbox>
        ))}
      </div>
      <FieldError className="field-error">
        <IconAlert />
        {errorMessage}
      </FieldError>
    </CheckboxGroup>
  )
}
