import type { SessionResponse } from '@tabs-meds/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getSetting } from '../data/settings'
import { db } from '../db/db'
import { seedAccount } from '../test/account'
import { makeMed, resetDb } from '../test/db'
import * as api from './api'
import {
  changePassword,
  deleteMyAccount,
  finishSignUp,
  prepareSignUp,
  recoverWith,
  signInWith,
  signOut,
  type SignUpDraft,
} from './session'

vi.mock('../crypto', async () => (await import('../test/account')).fakeCrypto)
vi.mock('./keyring', async () => (await import('../test/account')).fakeKeyring)
vi.mock('./tick', () => ({ runAccountTick: vi.fn(async () => {}) }))
vi.mock('./api', () => ({
  createAccount: vi.fn(),
  signIn: vi.fn(),
  recover: vi.fn(),
  setPassword: vi.fn(),
  setRecovery: vi.fn(),
  endSession: vi.fn(),
  deleteAccount: vi.fn(),
}))

const NOW = 1_000
const offline = { ok: false, kind: 'network' } as const
const ok = <T>(data: T) => ({ ok: true as const, data })
const taken = { ok: false, kind: 'rejected', status: 409, code: 'username_taken' } as const
const wrong = { ok: false, kind: 'gone', status: 401, code: 'wrong_credentials' } as const

/** The server's answer for an account made from `draft`. */
const session = (draft: SignUpDraft, accountId = 'account-ana', recovery = false): SessionResponse => ({
  token: 'token-new',
  vault: {
    accountId,
    username: draft.username,
    publicKey: draft.request.publicKey,
    wrappedKey: recovery ? draft.request.recoveryWrappedKey : draft.request.wrappedKey,
    sealedPrivateKey: draft.request.sealedPrivateKey,
    sealedKeyring: draft.request.sealedKeyring,
    keyringVersion: 1,
  },
})

const seedBases = async () => {
  await db.syncPieces.put({ id: 'meds', version: 2, base: '{}' })
  await db.contacts.put({ accountId: 'account-mom', publicKey: 'pub:mom' })
}

beforeEach(async () => {
  await resetDb()
  vi.resetAllMocks()
})

describe('sign up', () => {
  it('sends nothing until finishSignUp', async () => {
    const draft = await prepareSignUp('@Ana.Reyes', 'correct horse')
    expect(draft.username).toBe('ana.reyes')
    expect(api.createAccount).not.toHaveBeenCalled()
    expect(await db.account.count()).toBe(0)

    vi.mocked(api.createAccount).mockResolvedValue(ok(session(draft)))
    expect(await finishSignUp(draft, NOW)).toEqual({ ok: true })
    expect(await db.account.get('me')).toMatchObject({
      username: 'ana.reyes',
      token: 'token-new',
      cursor: '',
      deviceLinked: null,
      alertsSent: null,
    })
  })

  it('signs in when the answer to the creation was lost', async () => {
    const draft = await prepareSignUp('ana.reyes', 'correct horse')
    vi.mocked(api.createAccount).mockResolvedValue(taken)
    vi.mocked(api.signIn).mockResolvedValue(ok(session(draft)))
    expect(await finishSignUp(draft, NOW)).toEqual({ ok: true })
    expect(await db.account.count()).toBe(1)
  })

  it('says taken for someone else, and for an older account with the same password', async () => {
    const draft = await prepareSignUp('ana.reyes', 'correct horse')
    vi.mocked(api.createAccount).mockResolvedValue(taken)
    vi.mocked(api.signIn).mockResolvedValue(wrong)
    expect(await finishSignUp(draft, NOW)).toEqual({ ok: false, reason: 'taken' })

    const older = session(draft)
    older.vault.publicKey = 'pub:older'
    vi.mocked(api.signIn).mockResolvedValue(ok(older))
    vi.mocked(api.endSession).mockResolvedValue(ok(null))
    expect(await finishSignUp(draft, NOW)).toEqual({ ok: false, reason: 'taken' })
    expect(api.endSession).toHaveBeenCalledWith('token-new')
    expect(await db.account.count()).toBe(0)
  })
})

describe('sign in', () => {
  it.each([
    [offline, 'offline'],
    [wrong, 'wrong'],
    [{ ok: false, kind: 'retry', status: 429 }, 'busy'],
    [{ ok: false, kind: 'retry', status: 500 }, 'failed'],
  ] as const)('reports %o as %s', async (result, reason) => {
    vi.mocked(api.signIn).mockResolvedValue(result)
    expect(await signInWith('ana.reyes', 'correct horse', NOW)).toEqual({ ok: false, reason })
  })

  it('clears the bases of another account and keeps those of the same one', async () => {
    const draft = await prepareSignUp('ana.reyes', 'correct horse')
    await seedAccount({ state: 'signedOut' })
    await seedBases()
    vi.mocked(api.signIn).mockResolvedValue(ok(session(draft)))
    expect(await signInWith('ana.reyes', 'correct horse', NOW)).toEqual({ ok: true })
    expect(await db.syncPieces.count()).toBe(1)
    expect(await db.contacts.count()).toBe(1)

    vi.mocked(api.signIn).mockResolvedValue(ok(session(draft, 'account-other')))
    await signInWith('ana.reyes', 'correct horse', NOW)
    expect(await db.syncPieces.count()).toBe(0)
    expect(await db.contacts.count()).toBe(0)
  })
})

describe('recover', () => {
  it('refuses a public key that is not the one of my private key', async () => {
    const draft = await prepareSignUp('ana.reyes', 'correct horse')
    const answer = session(draft)
    vi.mocked(api.signIn).mockResolvedValue(ok({ ...answer, vault: { ...answer.vault, publicKey: 'pub:server' } }))
    expect(await signInWith('ana.reyes', 'correct horse', NOW)).toEqual({ ok: false, reason: 'failed' })
    expect(await db.account.count()).toBe(0)
  })

  it('stays signed in when the new password does not save', async () => {
    const draft = await prepareSignUp('ana.reyes', 'correct horse')
    vi.mocked(api.recover).mockResolvedValue(ok(session(draft, 'account-ana', true)))
    vi.mocked(api.setPassword).mockResolvedValue(offline)
    expect(await recoverWith('ana.reyes', draft.code, 'battery staple', NOW)).toEqual({ ok: true, passwordSet: false })
    expect(await db.account.count()).toBe(1)

    vi.mocked(api.setPassword).mockResolvedValue(ok(null))
    expect(await recoverWith('ana.reyes', draft.code, 'battery staple', NOW)).toEqual({ ok: true })
  })
})

describe('leaving', () => {
  it('signs out offline: keeps the meds and the session to end', async () => {
    await seedAccount()
    await seedBases()
    await db.meds.put(makeMed())
    vi.mocked(api.endSession).mockResolvedValue(offline)
    await signOut()
    expect(await db.account.count()).toBe(0)
    expect(await db.syncPieces.count()).toBe(0)
    expect(await db.meds.count()).toBe(1)
    expect(await getSetting('sessionToEnd')).toBe('token-ana')
  })

  it('forgets the session to end once the server has ended it', async () => {
    await seedAccount()
    vi.mocked(api.endSession).mockResolvedValue(ok(null))
    await signOut()
    expect(await getSetting('sessionToEnd')).toBeNull()
  })

  it('marks an ended session signed out', async () => {
    await seedAccount()
    vi.mocked(api.setPassword).mockResolvedValue({ ok: false, kind: 'gone', status: 401 })
    expect(await changePassword('battery staple')).toEqual({ ok: false, reason: 'failed' })
    expect((await db.account.get('me'))?.state).toBe('signedOut')
  })

  it('deletes the account and keeps the meds', async () => {
    await seedAccount()
    await db.meds.put(makeMed())
    vi.mocked(api.deleteAccount).mockResolvedValue(offline)
    expect(await deleteMyAccount()).toEqual({ ok: false, reason: 'offline' })
    expect(await db.account.count()).toBe(1)

    vi.mocked(api.deleteAccount).mockResolvedValue(ok(null))
    expect(await deleteMyAccount()).toEqual({ ok: true })
    expect(await db.account.count()).toBe(0)
    expect(await db.meds.count()).toBe(1)
  })
})
