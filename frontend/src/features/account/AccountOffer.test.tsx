import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NowProvider } from '../../clock'
import { copy } from '../../copy'
import { getSetting } from '../../data/settings'
import { db } from '../../db/db'
import { seedAccount } from '../../test/account'
import { makeMed, resetDb } from '../../test/db'
import { AccountOffer } from './AccountOffer'

const a = copy.account
// 07:00 in Manila: before the day's 08:00 dose. Earlier days' misses count as reviewed.
const NOW = Date.parse('2026-12-11T07:00:00+08:00')
const renderOffer = () =>
  render(
    <NowProvider value={NOW}>
      <AccountOffer />
    </NowProvider>,
  )
const settle = () => new Promise((resolve) => setTimeout(resolve, 60))
const offer = () => screen.queryByRole('dialog', { name: a.offerTitle })

beforeEach(async () => {
  await resetDb()
  vi.stubEnv('VITE_API_BASE', 'https://api.test')
  await db.settings.put({ key: 'missedReviewedUntil', value: NOW })
})
afterEach(() => vi.unstubAllEnvs())

describe('AccountOffer', () => {
  it('shows once: not again after Not now or a reload', async () => {
    await db.meds.put(makeMed())
    const first = renderOffer()
    expect(await screen.findByRole('dialog', { name: a.offerTitle })).toBeInTheDocument()
    expect(await getSetting('accountOffered')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: a.notNow }))
    await waitFor(() => expect(offer()).not.toBeInTheDocument())
    first.unmount()
    renderOffer()
    await settle()
    expect(offer()).not.toBeInTheDocument()
  })

  it('stays away without a med, when signed in, and without a server', async () => {
    const empty = renderOffer()
    await settle()
    expect(offer()).not.toBeInTheDocument()
    empty.unmount()

    await db.meds.put(makeMed())
    await seedAccount()
    const signedIn = renderOffer()
    await settle()
    expect(offer()).not.toBeInTheDocument()
    signedIn.unmount()

    await db.account.clear()
    vi.stubEnv('VITE_API_BASE', '')
    renderOffer()
    await settle()
    expect(offer()).not.toBeInTheDocument()
    expect(await getSetting('accountOffered')).toBe(false)
  })

  it('waits while a missed dose is to be asked about', async () => {
    await db.settings.put({ key: 'missedReviewedUntil', value: 0 })
    await db.meds.put(makeMed())
    renderOffer()
    await settle()
    expect(offer()).not.toBeInTheDocument()
  })
})
