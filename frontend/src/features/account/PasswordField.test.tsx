import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { copy } from '../../copy'
import { PasswordField } from './PasswordField'

describe('PasswordField', () => {
  it('hides the password until asked, and ties the hint and error to the input', async () => {
    render(<PasswordField label="Password" hint="hint" errorMessage="too short" value="secret" onChange={() => {}} />)
    const input = screen.getByLabelText('Password')
    expect(input).toHaveAttribute('type', 'password')
    expect(input).toHaveAccessibleDescription('hint too short')
    fireEvent.click(screen.getByRole('button', { name: copy.account.show }))
    expect(input).toHaveAttribute('type', 'text')
  })
})
