import { env } from 'cloudflare:test'
import type { ApiError, PersonPiecesResponse } from '@tabs-meds/shared'
import { describe, expect, it } from 'vitest'
import { api, makeAccount, makeLink, sealedFake } from '../helpers/account'

const DAYS = ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-29']
const RANGE = 'from=2026-12-20&to=2026-12-28&meds=1'
const read = (token: string | undefined, linkId: string, query = RANGE) => api(`/v1/people/${linkId}/pieces?${query}`, { token })
const readOk = async (token: string, linkId: string, query = RANGE) => {
  const res = await read(token, linkId, query)
  expect(res.status).toBe(200)
  return (await res.json()) as PersonPiecesResponse
}

async function expectError(res: Response, status: number, code: string): Promise<void> {
  expect(res.status).toBe(status)
  expect(((await res.json()) as ApiError).error.code).toBe(code)
}

/** An account with a meds piece and one piece per day in DAYS. */
async function makePerson() {
  const account = await makeAccount()
  const sealed: Record<string, string> = {}
  for (const id of ['meds', ...DAYS.map((d) => `day-${d}`)]) {
    sealed[id] = sealedFake(1)
    await env.DB.prepare('INSERT INTO pieces (account_id, id, version, seq, sealed, updated_at) VALUES (?, ?, 2, 1, ?, 5)')
      .bind(account.id, id, sealed[id])
      .run()
  }
  await env.DB.prepare('UPDATE accounts SET seq = 1, last_sync_at = 77 WHERE id = ?').bind(account.id).run()
  return { ...account, sealed }
}

describe('GET /v1/people/:linkId/pieces', () => {
  it('gives the active caretaker the meds and the days asked for, newest first', async () => {
    const [ana, ben] = [await makePerson(), await makeAccount()]
    const link = await makeLink(ana.id, ben.id)
    const piece = (id: string) => ({ id, version: 2, sealed: ana.sealed[id], updatedAt: 5 })
    expect(await readOk(ben.token, link)).toEqual({
      meds: piece('meds'),
      days: ['day-2026-12-22', 'day-2026-12-21', 'day-2026-12-20'].map(piece),
      lastSyncAt: 77,
    })
    expect(await readOk(ben.token, link, 'from=2026-12-21&to=2026-12-21')).toEqual({
      meds: null,
      days: [piece('day-2026-12-21')],
      lastSyncAt: 77,
    })
  })

  it('answers 200 with nothing for a person who has no pieces yet', async () => {
    const [ana, ben] = [await makeAccount(), await makeAccount()]
    expect(await readOk(ben.token, await makeLink(ana.id, ben.id))).toEqual({ meds: null, days: [], lastSyncAt: null })
  })

  it('a stranger, another caretaker, and an unknown link get the same 404', async () => {
    const [ana, ben, cara, eve] = [await makePerson(), await makeAccount(), await makeAccount(), await makeAccount()]
    const link = await makeLink(ana.id, ben.id)
    await makeLink(ana.id, cara.id)
    const answers = [
      await read(eve.token, link),
      await read(cara.token, link),
      await read(eve.token, crypto.randomUUID()),
      await read(eve.token, ana.id),
    ]
    expect(answers.map((r) => r.status)).toEqual([404, 404, 404, 404])
    expect(new Set(await Promise.all(answers.map((r) => r.text()))).size).toBe(1)
  })

  it.each(['owner', 'caretaker'] as const)('a pending caretaker gets 404 (started by the %s)', async (startedBy) => {
    const [ana, ben] = [await makePerson(), await makeAccount()]
    await expectError(await read(ben.token, await makeLink(ana.id, ben.id, { status: 'pending', startedBy })), 404, 'not_found')
  })

  it('a removed caretaker, and one who stopped, get 404 from then on', async () => {
    const [ana, ben, cara] = [await makePerson(), await makeAccount(), await makeAccount()]
    const [toBen, toCara] = [await makeLink(ana.id, ben.id), await makeLink(ana.id, cara.id)]
    await readOk(ben.token, toBen)
    const removed = await api(`/v1/links/${toBen}/remove`, {
      token: ana.token,
      method: 'POST',
      body: { keyringVersion: 1, sealedKeyring: sealedFake(), grants: [{ linkId: toCara, sealedKeyring: sealedFake() }] },
    })
    expect(removed.status).toBe(204)
    await expectError(await read(ben.token, toBen), 404, 'not_found')
    await expectError(await read(ben.token, toCara), 404, 'not_found')
    await readOk(cara.token, toCara)

    expect((await api(`/v1/links/${toCara}`, { token: cara.token, method: 'DELETE' })).status).toBe(204)
    await expectError(await read(cara.token, toCara), 404, 'not_found')
  })

  it('watching is one way', async () => {
    const [ana, ben] = [await makePerson(), await makePerson()]
    const link = await makeLink(ana.id, ben.id)
    await expectError(await read(ana.token, link), 404, 'not_found')

    // Two links, one each way: each opens only the person it is about.
    const back = await makeLink(ben.id, ana.id)
    await expectError(await read(ana.token, link), 404, 'not_found')
    await expectError(await read(ben.token, back), 404, 'not_found')
    expect((await readOk(ana.token, back)).meds!.sealed).toBe(ben.sealed.meds)
    expect((await readOk(ben.token, link)).meds!.sealed).toBe(ana.sealed.meds)
  })

  it.each([
    '',
    'from=2026-12-20',
    'to=2026-12-20',
    'from=2026-02-30&to=2026-03-01',
    'from=2026-12-21&to=2026-12-20',
    'from=2026-12-20&to=2026-12-29',
    'from=2026-12-20&to=2026-12-21&meds=0',
    'from=meds&to=meds',
  ])('answers 400 to the query "%s"', async (query) => {
    const [ana, ben] = [await makePerson(), await makeAccount()]
    await expectError(await read(ben.token, await makeLink(ana.id, ben.id), query), 400, 'invalid_body')
  })

  it.each(['PUT', 'POST', 'DELETE'])('has no %s', async (method) => {
    const [ana, ben] = [await makePerson(), await makeAccount()]
    const link = await makeLink(ana.id, ben.id)
    const body = { puts: [{ id: 'meds', baseVersion: 2, sealed: sealedFake() }] }
    expect((await api(`/v1/people/${link}/pieces`, { token: ben.token, method, body })).status).toBe(404)
  })

  it('needs a session', async () => {
    const [ana, ben] = [await makePerson(), await makeAccount()]
    await expectError(await read(undefined, await makeLink(ana.id, ben.id)), 401, 'unauthorized')
  })
})

describe('GET /v1/people/search', () => {
  const search = (token: string | undefined, username: string) =>
    api(`/v1/people/search?username=${encodeURIComponent(username)}`, { token })

  it('finds an exact username and gives only the id, name and public key', async () => {
    const [me, ana] = [await makeAccount(), await makeAccount('ana.exact')]
    const res = await search(me.token, 'ana.exact')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ accountId: ana.id, username: 'ana.exact', publicKey: ana.publicKey })
  })

  it('answers 404 to part of a name, an unknown one, and my own', async () => {
    const me = await makeAccount()
    await makeAccount('bea.partial')
    for (const name of ['bea', 'bea.partia', 'nobody.here', me.username]) {
      await expectError(await search(me.token, name), 404, 'not_found')
    }
  })

  it.each(['', 'bea%', 'BEA', '_ea'])('answers 400 to "%s"', async (name) => {
    await expectError(await search((await makeAccount()).token, name), 400, 'invalid_body')
  })

  it('limits searches per account, and new links share the limit', async () => {
    const [me, other] = [await makeAccount(), await makeAccount()]
    for (let i = 0; i < 10; i++) expect((await search(me.token, 'nobody.here')).status).toBe(404)
    await expectError(await search(me.token, 'nobody.here'), 429, 'rate_limited')
    const link = await api('/v1/links', { token: me.token, method: 'POST', body: { username: other.username, role: 'person' } })
    await expectError(link, 429, 'rate_limited')
    expect((await search(other.token, me.username)).status).toBe(200)
  })

  it('needs a session', async () => {
    await expectError(await search(undefined, 'ana'), 401, 'unauthorized')
  })
})
