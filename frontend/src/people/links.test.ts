import type { LinkView } from '@tabs-meds/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../account/api'
import { db } from '../db/db'
import { fakeCrypto, makeLinkView, seedAccount, textOf } from '../test/account'
import { resetDb } from '../test/db'
import { acceptRequest, askToCareFor, endLink, findPerson, refreshLinks } from './links'

vi.mock('../crypto', async () => (await import('../test/account')).fakeCrypto)
vi.mock('../account/keyring', async () => (await import('../test/account')).fakeKeyring)
vi.mock('../account/api')

const caretaker = (name: string, over: Partial<LinkView> = {}) =>
  makeLinkView({ linkId: `link-${name}`, role: 'caretaker', accountId: `account-${name}`, username: name, publicKey: `pub:${name}`, ...over })

const listed = (...links: LinkView[]) => vi.mocked(api.listLinks).mockResolvedValue({ ok: true, data: { links } })

beforeEach(async () => {
  await resetDb()
  vi.resetAllMocks()
  await seedAccount()
})

describe('refreshLinks', () => {
  it('stores the list and pins the first key only', async () => {
    listed(caretaker('ben'))
    await refreshLinks()
    listed(caretaker('ben', { publicKey: 'pub:other' }))
    await refreshLinks()
    expect((await db.links.get('link-ben'))?.publicKey).toBe('pub:other')
    expect((await db.contacts.get('account-ben'))?.publicKey).toBe('pub:ben')
    const link = (await db.links.get('link-ben'))!
    expect(await acceptRequest(link)).toEqual({ ok: false, reason: 'keyMismatch' })
    expect(api.acceptLink).not.toHaveBeenCalled()
  })
})

describe('removing a caretaker', () => {
  it('sends the other two exactly one grant each, sealed to the pinned keys', async () => {
    listed(caretaker('ben'), caretaker('cara'), caretaker('dan', { status: 'pending' }))
    await refreshLinks()
    // The server now lists another key for cara: the grant still goes to the pinned one.
    await db.links.update('link-cara', { publicKey: 'pub:impostor' })
    vi.mocked(api.removeCaretaker).mockResolvedValue({ ok: true, data: null })
    expect(await endLink((await db.links.get('link-ben'))!)).toEqual({ ok: true })

    const [, linkId, body] = vi.mocked(api.removeCaretaker).mock.calls[0]
    expect(linkId).toBe('link-ben')
    expect(body.keyringVersion).toBe(1)
    expect(body.grants.map((grant) => grant.linkId).sort()).toEqual(['link-cara', 'link-dan'])
    for (const name of ['cara', 'dan']) {
      const grant = body.grants.find((one) => one.linkId === `link-${name}`)!
      const key = await fakeCrypto.linkKey('priv:ana', `pub:${name}`)
      await expect(fakeCrypto.open(key, fakeCrypto.contexts.grant('account-ana', `account-${name}`), grant.sealedKeyring)).resolves.toBeTruthy()
    }
    expect(JSON.parse(textOf(body.sealedKeyring)).current).toBe(2)
    expect((await db.account.get('me'))?.keyring.current).toBe(2)
    expect((await db.account.get('me'))?.keyringVersion).toBe(2)
    expect(await db.links.get('link-ben')).toBeUndefined()
  })

  it('builds again once after a conflict, and keeps the old key when it cannot connect', async () => {
    listed(caretaker('ben'))
    await refreshLinks()
    vi.mocked(api.removeCaretaker)
      .mockResolvedValueOnce({ ok: false, kind: 'rejected', status: 409, code: 'conflict' })
      .mockResolvedValueOnce({ ok: false, kind: 'network' })
    expect(await endLink((await db.links.get('link-ben'))!)).toEqual({ ok: false, reason: 'offline' })
    expect(api.removeCaretaker).toHaveBeenCalledTimes(2)
    expect((await db.account.get('me'))?.keyring.current).toBe(1)
  })
})

describe('asking', () => {
  const mom = { accountId: 'account-mom', username: 'mom', publicKey: 'pub:mom' }

  it('is fine when they asked for the same thing first: their request is there to approve', async () => {
    vi.mocked(api.createLink).mockResolvedValue({ ok: false, kind: 'rejected', status: 409, code: 'already_linked' })
    listed(makeLinkView({ status: 'pending', startedBy: 'them' }))
    expect(await askToCareFor(mom)).toEqual({ ok: true })
  })

  it('refuses a link that comes back with another key than the one checked, and keeps the checked one', async () => {
    vi.mocked(api.createLink).mockResolvedValue({ ok: true, data: makeLinkView({ status: 'pending', publicKey: 'pub:evil' }) })
    expect(await askToCareFor(mom)).toEqual({ ok: false, reason: 'keyMismatch' })
    expect((await db.contacts.get('account-mom'))?.publicKey).toBe('pub:mom')
  })

  it('stops at a fingerprint that does not match', async () => {
    vi.mocked(api.searchPerson).mockResolvedValue({ ok: true, data: mom })
    expect(await findPerson('mom', 'fp-someone')).toEqual({ ok: false, reason: 'keyMismatch' })
    expect((await findPerson('mom', 'fp-mom')).ok).toBe(true)
  })
})
