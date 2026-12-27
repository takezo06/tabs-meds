import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../account/api'
import { copy } from '../copy'
import { db } from '../db/db'
import { makeLinkView, seedAccount } from '../test/account'
import { resetDb } from '../test/db'
import { ToastProvider } from '../ui/Toast'
import { AddPersonScreen } from './AddPerson'

vi.mock('../crypto', async () => (await import('../test/account')).fakeCrypto)
vi.mock('../account/keyring', async () => (await import('../test/account')).fakeKeyring)
vi.mock('../account/api')

const p = copy.people
const show = (hash = '') => {
  history.replaceState(null, '', `/add/mom${hash}`)
  return render(
    <ToastProvider>
      <AddPersonScreen username="mom" />
    </ToastProvider>,
  )
}

beforeEach(async () => {
  await resetDb()
  vi.resetAllMocks()
  vi.mocked(api.listLinks).mockResolvedValue({ ok: false, kind: 'network' })
  vi.mocked(api.searchPerson).mockResolvedValue({ ok: true, data: { accountId: 'account-mom', username: 'mom', publicKey: 'pub:mom' } })
})

describe('Add someone', () => {
  it('offers both directions, saying what a caretaker sees before asking for one', async () => {
    await seedAccount()
    show('#fp-mom')
    expect(await screen.findByRole('button', { name: p.askToCare('mom') })).toBeInTheDocument()
    const body = screen.getByText(p.letBody('mom'))
    const ask = screen.getByRole('button', { name: p.askToBeCaretaker('mom') })
    expect(body.compareDocumentPosition(ask) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('stops everything when the fingerprint does not match', async () => {
    await seedAccount()
    show('#fp-someone-else')
    expect(await screen.findByRole('alert')).toHaveTextContent(p.errors.keyMismatch)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('shows their request to approve instead of asking back', async () => {
    await seedAccount()
    await db.links.put(makeLinkView({ status: 'pending', startedBy: 'them' }))
    show()
    fireEvent.click(await screen.findByRole('button', { name: p.review }))
    expect(await screen.findByRole('dialog')).toHaveTextContent(p.approveCareBody('mom'))
    expect(screen.queryByRole('button', { name: p.askToCare('mom') })).not.toBeInTheDocument()
  })

  it('signed out, keeps the way back through signing in', async () => {
    show('#fp-mom')
    fireEvent.click(await screen.findByRole('button', { name: copy.account.signIn }))
    expect(location.pathname + location.search + location.hash).toBe('/account/signin?add=mom#fp-mom')
  })
})
