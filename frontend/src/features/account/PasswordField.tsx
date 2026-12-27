import { useState, type JSX, type Ref } from 'react'
import { FieldError, Input, Label, Text, TextField } from 'react-aria-components'
import { copy } from '../../copy'
import { Button } from '../../ui/Button'
import { IconAlert } from '../../ui/icons'
import './account.css'

interface FieldProps {
  label: string
  value: string
  onChange: (value: string) => void
  hint?: string
  errorMessage?: string
  inputRef?: Ref<HTMLInputElement>
  autoComplete?: string
  autoCapitalize?: 'none' | 'characters'
  type?: 'text' | 'password'
}

/**
 * A one-line field of the account screens: the rule stands under the label before anyone breaks it,
 * the error in words is tied to the input, and nothing is autocorrected (names, codes, passwords).
 */
export function AccountField({
  label,
  value,
  onChange,
  hint,
  errorMessage,
  inputRef,
  autoComplete = 'off',
  autoCapitalize = 'none',
  type = 'text',
}: FieldProps): JSX.Element {
  return (
    <TextField className="field" value={value} onChange={onChange} isInvalid={Boolean(errorMessage)} validationBehavior="aria">
      <Label className="field-label">{label}</Label>
      {hint === undefined ? null : (
        <Text slot="description" className="field-description">
          {hint}
        </Text>
      )}
      <Input
        ref={inputRef}
        type={type}
        className="account-input"
        autoComplete={autoComplete}
        autoCapitalize={autoCapitalize}
        autoCorrect="off"
        spellCheck={false}
      />
      <FieldError className="field-error">
        <IconAlert />
        {errorMessage}
      </FieldError>
    </TextField>
  )
}

/** A password field with its Show button. */
export function PasswordField(props: Omit<FieldProps, 'type' | 'autoCapitalize'>): JSX.Element {
  const [shown, setShown] = useState(false)
  return (
    <div className="account-password">
      <AccountField {...props} type={shown ? 'text' : 'password'} />
      <Button variant="quiet" onPress={() => setShown(!shown)}>
        {shown ? copy.account.hide : copy.account.show}
      </Button>
    </div>
  )
}
