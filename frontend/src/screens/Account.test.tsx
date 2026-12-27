import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { finishSignUp, prepareSignUp, recoverWith, signInWith, type SignUpDraft } from '../account/session'
import { copy } from '../copy'
import { db } from '../db/db'
import { seedAccount } from '../test/account'
import { makeMed, resetDb } from '../test/db'
import { ToastProvider } from '../ui/Toast'
import { AccountScreen } from './Account'

vi.mock('../crypto', async () => (await import('../test/account')).fakeCrypto)
vi.mock('../account/session', () => ({
  prepareSignUp: vi.fn(),
  finishSignUp: vi.fn(),
  signInWith: vi.fn(),
  recoverWith: vi.fn(),
}))

const a = copy.account
const CODE = 'K7QXM-2RT9V-HN4WC-8YBDE-3PGJZ'
const renderScreen = (mode: 'create' | 'signin' | 'recover') =>
  render(
    <ToastProvider>
      <AccountScreen mode={mode} />
    </ToastProvider>,
  )
const field = (name: string) => screen.getByLabelText(name)
const press = async (name: string) => fireEvent.click(screen.getByRole('button', { name }))

beforeEach(async () => {
  await resetDb()
  vi.resetAllMocks()
  vi.mocked(prepareSignUp).mockResolvedValue({ username: 'ana.reyes', code: CODE } as SignUpDraft)
})

describe('create', () => {
  const toCode = async () => {
    fireEvent.change(field(a.username), { target: { value: 'ana.reyes' } })
    fireEvent.change(field(a.password), { target: { value: 'correct horse' } })
    await press(a.continue)
    await screen.findByRole('heading', { level: 1, name: a.codeTitle })
  }

  it('names each wrong field and focuses the first', async () => {
    renderScreen('create')
    await press(a.continue)
    expect(field(a.username)).toHaveAccessibleDescription(`${a.usernameHint} ${a.errors.usernameShape}`)
    expect(field(a.password)).toHaveAccessibleDescription(`${a.passwordHint} ${a.errors.passwordShort(10)}`)
    expect(field(a.username)).toHaveFocus()
    expect(prepareSignUp).not.toHaveBeenCalled()
  })

  it('sends nothing until the last group is typed right', async () => {
    vi.mocked(finishSignUp).mockResolvedValue({ ok: true })
    renderScreen('create')
    await toCode()
    fireEvent.change(field(a.confirmLast), { target: { value: '8YBDE' } })
    await press(a.finish)
    expect(screen.getByText(a.confirmWrong)).toBeInTheDocument()
    expect(finishSignUp).not.toHaveBeenCalled()

    fireEvent.change(field(a.confirmLast), { target: { value: '3pgjz' } })
    await press(a.finish)
    expect(finishSignUp).toHaveBeenCalledOnce()
  })

  it.each(['offline', 'busy', 'failed'] as const)('shows the %s line and keeps what was typed', async (reason) => {
    vi.mocked(finishSignUp).mockResolvedValue({ ok: false, reason })
    renderScreen('create')
    await toCode()
    fireEvent.change(field(a.confirmLast), { target: { value: '3PGJZ' } })
    await press(a.finish)
    expect(await screen.findByText(a.errors[reason])).toBeInTheDocument()
    expect(field(a.confirmLast)).toHaveValue('3PGJZ')
  })

  it('goes back to the username when it is taken', async () => {
    vi.mocked(finishSignUp).mockResolvedValue({ ok: false, reason: 'taken' })
    renderScreen('create')
    await toCode()
    fireEvent.change(field(a.confirmLast), { target: { value: '3PGJZ' } })
    await press(a.finish)
    expect(await screen.findByText(a.errors.taken)).toBeInTheDocument()
    expect(field(a.username)).toHaveValue('ana.reyes')
    expect(field(a.password)).toHaveValue('correct horse')
  })
})

describe('sign in', () => {
  it.each(['wrong', 'offline', 'busy', 'failed'] as const)('shows the %s line', async (reason) => {
    vi.mocked(signInWith).mockResolvedValue({ ok: false, reason })
    renderScreen('signin')
    fireEvent.change(field(a.username), { target: { value: 'ana.reyes' } })
    fireEvent.change(field(a.password), { target: { value: 'correct horse' } })
    await press(a.signIn)
    expect(await screen.findByText(a.errors[reason])).toBeInTheDocument()
    expect(field(a.username)).toHaveValue('ana.reyes')
    expect(field(a.password)).toHaveValue(reason === 'wrong' ? '' : 'correct horse')
  })

  it('says the meds stay, and offers the username of a signed-out device', async () => {
    await db.meds.put(makeMed())
    await seedAccount({ state: 'signedOut' })
    renderScreen('signin')
    expect(await screen.findByText(a.joinNote)).toBeInTheDocument()
    await vi.waitFor(() => expect(field(a.username)).toHaveValue('ana.reyes'))
  })
})

describe('recover', () => {
  it('has its own line for a wrong code, and keeps everything', async () => {
    vi.mocked(recoverWith).mockResolvedValue({ ok: false, reason: 'wrong' })
    renderScreen('recover')
    fireEvent.change(field(a.username), { target: { value: 'ana.reyes' } })
    fireEvent.change(field(a.code), { target: { value: CODE } })
    fireEvent.change(field(a.newPassword), { target: { value: 'battery staple' } })
    await press(a.recover)
    expect(await screen.findByText(a.errors.wrongCode)).toBeInTheDocument()
    expect(field(a.code)).toHaveValue(CODE)
    expect(field(a.newPassword)).toHaveValue('battery staple')
  })
})
