import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../account/api'
import { NowProvider } from '../clock'
import { copy } from '../copy'
import { db } from '../db/db'
import { fakeCrypto, makeLinkView, seedAccount } from '../test/account'
import { resetDb } from '../test/db'
import { ToastProvider } from '../ui/Toast'
import { PeopleScreen } from './People'

vi.mock('../crypto', async () => (await import('../test/account')).fakeCrypto)
vi.mock('../account/keyring', async () => (await import('../test/account')).fakeKeyring)
vi.mock('../account/api')

const p = copy.people
const show = () =>
  render(
    <ToastProvider>
      <NowProvider value={Date.parse('2026-12-05T14:30:00+08:00')}>
        <PeopleScreen />
      </NowProvider>
    </ToastProvider>,
  )

beforeEach(async () => {
  vi.stubEnv('VITE_API_BASE', 'https://api.test')
  await resetDb()
  vi.resetAllMocks()
  await seedAccount()
  vi.mocked(api.listLinks).mockResolvedValue({ ok: false, kind: 'network' })
  vi.mocked(api.personPieces).mockResolvedValue({ ok: false, kind: 'network' })
})
afterEach(() => vi.unstubAllEnvs())

describe('People', () => {
  it('sends no name while it is typed, and the whole one on Find', async () => {
    vi.mocked(api.searchPerson).mockResolvedValue({ ok: false, kind: 'gone', status: 404 })
    show()
    const field = await screen.findByRole('searchbox', { name: p.search })
    fireEvent.change(field, { target: { value: 'an' } })
    fireEvent.change(field, { target: { value: '@Ana.R' } })
    expect(api.searchPerson).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: p.find }))
    expect(await screen.findByText(p.errors.notFound)).toBeInTheDocument()
    expect(vi.mocked(api.searchPerson).mock.calls.map((call) => call[1])).toEqual(['ana.r'])
  })

  it('states what will be seen before Allow', async () => {
    await db.links.put(makeLinkView({ role: 'caretaker', status: 'pending', startedBy: 'them', username: 'carlo_r' }))
    show()
    fireEvent.click(await screen.findByRole('button', { name: p.review }))
    const dialog = await screen.findByRole('dialog')
    const text = dialog.textContent ?? ''
    for (const line of p.approveList) {
      expect(text.indexOf(line)).toBeGreaterThan(-1)
      expect(text.indexOf(line)).toBeLessThan(text.indexOf(p.allow + p.decline))
    }
  })

  it('has the empty line and the link to share, with a QR code and its fingerprint', async () => {
    const writeText = vi.fn(async () => {})
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    show()
    expect(await screen.findByText(p.empty)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: p.share }))
    expect(await screen.findByRole('img', { name: p.qrName('ana.reyes') })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: p.copyLink }))
    await waitFor(async () =>
      expect(writeText).toHaveBeenCalledWith(`${location.origin}/add/ana.reyes#${await fakeCrypto.fingerprint('pub:ana')}`),
    )
    vi.unstubAllGlobals()
  })
})
