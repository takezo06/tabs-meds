import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deleteMyAccount, replaceRecoveryCode, signOut } from '../../account/session'
import { NowProvider } from '../../clock'
import { copy } from '../../copy'
import { seedAccount } from '../../test/account'
import { resetDb } from '../../test/db'
import { ToastProvider } from '../../ui/Toast'
import { AccountSetting } from './AccountSetting'

vi.mock('../../account/session', () => ({
  changePassword: vi.fn(),
  deleteMyAccount: vi.fn(),
  replaceRecoveryCode: vi.fn(),
  signOut: vi.fn(),
}))

const a = copy.account
const NOW = Date.parse('2026-12-11T09:00:00+08:00')
const renderSetting = () =>
  render(
    <NowProvider value={NOW}>
      <ToastProvider>
        <AccountSetting />
      </ToastProvider>
    </NowProvider>,
  )
const press = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }))

beforeEach(async () => {
  await resetDb()
  vi.resetAllMocks()
})

describe('AccountSetting', () => {
  it('offers both ways in when there is no account', async () => {
    renderSetting()
    expect(await screen.findByRole('button', { name: a.create })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: a.haveOne })).toBeInTheDocument()
  })

  it('shows the last backup and signs out', async () => {
    await seedAccount({ lastSyncAt: NOW - 5 * 60_000 })
    renderSetting()
    // The time never splits: Testing Library reads its no-break space as a plain one.
    expect(await screen.findByText(a.backedUp(copy.format.minutesAgo(5)).replace(/\s+/g, ' '))).toBeInTheDocument()
    await press(a.signOut)
    expect(signOut).toHaveBeenCalled()
  })

  it('says when the server signed this device out', async () => {
    await seedAccount({ state: 'signedOut' })
    renderSetting()
    expect(await screen.findByText(a.signedOutLine)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: a.signInAgain })).toBeInTheDocument()
  })

  it('asks for a reload when a newer app wrote a piece', async () => {
    await seedAccount({ state: 'updateNeeded' })
    renderSetting()
    expect(await screen.findByText(a.updateNeeded)).toBeInTheDocument()
  })

  it('deletes only after the exact username, and keeps the sheet on a failure', async () => {
    await seedAccount()
    vi.mocked(deleteMyAccount).mockResolvedValue({ ok: false, reason: 'offline' })
    renderSetting()
    await press(a.deleteAccount)
    const field = await screen.findByRole('textbox', { name: a.deleteConfirm('ana.reyes') })
    // The sheet's button has the same words as the one that opened it, which is now inert.
    fireEvent.change(field, { target: { value: 'Ana.Reyes' } })
    await press(a.deletePermanently)
    expect(screen.getByText(a.deleteMismatch)).toBeInTheDocument()
    expect(deleteMyAccount).not.toHaveBeenCalled()

    fireEvent.change(field, { target: { value: 'ana.reyes' } })
    await press(a.deletePermanently)
    expect(await screen.findByText(a.errors.offline)).toBeInTheDocument()
    expect(field).toHaveValue('ana.reyes')
  })

  it('shows a new recovery code once it is live', async () => {
    await seedAccount()
    vi.mocked(replaceRecoveryCode).mockResolvedValue({ ok: true, code: 'K7QXM-2RT9V-HN4WC-8YBDE-3PGJZ' })
    renderSetting()
    await press(a.newCode)
    await press(a.newCodeMake)
    expect(await screen.findByText('3PGJZ')).toBeInTheDocument()
    await press(a.newCodeSaved)
    await waitFor(() => expect(screen.queryByText('3PGJZ')).not.toBeInTheDocument())
  })
})
