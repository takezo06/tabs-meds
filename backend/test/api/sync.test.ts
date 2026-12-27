import { env } from 'cloudflare:test'
import { ACCOUNT_LIMITS } from '@tabs-meds/shared'
import type { ApiError, Piece, PullResponse, PutPiecesRequest, PutPiecesResponse } from '@tabs-meds/shared'
import { describe, expect, it } from 'vitest'
import { api, makeAccount, sealedFake } from '../helpers/account'

type Put = PutPiecesRequest['puts'][number]

/** 'day-…' for the nth day of a run of real dates. */
const day = (n: number) => `day-${new Date(Date.UTC(2015, 0, 1 + n)).toISOString().slice(0, 10)}`
const put = (id: string, baseVersion = 0): Put => ({ id, baseVersion, sealed: sealedFake(1) })

const send = (token: string, puts: unknown) => api('/v1/sync/pieces', { token, method: 'PUT', body: { puts } })
async function sendOk(token: string, puts: Put[]): Promise<PutPiecesResponse['results']> {
  const res = await send(token, puts)
  expect(res.status).toBe(200)
  return ((await res.json()) as PutPiecesResponse).results
}
async function pull(token: string, cursor = ''): Promise<PullResponse> {
  const res = await api(`/v1/sync?cursor=${encodeURIComponent(cursor)}`, { token })
  expect(res.status).toBe(200)
  return (await res.json()) as PullResponse
}
async function expectError(res: Response, status: number, code: string): Promise<void> {
  expect(res.status).toBe(status)
  expect(((await res.json()) as ApiError).error.code).toBe(code)
}
const accountRow = (id: string) =>
  env.DB.prepare('SELECT seq, last_sync_at FROM accounts WHERE id = ?').bind(id).first<{ seq: number; last_sync_at: number | null }>()
const countPieces = async (id: string) =>
  (await env.DB.prepare('SELECT COUNT(*) AS n FROM pieces WHERE account_id = ?').bind(id).first<{ n: number }>())!.n

/** `count` pieces straight into D1, all with seq 1. */
async function fill(accountId: string, count: number): Promise<void> {
  const ids = Array.from({ length: count }, (_, i) => day(i))
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO pieces (account_id, id, version, seq, sealed, updated_at) SELECT ?, value, 1, 1, ?, 1 FROM json_each(?)`,
    ).bind(accountId, sealedFake(1), JSON.stringify(ids)),
    env.DB.prepare('UPDATE accounts SET seq = 1 WHERE id = ?').bind(accountId),
  ])
}

it('a put and the next pull tell the same seq, and an empty put does not move it', async () => {
  const me = await makeAccount()
  const first = (await (await send(me.token, [put('meds')])).json()) as PutPiecesResponse
  expect(first.seq).toBe(1)
  expect((await pull(me.token)).seq).toBe(1)
  const empty = (await (await send(me.token, [])).json()) as PutPiecesResponse
  expect(empty).toEqual({ results: [], seq: 1 })
})

describe('PUT /v1/sync/pieces', () => {
  it('stores new pieces at version 1 and raises the version of a known one', async () => {
    const me = await makeAccount()
    const [meds, first] = [put('meds'), put(day(0))]
    expect(await sendOk(me.token, [meds, first])).toEqual([
      { id: 'meds', ok: true, version: 1 },
      { id: day(0), ok: true, version: 1 },
    ])
    const next = put('meds', 1)
    expect(await sendOk(me.token, [next])).toEqual([{ id: 'meds', ok: true, version: 2 }])

    const { pieces } = await pull(me.token)
    expect(pieces).toEqual([
      { id: day(0), version: 1, sealed: first.sealed, updatedAt: expect.any(Number) as number },
      { id: 'meds', version: 2, sealed: next.sealed, updatedAt: expect.any(Number) as number },
    ])
  })

  it('refuses a piece with another base and still stores the rest', async () => {
    const me = await makeAccount()
    const kept = put('meds')
    await sendOk(me.token, [kept])
    const results = await sendOk(me.token, [put('meds', 0), put(day(1)), put(day(2), 3)])
    expect(results).toEqual([
      { id: 'meds', ok: false },
      { id: day(1), ok: true, version: 1 },
      { id: day(2), ok: false },
    ])
    expect(await sendOk(me.token, [put('meds', 7)])).toEqual([{ id: 'meds', ok: false }])

    const { pieces } = await pull(me.token)
    expect(pieces.map((p) => p.id)).toEqual(['meds', day(1)])
    expect(pieces[0]!.sealed).toBe(kept.sealed)
  })

  it.each([0, 1])('lets one of two parallel puts from base %i in', async (base) => {
    const me = await makeAccount()
    if (base === 1) await sendOk(me.token, [put('meds')])
    const tries = [put('meds', base), put('meds', base)]
    const results = (await Promise.all(tries.map((p) => sendOk(me.token, [p])))).flat()
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    const winner = tries[results.findIndex((r) => r.ok)]!
    expect((await pull(me.token)).pieces).toMatchObject([{ version: base + 1, sealed: winner.sealed }])
  })

  it('an empty put moves last_sync_at and nothing else', async () => {
    const me = await makeAccount()
    expect(await accountRow(me.id)).toEqual({ seq: 0, last_sync_at: null })
    expect(await sendOk(me.token, [])).toEqual([])
    const row = await accountRow(me.id)
    expect(row!.seq).toBe(0)
    expect(row!.last_sync_at).toBeGreaterThan(Date.now() - 60_000)
  })

  it('never touches the same piece of another account', async () => {
    const [ana, ben] = [await makeAccount(), await makeAccount()]
    await sendOk(ana.token, [put('meds')])
    const before = await pull(ana.token)
    expect(await sendOk(ben.token, [put('meds', 1)])).toEqual([{ id: 'meds', ok: false }])
    expect(await sendOk(ben.token, [put('meds', 0)])).toEqual([{ id: 'meds', ok: true, version: 1 }])
    expect(await pull(ana.token)).toEqual(before)
    expect((await pull(ben.token)).pieces).toHaveLength(1)
  })

  it('holds the piece limit under parallel puts, and a refused put stores nothing', async () => {
    const me = await makeAccount()
    const max = ACCOUNT_LIMITS.maxPiecesPerAccount
    await fill(me.id, max - 1)
    const answers = await Promise.all([max, max + 1, max + 2].map((n) => send(me.token, [put(day(n))])))
    expect(answers.map((r) => r.status).sort()).toEqual([200, 409, 409])
    expect(await countPieces(me.id)).toBe(max)

    const before = await accountRow(me.id)
    await expectError(await send(me.token, [put(day(0), 1), put(day(max + 5))]), 409, 'limit')
    expect(await accountRow(me.id)).toEqual(before)
    const first = env.DB.prepare('SELECT version FROM pieces WHERE account_id = ? AND id = ?').bind(me.id, day(0))
    expect(await first.first()).toEqual({ version: 1 })

    // At the limit, pieces that exist still change, and a wrong base is a conflict as always.
    expect(await sendOk(me.token, [put(day(0), 1), put(day(1), 0)])).toEqual([
      { id: day(0), ok: true, version: 2 },
      { id: day(1), ok: false },
    ])
  })

  it('takes a body over 16 KB', async () => {
    const me = await makeAccount()
    const sealed = `1.1.${'a'.repeat(16)}.${'b'.repeat(100_000)}`
    expect(await sendOk(me.token, [{ id: 'meds', baseVersion: 0, sealed }])).toMatchObject([{ ok: true }])
    expect((await pull(me.token)).pieces[0]!.sealed).toBe(sealed)
  })

  it.each<[string, unknown]>([
    ['no list', undefined],
    ['the same id twice', [put('meds'), put('meds')]],
    ['too many pieces', Array.from({ length: ACCOUNT_LIMITS.maxPiecesPerPut + 1 }, (_, i) => put(day(i)))],
    ['a date that does not exist', [put('day-2026-02-30')]],
    ['an unknown id', [put('other')]],
    ['a negative base', [put('meds', -1)]],
    ['a base that is not whole', [put('meds', 0.5)]],
    ['readable text', [{ ...put('meds'), sealed: '{"v":1}' }]],
    ['a piece that is too long', [{ ...put('meds'), sealed: `1.1.${'a'.repeat(16)}.${'b'.repeat(ACCOUNT_LIMITS.maxPieceChars)}` }]],
    ['an unknown field', [{ ...put('meds'), accountId: 'x' }]],
  ])('answers 400 to %s and stores nothing', async (_, puts) => {
    const me = await makeAccount()
    await expectError(await send(me.token, puts), 400, 'invalid_body')
    expect(await countPieces(me.id)).toBe(0)
  })
})

describe('GET /v1/sync', () => {
  it('pages through 120 pieces, none skipped or repeated, while puts land between pages', async () => {
    const me = await makeAccount()
    for (let i = 0; i < 120; i += 20) await sendOk(me.token, Array.from({ length: 20 }, (_, n) => put(day(i + n))))

    let page = await pull(me.token)
    expect(page).toMatchObject({ more: true, keyringVersion: 1 })
    expect(page.pieces).toHaveLength(ACCOUNT_LIMITS.piecesPerPage)
    const seen: Piece[] = [...page.pieces]

    // One already read, one still to come, one new.
    await sendOk(me.token, [put(day(3), 1), put(day(110), 1), put(day(200))])
    while (page.more) {
      page = await pull(me.token, page.cursor)
      seen.push(...page.pieces)
    }

    const versions = seen.map((p) => `${p.id}@${p.version}`)
    expect(new Set(versions).size).toBe(versions.length)
    // The one read before it changed comes again as version 2, and only that one.
    expect(versions).toHaveLength(122)
    expect(versions).toContain(`${day(3)}@1`)
    expect(versions).toContain(`${day(3)}@2`)
    expect(versions).toContain(`${day(110)}@2`)
    expect(versions).not.toContain(`${day(110)}@1`)
    expect(new Set(seen.map((p) => p.id))).toEqual(new Set([...Array.from({ length: 120 }, (_, i) => day(i)), day(200)]))

    expect(await pull(me.token, page.cursor)).toEqual({ pieces: [], cursor: page.cursor, more: false, keyringVersion: 1, seq: expect.any(Number) as number })
  })

  it('pages inside one seq by id', async () => {
    const me = await makeAccount()
    await fill(me.id, 100)
    const one = await pull(me.token)
    const two = await pull(me.token, one.cursor)
    expect([one.more, two.more]).toEqual([true, false])
    expect([...one.pieces, ...two.pieces].map((p) => p.id)).toEqual(Array.from({ length: 100 }, (_, i) => day(i)))
  })

  it('an empty account gives back the empty cursor', async () => {
    const me = await makeAccount()
    expect(await pull(me.token)).toEqual({ pieces: [], cursor: '', more: false, keyringVersion: 1, seq: 0 })
    expect((await api('/v1/sync', { token: me.token })).status).toBe(200)
  })

  it.each(['5', ':meds', '-1:meds', '1:', '1:other', '1.5:meds', 'x:meds', '1:day-2026-02-30', "1:meds' OR 1=1"])(
    'answers 400 to the cursor %s',
    async (cursor) => {
      const me = await makeAccount()
      await expectError(await api(`/v1/sync?cursor=${encodeURIComponent(cursor)}`, { token: me.token }), 400, 'invalid_body')
    },
  )
})

it.each([
  ['GET', '/v1/sync'],
  ['PUT', '/v1/sync/pieces'],
])('%s %s needs a session', async (method, path) => {
  const body = method === 'PUT' ? { puts: [] } : undefined
  await expectError(await api(path, { method, body }), 401, 'unauthorized')
  await expectError(await api(path, { method, body, token: 'nobody' }), 401, 'unauthorized')
})
