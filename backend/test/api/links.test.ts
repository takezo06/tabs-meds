import { env } from 'cloudflare:test'
import { ACCOUNT_LIMITS } from '@tabs-meds/shared'
import type { ApiError, LinkView } from '@tabs-meds/shared'
import { describe, expect, it } from 'vitest'
import { api, makeAccount, makeLink, sealedFake } from '../helpers/account'

type Account = Awaited<ReturnType<typeof makeAccount>>

// In these tests the epoch of a grant says which keyring version it was made from.
const grantFor = (version: number) => ({ sealedKeyring: sealedFake(version), keyringVersion: version })
const removal = (version: number, stay: string[]) => ({
  keyringVersion: version,
  sealedKeyring: sealedFake(version + 1),
  grants: stay.map((linkId) => ({ linkId, sealedKeyring: sealedFake(version + 1) })),
})

const post = (path: string, who: Account, body: unknown) => api(`/v1/links${path}`, { token: who.token, method: 'POST', body })
const create = (who: Account, body: unknown) => post('', who, body)
const accept = (who: Account, id: string, body: unknown = {}) => post(`/${id}/accept`, who, body)
const remove = (who: Account, id: string, body: unknown) => post(`/${id}/remove`, who, body)
const end = (who: Account, id: string) => api(`/v1/links/${id}`, { token: who.token, method: 'DELETE' })
const setAlerts = (who: Account, id: string, body: unknown) =>
  api(`/v1/links/${id}/alerts`, { token: who.token, method: 'PUT', body })
async function list(who: Account): Promise<LinkView[]> {
  const res = await api('/v1/links', { token: who.token })
  expect(res.status).toBe(200)
  return ((await res.json()) as { links: LinkView[] }).links
}
async function expectError(res: Response, status: number, code: string): Promise<void> {
  expect(res.status).toBe(status)
  expect(((await res.json()) as ApiError).error.code).toBe(code)
}

interface Row { id: string; status: string; sealed_keyring: string | null; alerts: number }
const linkRow = (id: string) => env.DB.prepare('SELECT * FROM links WHERE id = ?').bind(id).first<Row>()
/** Everything `remove` could change. */
async function snapshot(owner: Account) {
  const account = await env.DB.prepare('SELECT * FROM accounts WHERE id = ?').bind(owner.id).first<{ keyring_version: number }>()
  const { results } = await env.DB.prepare('SELECT * FROM links WHERE owner_id = ? ORDER BY id').bind(owner.id).all<Row>()
  return { account: account!, links: results }
}
/** Every grant, active or waiting, was made from the current keyring, and no active link lacks one. */
async function expectCurrentGrants(owner: Account): Promise<void> {
  const { account, links } = await snapshot(owner)
  for (const link of links) {
    if (link.sealed_keyring === null) expect(link.status).toBe('pending')
    else expect(link.sealed_keyring.split('.')[1]).toBe(String(account.keyring_version))
  }
}
const people = (count: number) => Promise.all(Array.from({ length: count }, () => makeAccount()))
const two = async () => (await people(2)) as [Account, Account]
const three = async () => (await people(3)) as [Account, Account, Account]

describe('POST /v1/links', () => {
  it('asks someone to be my caretaker: pending, with my grant kept back', async () => {
    const [ana, ben] = await two()
    const grant = grantFor(1)
    const res = await create(ana, { username: ben.username, role: 'caretaker', ...grant })
    expect(res.status).toBe(201)
    const view = (await res.json()) as LinkView
    expect(view).toEqual({
      linkId: expect.any(String) as string,
      role: 'caretaker',
      accountId: ben.id,
      username: ben.username,
      publicKey: ben.publicKey,
      status: 'pending',
      startedBy: 'me',
      alerts: false,
      createdAt: expect.any(Number) as number,
    })
    expect(await linkRow(view.linkId)).toMatchObject({
      owner_id: ana.id,
      caretaker_id: ben.id,
      started_by: 'owner',
      sealed_keyring: grant.sealedKeyring,
    })
    expect(await list(ben)).toEqual([
      { ...view, role: 'person', accountId: ana.id, username: ana.username, publicKey: ana.publicKey, startedBy: 'them' },
    ])
  })

  it('asks to care for someone: pending, no grant', async () => {
    const [ana, ben] = await two()
    const res = await create(ben, { username: ana.username, role: 'person' })
    expect(res.status).toBe(201)
    const view = (await res.json()) as LinkView
    expect(view).toMatchObject({ role: 'person', accountId: ana.id, status: 'pending', startedBy: 'me' })
    expect(await linkRow(view.linkId)).toMatchObject({
      owner_id: ana.id,
      caretaker_id: ben.id,
      started_by: 'caretaker',
      sealed_keyring: null,
    })
  })

  it('answers 404 to an unknown username and to my own', async () => {
    const me = await makeAccount()
    await expectError(await create(me, { username: 'nobody.here', role: 'person' }), 404, 'not_found')
    await expectError(await create(me, { username: me.username, role: 'person' }), 404, 'not_found')
    await expectError(await create(me, { username: me.username, role: 'caretaker', ...grantFor(1) }), 404, 'not_found')
  })

  it('answers 409 already_linked in the same direction, from either side, and allows the other direction', async () => {
    const [ana, ben] = await two()
    for (const status of ['pending', 'active'] as const) {
      const link = await makeLink(ana.id, ben.id, { status })
      await expectError(await create(ben, { username: ana.username, role: 'person' }), 409, 'already_linked')
      await expectError(await create(ana, { username: ben.username, role: 'caretaker', ...grantFor(1) }), 409, 'already_linked')
      await env.DB.prepare('DELETE FROM links WHERE id = ?').bind(link).run()
    }
    await makeLink(ana.id, ben.id)
    expect((await create(ana, { username: ben.username, role: 'person' })).status).toBe(201)
  })

  it('answers 409 conflict to a grant from another keyring version', async () => {
    const [ana, ben] = await two()
    await expectError(await create(ana, { username: ben.username, role: 'caretaker', ...grantFor(2) }), 409, 'conflict')
    expect(await list(ana)).toEqual([])
  })

  it('answers 400 to a grant that is missing, incomplete, malformed or not wanted', async () => {
    const [ana, ben] = await two()
    const { sealedKeyring, keyringVersion } = grantFor(1)
    const as = (role: string, more: object = {}) => ({ username: ben.username, role, ...more })
    for (const body of [
      as('caretaker'),
      as('caretaker', { sealedKeyring }),
      as('caretaker', { keyringVersion }),
      as('caretaker', { sealedKeyring: '{"v":1}', keyringVersion }),
      as('caretaker', { sealedKeyring, keyringVersion: '1' }),
      as('person', { sealedKeyring, keyringVersion }),
      as('person', { keyringVersion }),
      as('person', { sealedKeyring: null }),
      as('friend'),
      as('person', { status: 'active' }),
      { username: 'Not A Name', role: 'person' },
    ]) {
      await expectError(await create(ana, body), 400, 'invalid_body')
    }
    expect(await list(ana)).toEqual([])
  })

  it('holds the caretaker limit when many ask at once', async () => {
    const ana = await makeAccount()
    const [first, ...rest] = await people(ACCOUNT_LIMITS.maxCaretakers + 4)
    await makeLink(ana.id, first!.id)
    const answers = await Promise.all(rest.map((p) => create(p, { username: ana.username, role: 'person' })))
    expect(answers.filter((r) => r.status === 201)).toHaveLength(ACCOUNT_LIMITS.maxCaretakers - 1)
    for (const res of answers.filter((r) => r.status !== 201)) await expectError(res, 409, 'limit')
    expect(await list(ana)).toHaveLength(ACCOUNT_LIMITS.maxCaretakers)
  })

  it('holds the limit of people one caretaker has when many ask at once', async () => {
    const ben = await makeAccount()
    const all = await people(ACCOUNT_LIMITS.maxPeople + 3)
    const answers = await Promise.all(all.map((p) => create(p, { username: ben.username, role: 'caretaker', ...grantFor(1) })))
    expect(answers.filter((r) => r.status === 201)).toHaveLength(ACCOUNT_LIMITS.maxPeople)
    for (const res of answers.filter((r) => r.status !== 201)) await expectError(res, 409, 'limit')
    // The limits are per side: being full as a caretaker does not stop Ben from being cared for.
    expect((await create(all[0]!, { username: ben.username, role: 'person' })).status).toBe(201)
  })
})

describe('GET /v1/links', () => {
  it('gives the keyring and last sync only to the active caretaker', async () => {
    const [ana, ben, cara] = await three()
    const dan = await makeAccount()
    await env.DB.prepare('UPDATE accounts SET last_sync_at = 42').run()
    const grant = sealedFake()
    await makeLink(ana.id, ben.id, { sealedKeyring: grant, alerts: true })
    await makeLink(ana.id, cara.id, { status: 'pending', startedBy: 'owner' })
    await makeLink(ana.id, dan.id, { status: 'pending', startedBy: 'caretaker' })

    expect(await list(ben)).toMatchObject([{ role: 'person', status: 'active', alerts: true, sealedKeyring: grant, lastSyncAt: 42 }])
    const hidden = [...(await list(ana)), ...(await list(cara)), ...(await list(dan))]
    expect(hidden).toHaveLength(5)
    for (const view of hidden) {
      expect(view).not.toHaveProperty('sealedKeyring')
      expect(view).not.toHaveProperty('lastSyncAt')
    }
  })

  it('shows a stranger nothing', async () => {
    const [ana, ben, eve] = await three()
    await makeLink(ana.id, ben.id)
    expect(await list(eve)).toEqual([])
  })
})

describe('POST /v1/links/:id/accept', () => {
  it('the watched person allows a caretaker, with a grant', async () => {
    const [ana, ben] = await two()
    const link = await makeLink(ana.id, ben.id, { status: 'pending', startedBy: 'caretaker' })
    const grant = grantFor(1)
    const res = await accept(ana, link, grant)
    expect(res.status).toBe(200)
    const view = (await res.json()) as LinkView
    expect(view).toMatchObject({ linkId: link, role: 'caretaker', status: 'active', startedBy: 'them' })
    expect(view).not.toHaveProperty('sealedKeyring')
    expect(await list(ben)).toMatchObject([{ status: 'active', sealedKeyring: grant.sealedKeyring, lastSyncAt: null }])
  })

  it('the caretaker says yes, on the grant stored at the start', async () => {
    const [ana, ben] = await two()
    const grant = sealedFake()
    const link = await makeLink(ana.id, ben.id, { status: 'pending', startedBy: 'owner', sealedKeyring: grant })
    await expectError(await accept(ben, link, grantFor(1)), 400, 'invalid_body')
    const res = await accept(ben, link)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ role: 'person', status: 'active', sealedKeyring: grant })
  })

  it('whoever asked cannot accept, whatever they send', async () => {
    const [ana, ben] = await two()
    const asked = await makeLink(ana.id, ben.id, { status: 'pending', startedBy: 'caretaker' })
    const offered = await makeLink(ben.id, ana.id, { status: 'pending', startedBy: 'owner' })
    for (const id of [asked, offered]) {
      await expectError(await accept(ben, id), 404, 'not_found')
      await expectError(await accept(ben, id, grantFor(1)), 404, 'not_found')
      expect(await linkRow(id)).toMatchObject({ status: 'pending' })
    }
  })

  it('a stranger gets 404, and so does a second accept', async () => {
    const [ana, ben, eve] = await three()
    const link = await makeLink(ana.id, ben.id, { status: 'pending', startedBy: 'caretaker' })
    await expectError(await accept(eve, link), 404, 'not_found')
    await expectError(await accept(eve, link, grantFor(1)), 404, 'not_found')
    expect((await accept(ana, link, grantFor(1))).status).toBe(200)
    const before = await linkRow(link)
    await expectError(await accept(ana, link, grantFor(1)), 404, 'not_found')
    expect(await linkRow(link)).toEqual(before)
  })

  it('never makes a link active without a current grant', async () => {
    const [ana, ben] = await two()
    const link = await makeLink(ana.id, ben.id, { status: 'pending', startedBy: 'caretaker' })
    await expectError(await accept(ana, link), 400, 'invalid_body')
    await expectError(await accept(ana, link, { sealedKeyring: sealedFake() }), 400, 'invalid_body')
    await expectError(await accept(ana, link, grantFor(2)), 409, 'conflict')
    expect(await linkRow(link)).toMatchObject({ status: 'pending', sealed_keyring: null })

    const bare = await makeLink(ben.id, ana.id, { status: 'pending', startedBy: 'owner', sealedKeyring: null })
    await expectError(await accept(ana, bare), 409, 'conflict')
    expect(await linkRow(bare)).toMatchObject({ status: 'pending' })
  })
})

describe('PUT /v1/links/:id/alerts', () => {
  it('is set by the watched person, for an active caretaker', async () => {
    const [ana, ben] = await two()
    const link = await makeLink(ana.id, ben.id)
    expect((await setAlerts(ana, link, { alerts: true })).status).toBe(204)
    expect(await linkRow(link)).toMatchObject({ alerts: 1 })
    expect((await setAlerts(ana, link, { alerts: false })).status).toBe(204)
    expect(await linkRow(link)).toMatchObject({ alerts: 0 })
    await expectError(await setAlerts(ana, link, { alerts: 1 }), 400, 'invalid_body')
  })

  it('answers 404 to the caretaker, a stranger, and a pending link', async () => {
    const [ana, ben, eve] = await three()
    const link = await makeLink(ana.id, ben.id)
    const pending = await makeLink(ana.id, eve.id, { status: 'pending' })
    await expectError(await setAlerts(ben, link, { alerts: true }), 404, 'not_found')
    await expectError(await setAlerts(eve, link, { alerts: true }), 404, 'not_found')
    await expectError(await setAlerts(ana, pending, { alerts: true }), 404, 'not_found')
    expect([await linkRow(link), await linkRow(pending)]).toMatchObject([{ alerts: 0 }, { alerts: 0 }])
  })
})

describe('POST /v1/links/:id/remove', () => {
  /** Ana with Ben and Cara active, Dan asked by Ana, Eve asking. Eve's link has no grant to replace. */
  async function family() {
    const [ana, ben, cara] = await three()
    const [dan, eve] = await two()
    const links = {
      ben: await makeLink(ana.id, ben.id, { sealedKeyring: sealedFake(1) }),
      cara: await makeLink(ana.id, cara.id, { sealedKeyring: sealedFake(1) }),
      dan: await makeLink(ana.id, dan.id, { status: 'pending', startedBy: 'owner', sealedKeyring: sealedFake(1) }),
      eve: await makeLink(ana.id, eve.id, { status: 'pending', startedBy: 'caretaker' }),
    }
    return { ana, ben, eve, links }
  }

  it('drops the caretaker and moves everyone who stays to the new keyring', async () => {
    const { ana, ben, links } = await family()
    const body = removal(1, [links.dan, links.cara])
    expect((await remove(ana, links.ben, body)).status).toBe(204)

    expect((await snapshot(ana)).account).toMatchObject({ keyring_version: 2, sealed_keyring: body.sealedKeyring })
    expect(await linkRow(links.ben)).toBeNull()
    expect(await linkRow(links.dan)).toMatchObject({ status: 'pending', sealed_keyring: body.grants[0]!.sealedKeyring })
    expect(await linkRow(links.cara)).toMatchObject({ status: 'active', sealed_keyring: body.grants[1]!.sealedKeyring })
    expect(await linkRow(links.eve)).toMatchObject({ status: 'pending', sealed_keyring: null })
    expect(await list(ben)).toEqual([])
    // A grant made from the old keyring is no longer taken.
    await expectError(await accept(ana, links.eve, grantFor(1)), 409, 'conflict')
    expect((await accept(ana, links.eve, grantFor(2))).status).toBe(200)
  })

  it('takes the long keyrings of someone who has changed keys many times', async () => {
    const { ana, links } = await family()
    // About 150 keys: far past 16 KB once there is a copy for everyone who stays.
    const long = sealedFake(2) + 'A'.repeat(11_000)
    const grants = [links.cara, links.dan].map((linkId) => ({ linkId, sealedKeyring: long }))
    expect((await remove(ana, links.ben, { keyringVersion: 1, sealedKeyring: long, grants })).status).toBe(204)
    expect(await linkRow(links.cara)).toMatchObject({ sealed_keyring: long })
  })

  it('changes nothing at all when the version or the grants do not fit', async () => {
    const { ana, links } = await family()
    const [zoe, yan] = await two()
    const foreign = await makeLink(zoe.id, yan.id)
    const before = await snapshot(ana)
    const foreignBefore = await linkRow(foreign)
    for (const body of [
      removal(2, [links.cara, links.dan]),
      removal(1, [links.cara]),
      removal(1, []),
      removal(1, [links.cara, links.dan, links.eve]),
      removal(1, [links.cara, links.dan, links.ben]),
      removal(1, [links.cara, foreign]),
      removal(1, [links.cara, links.dan, foreign]),
    ]) {
      await expectError(await remove(ana, links.ben, body), 409, 'conflict')
      expect(await snapshot(ana)).toEqual(before)
    }
    // A pending link is cancelled with DELETE instead.
    await expectError(await remove(ana, links.dan, removal(1, [links.ben, links.cara])), 409, 'conflict')
    expect(await snapshot(ana)).toEqual(before)
    expect(await linkRow(foreign)).toEqual(foreignBefore)
  })

  it('answers 404 to the caretaker, a stranger, and an unknown link, and changes nothing', async () => {
    const { ana, ben, eve, links } = await family()
    const before = await snapshot(ana)
    const bensOwn = await snapshot(ben)
    await expectError(await remove(ben, links.ben, removal(1, [])), 404, 'not_found')
    await expectError(await remove(ben, links.cara, removal(1, [])), 404, 'not_found')
    await expectError(await remove(eve, links.ben, removal(1, [links.cara, links.dan])), 404, 'not_found')
    const everyone = [links.ben, links.cara, links.dan]
    await expectError(await remove(ana, crypto.randomUUID(), removal(1, everyone)), 404, 'not_found')
    expect(await snapshot(ana)).toEqual(before)
    expect(await snapshot(ben)).toEqual(bensOwn)
  })

  it('answers 400 to a malformed body', async () => {
    const { ana, links } = await family()
    const good = removal(1, [links.cara, links.dan])
    const before = await snapshot(ana)
    for (const body of [
      {},
      { ...good, sealedKeyring: 'plain' },
      { ...good, keyringVersion: '1' },
      { ...good, grants: undefined },
      { ...good, extra: 1 },
      { ...good, grants: [good.grants[0], good.grants[0]] },
      { ...good, grants: [{ linkId: links.cara }] },
      { ...good, grants: [{ ...good.grants[0], alerts: true }] },
    ]) {
      await expectError(await remove(ana, links.ben, body), 400, 'invalid_body')
    }
    expect(await snapshot(ana)).toEqual(before)
  })

  it('two devices removing at once: one wins, the other has to refresh', async () => {
    const { ana, links } = await family()
    const answers = await Promise.all([
      remove(ana, links.ben, removal(1, [links.cara, links.dan])),
      remove(ana, links.cara, removal(1, [links.ben, links.dan])),
    ])
    expect(answers.map((r) => r.status).sort()).toEqual([204, 409])
    expect((await snapshot(ana)).account.keyring_version).toBe(2)
    await expectCurrentGrants(ana)
  })

  it.each(['remove first', 'other first'])('racing a create, never leaves an old keyring behind (%s)', async (order) => {
    for (let i = 0; i < 6; i++) {
      const [ana, ben, cara] = await three()
      const link = await makeLink(ana.id, ben.id, { sealedKeyring: sealedFake(1) })
      const race = [
        () => remove(ana, link, removal(1, [])),
        () => create(ana, { username: cara.username, role: 'caretaker', ...grantFor(1) }),
      ]
      if (order === 'other first') race.reverse()
      const statuses = (await Promise.all(race.map((run) => run()))).map((r) => r.status)
      expect(statuses.filter((s) => s === 409)).toHaveLength(1)
      await expectCurrentGrants(ana)
    }
  })

  it.each(['remove first', 'other first'])('racing an accept by the watched person, never leaves an old keyring behind (%s)', async (order) => {
    for (let i = 0; i < 6; i++) {
      const [ana, ben, cara] = await three()
      const link = await makeLink(ana.id, ben.id, { sealedKeyring: sealedFake(1) })
      const asked = await makeLink(ana.id, cara.id, { status: 'pending', startedBy: 'caretaker' })
      const race = [() => remove(ana, link, removal(1, [])), () => accept(ana, asked, grantFor(1))]
      if (order === 'other first') race.reverse()
      const statuses = (await Promise.all(race.map((run) => run()))).map((r) => r.status)
      expect(statuses.filter((s) => s === 409)).toHaveLength(1)
      await expectCurrentGrants(ana)
    }
  })

  it('racing an accept by the caretaker, both go through on the new keyring', async () => {
    for (let i = 0; i < 6; i++) {
      const [ana, ben, cara] = await three()
      const link = await makeLink(ana.id, ben.id, { sealedKeyring: sealedFake(1) })
      const offered = await makeLink(ana.id, cara.id, { status: 'pending', startedBy: 'owner', sealedKeyring: sealedFake(1) })
      const [removed, accepted] = await Promise.all([remove(ana, link, removal(1, [offered])), accept(cara, offered)])
      expect([removed.status, accepted.status]).toEqual([204, 200])
      expect(await linkRow(offered)).toMatchObject({ status: 'active' })
      await expectCurrentGrants(ana)
    }
  })
})

describe('DELETE /v1/links/:id', () => {
  it.each(['owner', 'caretaker'] as const)('either side ends a pending link the %s started', async (startedBy) => {
    const [ana, ben] = await two()
    for (const who of [ana, ben]) {
      const link = await makeLink(ana.id, ben.id, { status: 'pending', startedBy })
      expect((await end(who, link)).status).toBe(204)
      expect(await linkRow(link)).toBeNull()
      await expectError(await end(who, link), 404, 'not_found')
    }
  })

  it('a caretaker can stop, but the watched person has to use remove', async () => {
    const [ana, ben] = await two()
    const link = await makeLink(ana.id, ben.id)
    await expectError(await end(ana, link), 409, 'conflict')
    expect(await linkRow(link)).not.toBeNull()
    expect((await end(ben, link)).status).toBe(204)
    expect(await linkRow(link)).toBeNull()
  })

  it.each(['pending', 'active'] as const)('a stranger gets 404 for a link that is %s', async (status) => {
    const [ana, ben, eve] = await three()
    const link = await makeLink(ana.id, ben.id, { status })
    await expectError(await end(eve, link), 404, 'not_found')
    expect(await linkRow(link)).not.toBeNull()
  })
})

it.each([
  ['GET', ''],
  ['POST', ''],
  ['POST', '/x/accept'],
  ['PUT', '/x/alerts'],
  ['POST', '/x/remove'],
  ['DELETE', '/x'],
])('%s /v1/links%s needs a session', async (method, path) => {
  const body = method === 'POST' || method === 'PUT' ? {} : undefined
  await expectError(await api(`/v1/links${path}`, { method, body }), 401, 'unauthorized')
})
