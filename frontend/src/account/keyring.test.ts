// @vitest-environment node
import type { Vault } from '@tabs-meds/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { contexts, epochOf, newIdentity, newSecret, OpenError, seal } from '../crypto'
import { makeAccountRow, seedAccount } from '../test/account'
import { resetDb } from '../test/db'
import { getVault } from './api'
import { grantFor, MissingKeyError, newKeyring, nextKeyring, openGrant, openPiece, refreshKeyring, sealPiece } from './keyring'
import { clearAccount, getAccount, patchAccount, type AccountRow, type Keyring } from './store'

vi.mock('./api', () => ({ getVault: vi.fn() }))

const realAccount = async (accountId: string): Promise<AccountRow> =>
  makeAccountRow({ accountId, accountKey: newSecret(), keyring: newKeyring(), ...(await newIdentity()) })

describe('keyrings', () => {
  it('start at epoch 1, and the next one keeps every earlier key', () => {
    const first = newKeyring()
    expect(first).toEqual({ v: 1, current: 1, keys: { '1': expect.stringMatching(/^[\w-]{43}$/) } })
    const second = nextKeyring(first)
    expect(second).toEqual({ v: 1, current: 2, keys: { '1': first.keys['1'], '2': expect.stringMatching(/^[\w-]{43}$/) } })
    expect(second.keys['2']).not.toBe(first.keys['1'])
    expect(Object.keys(first.keys)).toEqual(['1'])
  })
})

describe('pieces', () => {
  const account = makeAccountRow({ keyring: newKeyring() })
  const piece = async (from = account) => ({ id: 'meds', version: 4, sealed: await sealPiece(from, 'meds', 4, '{"v":1}'), updatedAt: 0 })

  it('open with the current key, and still open after the key changed', async () => {
    const old = await piece()
    const keyring = nextKeyring(account.keyring)
    const fresh = await piece({ ...account, keyring })
    expect([epochOf(old.sealed), epochOf(fresh.sealed)]).toEqual([1, 2])
    expect(await openPiece(account.accountId, keyring, old)).toBe('{"v":1}')
    expect(await openPiece(account.accountId, keyring, fresh)).toBe('{"v":1}')
  })

  it('say when the key is missing, apart from a damaged piece', async () => {
    const fresh = await piece({ ...account, keyring: nextKeyring(account.keyring) })
    await expect(openPiece(account.accountId, account.keyring, fresh)).rejects.toThrow(MissingKeyError)
    await expect(openPiece(account.accountId, account.keyring, { ...fresh, sealed: 'x' })).rejects.toThrow(OpenError)
  })

  it('do not open as another version, another piece or from another person', async () => {
    const old = await piece()
    await expect(openPiece(account.accountId, account.keyring, { ...old, version: 5 })).rejects.toThrow(OpenError)
    await expect(openPiece(account.accountId, account.keyring, { ...old, id: 'day-2026-12-26' })).rejects.toThrow(OpenError)
    await expect(openPiece('account-ben', account.keyring, old)).rejects.toThrow(OpenError)
  })
})

describe('grants', () => {
  it('open for the caretaker only, and only the right way round', async () => {
    const [ana, ben, eve] = await Promise.all(['ana', 'ben', 'eve'].map(realAccount))
    const sealedKeyring = await grantFor(ana, ben)
    const fromAna = { accountId: 'ana', publicKey: ana.publicKey, sealedKeyring }
    expect(await openGrant(ben, fromAna)).toEqual(ana.keyring)
    await expect(openGrant(eve, fromAna)).rejects.toThrow(OpenError)
    await expect(openGrant({ ...eve, accountId: 'ben' }, fromAna)).rejects.toThrow(OpenError)
    await expect(openGrant({ ...ben, accountId: 'ana' }, { ...fromAna, accountId: 'ben' })).rejects.toThrow(OpenError)
  })

  it('carry the keyring they are given, for a change of key', async () => {
    const [ana, ben] = await Promise.all(['ana', 'ben'].map(realAccount))
    const next = nextKeyring(ana.keyring)
    expect(await openGrant(ben, { ...ana, sealedKeyring: await grantFor(ana, ben, next) })).toEqual(next)
  })

  it('refuse a keyring that is not one', async () => {
    const [ana, ben] = await Promise.all(['ana', 'ben'].map(realAccount))
    const key = newSecret()
    const wrong = [
      null,
      { v: 2, current: 1, keys: { '1': key } },
      { v: 1, current: 2, keys: { '1': key } },
      { v: 1, current: 1, keys: { '1': 'short' } },
    ]
    for (const value of wrong) {
      const sealedKeyring = await grantFor(ana, ben, value as unknown as Keyring)
      await expect(openGrant(ben, { ...ana, sealedKeyring })).rejects.toThrow(OpenError)
    }
  })
})

describe('refreshKeyring', () => {
  const accountKey = newSecret()
  const stored = newKeyring()
  const newer = nextKeyring(stored)

  const vault = async (keyring: Keyring, keyringVersion: number, key = accountKey): Promise<Vault> => ({
    accountId: 'account-ana',
    username: 'ana.reyes',
    publicKey: '',
    wrappedKey: '',
    sealedPrivateKey: '',
    sealedKeyring: await seal(key, contexts.keyring('ana.reyes'), JSON.stringify(keyring)),
    keyringVersion,
  })

  beforeEach(async () => {
    await resetDb()
    vi.mocked(getVault).mockReset()
    await seedAccount({ accountKey, keyring: stored, keyringVersion: 2 })
  })

  it('stores the newer keyring and its version, and keeps the rest of the row', async () => {
    vi.mocked(getVault).mockImplementation(async () => {
      await patchAccount({ cursor: 'moved' }) // a sync in another tab, while the request runs
      return { ok: true, data: await vault(newer, 3) }
    })
    const row = await refreshKeyring()
    expect(row).toMatchObject({ keyring: newer, keyringVersion: 3, cursor: 'moved', state: 'ok' })
    expect(await getAccount()).toEqual(row)
    expect(getVault).toHaveBeenCalledWith('token-ana')
  })

  it('never goes back to an older keyring', async () => {
    vi.mocked(getVault).mockResolvedValue({ ok: true, data: await vault(newer, 1) })
    expect(await refreshKeyring()).toMatchObject({ keyring: stored, keyringVersion: 2 })
    expect(await getAccount()).toMatchObject({ keyring: stored, keyringVersion: 2 })
  })

  it('refuses an older key under a newer version: a removed caretaker still holds it', async () => {
    const next = nextKeyring(stored)
    await patchAccount({ keyring: next, keyringVersion: 3 })
    vi.mocked(getVault).mockResolvedValue({ ok: true, data: await vault(stored, 4) })
    expect(await refreshKeyring()).toMatchObject({ keyring: next, keyringVersion: 3 })
  })

  it('marks the account signed out on 401', async () => {
    vi.mocked(getVault).mockResolvedValue({ ok: false, kind: 'gone', status: 401 })
    expect(await refreshKeyring()).toBeNull()
    expect(await getAccount()).toMatchObject({ state: 'signedOut', keyring: stored })
  })

  it('changes nothing when offline, or when the keyring does not open', async () => {
    const before = await getAccount()
    vi.mocked(getVault).mockResolvedValue({ ok: false, kind: 'network' })
    expect(await refreshKeyring()).toBeNull()
    vi.mocked(getVault).mockResolvedValue({ ok: true, data: await vault(newer, 3, newSecret()) })
    expect(await refreshKeyring()).toBeNull()
    expect(await getAccount()).toEqual(before)
  })

  it('does not bring back an account signed out meanwhile, or touch another session', async () => {
    const data = await vault(newer, 3)
    vi.mocked(getVault).mockImplementation(async () => {
      await clearAccount()
      return { ok: true, data }
    })
    expect(await refreshKeyring()).toBeNull()
    expect(await getAccount()).toBeUndefined()

    await seedAccount({ accountKey, keyring: stored })
    vi.mocked(getVault).mockImplementation(async () => {
      await patchAccount({ token: 'token-new' })
      return { ok: false, kind: 'gone', status: 401 }
    })
    expect(await refreshKeyring()).toBeNull()
    expect(await getAccount()).toMatchObject({ token: 'token-new', state: 'ok' })
  })

  it('does nothing without an account', async () => {
    await clearAccount()
    expect(await refreshKeyring()).toBeNull()
    expect(getVault).not.toHaveBeenCalled()
  })
})
