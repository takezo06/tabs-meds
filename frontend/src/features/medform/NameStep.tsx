import type { JSX, Ref } from 'react'
import { FieldError, Input, Label, Text, TextField } from 'react-aria-components'
import { copy } from '../../copy'
import { formatAmount } from '../../domain/format'
import { UNITS, type Unit } from '../../domain/types'
import { ChoiceGroup, type Choice } from '../../ui/ChoiceGroup'
import { IconAlert } from '../../ui/icons'
import { AMOUNT_STEP, MAX_AMOUNT, MIN_AMOUNT, type MedDraft } from './draft'
import { Stepper } from './Stepper'
import type { MedErrors } from './validate'
import './medform.css'

const UNIT_CHOICES: readonly Choice<Unit>[] = UNITS.map((unit) => ({ value: unit, label: copy.meds.units[unit] }))

/** Step 1, "What do you take?": the name, how much each time, and what kind (tablets, ml, ...). */
export function NameStep({
  draft,
  onChange,
  errors,
  nameRef,
}: {
  draft: MedDraft
  onChange: (change: Partial<MedDraft>) => void
  errors: MedErrors
  nameRef?: Ref<HTMLInputElement>
}): JSX.Element {
  return (
    <div className="medform-fields">
      <MedTextField
        label={copy.meds.name}
        description={copy.meds.nameHint}
        name="name"
        value={draft.name}
        onChange={(name) => onChange({ name })}
        errorMessage={errors.name}
        inputRef={nameRef}
        autoCapitalize="words"
      />
      <Stepper
        label={copy.meds.amount}
        valueText={formatAmount(draft.amount, draft.unit)}
        lessLabel={copy.meds.less}
        moreLabel={copy.meds.more}
        onLess={() => onChange({ amount: Math.max(MIN_AMOUNT, draft.amount - AMOUNT_STEP) })}
        onMore={() => onChange({ amount: Math.min(MAX_AMOUNT, draft.amount + AMOUNT_STEP) })}
        errorMessage={errors.amount}
      />
      <ChoiceGroup
        label={copy.meds.unit}
        layout="grid"
        value={draft.unit}
        onChange={(unit) => onChange({ unit })}
        options={UNIT_CHOICES}
        errorMessage={errors.unit}
      />
    </div>
  )
}

/**
 * A one-line text field: a bold label, an optional hint and an error in words, all tied
 * to the input. Typing never sends the text anywhere: med names stay on the phone.
 */
export function MedTextField({
  label,
  description,
  name,
  value,
  onChange,
  errorMessage,
  inputRef,
  autoCapitalize = 'sentences',
}: {
  label: string
  description?: string
  name: string
  value: string
  onChange: (value: string) => void
  errorMessage?: string
  inputRef?: Ref<HTMLInputElement>
  autoCapitalize?: 'words' | 'sentences'
}): JSX.Element {
  return (
    <TextField
      className="field"
      name={name}
      value={value}
      onChange={onChange}
      isInvalid={Boolean(errorMessage)}
      validationBehavior="aria"
    >
      <Label className="field-label">{label}</Label>
      {description ? (
        <Text slot="description" className="field-description">
          {description}
        </Text>
      ) : null}
      <Input
        ref={inputRef}
        className="medform-input"
        autoComplete="off"
        autoCapitalize={autoCapitalize}
        spellCheck={false}
        enterKeyHint="next"
      />
      <FieldError className="field-error">
        <IconAlert />
        {errorMessage}
      </FieldError>
    </TextField>
  )
}
