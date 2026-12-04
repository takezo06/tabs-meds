import { env, SELF } from 'cloudflare:test'
import { LIMITS } from '@tabs-meds/shared'
import type { ApiError } from '@tabs-meds/shared'
import { beforeEach, describe, expect, it } from 'vitest'
import { createSnooze, deleteSnoozeStatements, deleteSnoozes, dueSnoozes } from '../../src/db/snoozes'
import { isFireAtInRange } from '../../src/routes/snoozes'
import { register } from '../helpers/register'

interface SnoozeRow { id: string; device_id: string; fire_at: number }

const tenMinutes = () => Date.now() + 600_000
const bearer = (token: string) => `Bearer ${token}`

function postSnooze(deviceId: string, token: string | undefined, body: unknown): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (token) headers.authorization = bearer(token)
  return SELF.fetch(`https://api.test/v1/devices/${deviceId}/snoozes`, {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

function deleteSnooze(deviceId: string, token: string | undefined, snoozeId: string): Promise<Response> {
  return SELF.fetch(`https://api.test/v1/devices/${deviceId}/snoozes/${snoozeId}`, {
    method: 'DELETE',
    headers: token ? { authorization: bearer(token) } : {},
  })
}

const allSnoozes = async () =>
  (await env.DB.prepare('SELECT id, device_id, fire_at FROM snoozes ORDER BY id').all<SnoozeRow>()).results

async function insertSnoozes(deviceId: string, count: number, fireAt = tenMinutes()): Promise<string[]> {
  const ids = Array.from({ length: count }, () => crypto.randomUUID())
  await env.DB.batch(ids.map((id) => env.DB.prepare('INSERT INTO snoozes (id, device_id, fire_at) VALUES (?, ?, ?)').bind(id, deviceId, fireAt)))
  return ids
}

async function expectError(res: Response, status: number, code: string): Promise<void> {
  expect(res.status).toBe(status)
  expect(((await res.json()) as ApiError).error.code).toBe(code)
}

// D1 state carries over between the tests of one file, so start each test from empty tables.
beforeEach(async () => {
  await env.DB.batch([env.DB.prepare('DELETE FROM snoozes'), env.DB.prepare('DELETE FROM devices')])
})

describe('POST /v1/devices/:id/snoozes', () => {
  it('creates a snooze 10 minutes ahead -> 201', async () => {
    const { deviceId, token } = await register()
    const snoozeId = crypto.randomUUID()
    const fireAt = tenMinutes()

    const res = await postSnooze(deviceId, token, { snoozeId, fireAt })

    expect(res.status).toBe(201)
    expect(await allSnoozes()).toEqual([{ id: snoozeId, device_id: deviceId, fire_at: fireAt }])
  })

  it('the same snoozeId again -> 200, still one row, nothing changed', async () => {
    const { deviceId, token } = await register()
    const snoozeId = crypto.randomUUID()
    const fireAt = tenMinutes()
    await postSnooze(deviceId, token, { snoozeId, fireAt })

    const again = await postSnooze(deviceId, token, { snoozeId, fireAt: fireAt + 120_000 })

    expect(again.status).toBe(200)
    expect(await allSnoozes()).toEqual([{ id: snoozeId, device_id: deviceId, fire_at: fireAt }])
  })

  describe('a replay is idempotent even when fireAt is by now out of range', () => {
    it('create at +10 min -> 201; the same id at +30 s -> 200 and the row is unchanged', async () => {
      const { deviceId, token } = await register()
      const snoozeId = crypto.randomUUID()
      const fireAt = tenMinutes()
      expect((await postSnooze(deviceId, token, { snoozeId, fireAt })).status).toBe(201)

      const replay = await postSnooze(deviceId, token, { snoozeId, fireAt: Date.now() + 30_000 })

      expect(replay.status).toBe(200)
      expect(await replay.text()).toBe('')
      expect(await allSnoozes()).toEqual([{ id: snoozeId, device_id: deviceId, fire_at: fireAt }])
    })

    it('a NEW id at +30 s -> 400 invalid_body', async () => {
      const { deviceId, token } = await register()
      await postSnooze(deviceId, token, { snoozeId: crypto.randomUUID(), fireAt: tenMinutes() })
      await expectError(await postSnooze(deviceId, token, { snoozeId: crypto.randomUUID(), fireAt: Date.now() + 30_000 }), 400, 'invalid_body')
      expect(await allSnoozes()).toHaveLength(1)
    })

    it.each([
      ['in the past', -600_000],
      ['25 h ahead', 25 * 3_600_000],
    ])('an existing id with fireAt %s -> 200 and the row is unchanged', async (_label, offsetMs) => {
      const { deviceId, token } = await register()
      const [snoozeId] = await insertSnoozes(deviceId, 1)
      const before = await allSnoozes()
      expect((await postSnooze(deviceId, token, { snoozeId, fireAt: Date.now() + offsetMs })).status).toBe(200)
      expect(await allSnoozes()).toEqual(before)
    })

    it("another phone's id with an out-of-range fireAt -> 200 and nothing changes", async () => {
      const mine = await register()
      const theirs = await register()
      const [theirId] = await insertSnoozes(theirs.deviceId, 1)
      const before = await allSnoozes()
      expect((await postSnooze(mine.deviceId, mine.token, { snoozeId: theirId, fireAt: Date.now() + 30_000 })).status).toBe(200)
      expect(await allSnoozes()).toEqual(before)
    })

    it('at 20 pending, an existing id with an out-of-range fireAt -> 200', async () => {
      const { deviceId, token } = await register()
      const ids = await insertSnoozes(deviceId, LIMITS.maxPendingSnoozes)
      expect((await postSnooze(deviceId, token, { snoozeId: ids[3], fireAt: Date.now() + 30_000 })).status).toBe(200)
      expect(await allSnoozes()).toHaveLength(LIMITS.maxPendingSnoozes)
    })

    it.each<[string, (id: string) => unknown]>([
      ['a fractional fireAt', (id) => ({ snoozeId: id, fireAt: Date.now() + 30_000.5 })],
      ['a string fireAt', (id) => ({ snoozeId: id, fireAt: '1' })],
      ['an unknown field', (id) => ({ snoozeId: id, fireAt: Date.now() + 30_000, medName: 'Metformin' })],
      ['a missing fireAt', (id) => ({ snoozeId: id })],
    ])('a shape error on an existing id (%s) is still 400, without a lookup', async (_label, makeBody) => {
      const { deviceId, token } = await register()
      const [snoozeId] = await insertSnoozes(deviceId, 1)
      await expectError(await postSnooze(deviceId, token, makeBody(snoozeId)), 400, 'invalid_body')
    })

    it('a snoozeId that is not a UUID is still 400', async () => {
      const { deviceId, token } = await register()
      await expectError(await postSnooze(deviceId, token, { snoozeId: 'not-a-uuid', fireAt: Date.now() + 30_000 }), 400, 'invalid_body')
    })
  })

  it("a snoozeId that belongs to another phone -> 200 and that snooze is not touched or copied", async () => {
    const mine = await register()
    const theirs = await register()
    const snoozeId = crypto.randomUUID()
    const theirFireAt = tenMinutes()
    await postSnooze(theirs.deviceId, theirs.token, { snoozeId, fireAt: theirFireAt })

    const res = await postSnooze(mine.deviceId, mine.token, { snoozeId, fireAt: theirFireAt + 300_000 })

    expect(res.status).toBe(200)
    expect(await allSnoozes()).toEqual([{ id: snoozeId, device_id: theirs.deviceId, fire_at: theirFireAt }])
  })

  it('treats an upper-case snoozeId as the same snooze as its lower-case form', async () => {
    const { deviceId, token } = await register()
    const snoozeId = crypto.randomUUID()
    const fireAt = tenMinutes()

    expect((await postSnooze(deviceId, token, { snoozeId: snoozeId.toUpperCase(), fireAt })).status).toBe(201)
    expect((await postSnooze(deviceId, token, { snoozeId, fireAt })).status).toBe(200)

    expect(await allSnoozes()).toEqual([{ id: snoozeId, device_id: deviceId, fire_at: fireAt }])
  })

  it.each([
    ['30 s ahead', 30_000],
    ['55 s ahead', 55_000],
    ['25 h ahead', 25 * 3_600_000],
    ['24 h and 5 s ahead', 86_400_000 + 5_000],
    ['in the past', -60_000],
    ['right now', 0],
  ])('fireAt %s -> 400 invalid_body', async (_label, offsetMs) => {
    const { deviceId, token } = await register()
    await expectError(await postSnooze(deviceId, token, { snoozeId: crypto.randomUUID(), fireAt: Date.now() + offsetMs }), 400, 'invalid_body')
    expect(await allSnoozes()).toEqual([])
  })

  it.each([
    ['65 s ahead', 65_000],
    ['24 h less 5 s ahead', 86_400_000 - 5_000],
  ])('fireAt %s -> 201', async (_label, offsetMs) => {
    const { deviceId, token } = await register()
    expect((await postSnooze(deviceId, token, { snoozeId: crypto.randomUUID(), fireAt: Date.now() + offsetMs })).status).toBe(201)
  })

  it.each<[string, unknown]>([
    ['a fractional fireAt', tenMinutes() + 0.5],
    ['a fireAt beyond the safe integers', 1e300],
    ['a string fireAt', String(tenMinutes())],
    ['a null fireAt', null],
    ['a boolean fireAt', true],
  ])('%s -> 400 invalid_body', async (_label, fireAt) => {
    const { deviceId, token } = await register()
    await expectError(await postSnooze(deviceId, token, { snoozeId: crypto.randomUUID(), fireAt }), 400, 'invalid_body')
    expect(await allSnoozes()).toEqual([])
  })

  it.each<[string, unknown]>([
    ['a word', 'not-a-uuid'],
    ['an empty string', ''],
    ['a number', 42],
    ['null', null],
    ['a UUID with a character cut off', crypto.randomUUID().slice(1)],
    ['a UUID with trailing text', `${crypto.randomUUID()}-x`],
    ['a UUID with non-hex characters', 'zzzzzzzz-zzzz-zzzz-zzzz-zzzzzzzzzzzz'],
    ['a UUID without dashes', crypto.randomUUID().replaceAll('-', '')],
  ])('a snoozeId that is %s -> 400 invalid_body', async (_label, snoozeId) => {
    const { deviceId, token } = await register()
    await expectError(await postSnooze(deviceId, token, { snoozeId, fireAt: tenMinutes() }), 400, 'invalid_body')
    expect(await allSnoozes()).toEqual([])
  })

  it.each<[string, unknown]>([
    ['a missing snoozeId', { fireAt: tenMinutes() }],
    ['a missing fireAt', { snoozeId: crypto.randomUUID() }],
    ['an unknown field', { snoozeId: crypto.randomUUID(), fireAt: tenMinutes(), medName: 'Metformin' }],
    ['a body that is not an object', []],
    ['malformed JSON', '{"snoozeId":'],
    ['an empty body', ''],
  ])('%s -> 400 invalid_body', async (_label, body) => {
    const { deviceId, token } = await register()
    await expectError(await postSnooze(deviceId, token, body), 400, 'invalid_body')
    expect(await allSnoozes()).toEqual([])
  })

  describe('the pending limit', () => {
    it('the 21st pending snooze -> 400 invalid_body', async () => {
      const { deviceId, token } = await register()
      await insertSnoozes(deviceId, LIMITS.maxPendingSnoozes)

      await expectError(await postSnooze(deviceId, token, { snoozeId: crypto.randomUUID(), fireAt: tenMinutes() }), 400, 'invalid_body')

      expect(await allSnoozes()).toHaveLength(LIMITS.maxPendingSnoozes)
    })

    it('the 20th is accepted', async () => {
      const { deviceId, token } = await register()
      await insertSnoozes(deviceId, LIMITS.maxPendingSnoozes - 1)
      expect((await postSnooze(deviceId, token, { snoozeId: crypto.randomUUID(), fireAt: tenMinutes() })).status).toBe(201)
      expect(await allSnoozes()).toHaveLength(LIMITS.maxPendingSnoozes)
    })

    it('with 20 pending, re-sending one of the 20 ids -> 200 and nothing changes', async () => {
      const { deviceId, token } = await register()
      const fireAt = tenMinutes()
      const ids = await insertSnoozes(deviceId, LIMITS.maxPendingSnoozes, fireAt)

      const res = await postSnooze(deviceId, token, { snoozeId: ids[7], fireAt: fireAt + 60_000 })

      expect(res.status).toBe(200)
      const rows = await allSnoozes()
      expect(rows).toHaveLength(LIMITS.maxPendingSnoozes)
      expect(rows.every((r) => r.fire_at === fireAt)).toBe(true)
    })

    it("with 20 pending, another phone's snoozeId -> 200 and nothing changes", async () => {
      const mine = await register()
      const theirs = await register()
      await insertSnoozes(mine.deviceId, LIMITS.maxPendingSnoozes)
      const [theirId] = await insertSnoozes(theirs.deviceId, 1)

      const res = await postSnooze(mine.deviceId, mine.token, { snoozeId: theirId, fireAt: tenMinutes() })

      expect(res.status).toBe(200)
      expect((await allSnoozes()).filter((r) => r.device_id === mine.deviceId)).toHaveLength(LIMITS.maxPendingSnoozes)
    })

    it('is per phone: another phone can still create its own', async () => {
      const full = await register()
      const other = await register()
      await insertSnoozes(full.deviceId, LIMITS.maxPendingSnoozes)
      expect((await postSnooze(other.deviceId, other.token, { snoozeId: crypto.randomUUID(), fireAt: tenMinutes() })).status).toBe(201)
    })

    it('frees a slot when a snooze is deleted', async () => {
      const { deviceId, token } = await register()
      const ids = await insertSnoozes(deviceId, LIMITS.maxPendingSnoozes)
      await deleteSnooze(deviceId, token, ids[0])
      expect((await postSnooze(deviceId, token, { snoozeId: crypto.randomUUID(), fireAt: tenMinutes() })).status).toBe(201)
    })

    it('holds under concurrent requests: 25 new ids at once leave exactly 20 rows', async () => {
      const { deviceId, token } = await register()
      const responses = await Promise.all(
        Array.from({ length: 25 }, () => postSnooze(deviceId, token, { snoozeId: crypto.randomUUID(), fireAt: tenMinutes() })),
      )
      const statuses = responses.map((r) => r.status)
      expect(statuses.filter((s) => s === 201)).toHaveLength(LIMITS.maxPendingSnoozes)
      expect(statuses.filter((s) => s === 400)).toHaveLength(5)
      expect(await allSnoozes()).toHaveLength(LIMITS.maxPendingSnoozes)
    })
  })

  describe('auth', () => {
    const body = () => ({ snoozeId: crypto.randomUUID(), fireAt: tenMinutes() })

    it('without a token -> 401 unauthorized and nothing is created', async () => {
      const { deviceId } = await register()
      await expectError(await postSnooze(deviceId, undefined, body()), 401, 'unauthorized')
      expect(await allSnoozes()).toEqual([])
    })

    it("with another phone's token -> 404 not_found and nothing is created", async () => {
      const mine = await register()
      const theirs = await register()
      await expectError(await postSnooze(theirs.deviceId, mine.token, body()), 404, 'not_found')
      expect(await allSnoozes()).toEqual([])
    })

    it('an unknown device id -> 404 not_found', async () => {
      const { token } = await register()
      await expectError(await postSnooze(crypto.randomUUID(), token, body()), 404, 'not_found')
    })

    it('refreshes last_seen_at like every authenticated call', async () => {
      const { deviceId, token } = await register()
      await env.DB.prepare('UPDATE devices SET last_seen_at = 0 WHERE id = ?').bind(deviceId).run()
      await postSnooze(deviceId, token, body())
      const row = await env.DB.prepare('SELECT last_seen_at FROM devices WHERE id = ?').bind(deviceId).first<{ last_seen_at: number }>()
      expect(row?.last_seen_at).toBeGreaterThan(0)
    })
  })
})

describe('DELETE /v1/devices/:id/snoozes/:snoozeId', () => {
  it('-> 204, and 204 again when it is already gone', async () => {
    const { deviceId, token } = await register()
    const [snoozeId] = await insertSnoozes(deviceId, 1)

    const first = await deleteSnooze(deviceId, token, snoozeId)
    expect(first.status).toBe(204)
    expect(await first.text()).toBe('')
    expect(await allSnoozes()).toEqual([])

    expect((await deleteSnooze(deviceId, token, snoozeId)).status).toBe(204)
  })

  it('204 for an id that never existed, including one that is not a UUID', async () => {
    const { deviceId, token } = await register()
    expect((await deleteSnooze(deviceId, token, crypto.randomUUID())).status).toBe(204)
    expect((await deleteSnooze(deviceId, token, 'not-a-uuid')).status).toBe(204)
  })

  it('deletes only the named snooze', async () => {
    const { deviceId, token } = await register()
    const [keep, drop] = await insertSnoozes(deviceId, 2)
    await deleteSnooze(deviceId, token, drop)
    expect((await allSnoozes()).map((r) => r.id)).toEqual([keep])
  })

  it("a device cannot delete another device's snooze", async () => {
    const mine = await register()
    const theirs = await register()
    const [theirId] = await insertSnoozes(theirs.deviceId, 1)

    const res = await deleteSnooze(mine.deviceId, mine.token, theirId)

    expect(res.status).toBe(204)
    expect(await allSnoozes()).toEqual([expect.objectContaining({ id: theirId, device_id: theirs.deviceId })])
  })

  it('finds a snooze by the upper-case form of its id', async () => {
    const { deviceId, token } = await register()
    const [snoozeId] = await insertSnoozes(deviceId, 1)
    expect((await deleteSnooze(deviceId, token, snoozeId.toUpperCase())).status).toBe(204)
    expect(await allSnoozes()).toEqual([])
  })

  describe('auth', () => {
    it('without a token -> 401 unauthorized and the snooze stays', async () => {
      const { deviceId } = await register()
      const [snoozeId] = await insertSnoozes(deviceId, 1)
      await expectError(await deleteSnooze(deviceId, undefined, snoozeId), 401, 'unauthorized')
      expect(await allSnoozes()).toHaveLength(1)
    })

    it("with another phone's token -> 404 not_found and the snooze stays", async () => {
      const mine = await register()
      const theirs = await register()
      const [theirId] = await insertSnoozes(theirs.deviceId, 1)
      await expectError(await deleteSnooze(theirs.deviceId, mine.token, theirId), 404, 'not_found')
      expect(await allSnoozes()).toHaveLength(1)
    })

    it('an unknown device id -> 404 not_found', async () => {
      const { token } = await register()
      await expectError(await deleteSnooze(crypto.randomUUID(), token, crypto.randomUUID()), 404, 'not_found')
    })
  })

  it('deleting the device removes its snoozes too', async () => {
    const { deviceId, token } = await register()
    await insertSnoozes(deviceId, 3)
    expect((await SELF.fetch(`https://api.test/v1/devices/${deviceId}`, { method: 'DELETE', headers: { authorization: bearer(token) } })).status).toBe(204)
    expect(await allSnoozes()).toEqual([])
  })
})

describe('isFireAtInRange', () => {
  const now = 1_800_000_000_000

  it('is inclusive at both ends', () => {
    expect(isFireAtInRange(now + LIMITS.snoozeMinAheadMs, now)).toBe(true)
    expect(isFireAtInRange(now + LIMITS.snoozeMaxAheadMs, now)).toBe(true)
  })

  it('is false one millisecond outside either end', () => {
    expect(isFireAtInRange(now + LIMITS.snoozeMinAheadMs - 1, now)).toBe(false)
    expect(isFireAtInRange(now + LIMITS.snoozeMaxAheadMs + 1, now)).toBe(false)
  })

  it('is true in the middle and false for the past', () => {
    expect(isFireAtInRange(now + 600_000, now)).toBe(true)
    expect(isFireAtInRange(now - 1, now)).toBe(false)
  })
})

describe('createSnooze', () => {
  it("returns 'created', then 'exists' for the same id from either phone", async () => {
    const a = await register()
    const b = await register()
    const id = crypto.randomUUID()
    expect(await createSnooze(env.DB, { id, deviceId: a.deviceId, fireAt: 1 })).toBe('created')
    expect(await createSnooze(env.DB, { id, deviceId: a.deviceId, fireAt: 2 })).toBe('exists')
    expect(await createSnooze(env.DB, { id, deviceId: b.deviceId, fireAt: 3 })).toBe('exists')
    expect(await allSnoozes()).toEqual([{ id, device_id: a.deviceId, fire_at: 1 }])
  })

  it("returns 'limit' for a new id at 20 pending, but 'exists' for a known id", async () => {
    const { deviceId } = await register()
    const ids = await insertSnoozes(deviceId, LIMITS.maxPendingSnoozes)
    expect(await createSnooze(env.DB, { id: crypto.randomUUID(), deviceId, fireAt: 1 })).toBe('limit')
    expect(await createSnooze(env.DB, { id: ids[0], deviceId, fireAt: 1 })).toBe('exists')
  })
})

describe('dueSnoozes', () => {
  const base = 1_700_000_000_000

  async function seed() {
    const a = await register()
    const b = await register()
    const rows = [
      { id: crypto.randomUUID(), deviceId: b.deviceId, fireAt: base - 2_000 },
      { id: crypto.randomUUID(), deviceId: a.deviceId, fireAt: base - 3_000 },
      { id: crypto.randomUUID(), deviceId: a.deviceId, fireAt: base },
      { id: crypto.randomUUID(), deviceId: a.deviceId, fireAt: base - 1_000 },
      { id: crypto.randomUUID(), deviceId: b.deviceId, fireAt: base + 1 },
      { id: crypto.randomUUID(), deviceId: b.deviceId, fireAt: base + 60_000 },
    ]
    await env.DB.batch(rows.map((r) => env.DB.prepare('INSERT INTO snoozes (id, device_id, fire_at) VALUES (?, ?, ?)').bind(r.id, r.deviceId, r.fireAt)))
    return rows
  }

  it('returns rows with fire_at <= now (inclusive), oldest first, as plain {id, device_id, fire_at}', async () => {
    const rows = await seed()
    const due = await dueSnoozes(env.DB, base, 100)
    expect(due).toEqual(
      [rows[1], rows[0], rows[3], rows[2]].map((r) => ({ id: r.id, device_id: r.deviceId, fire_at: r.fireAt })),
    )
  })

  it('respects the limit and keeps the oldest', async () => {
    const rows = await seed()
    const due = await dueSnoozes(env.DB, base, 2)
    expect(due.map((r) => r.id)).toEqual([rows[1].id, rows[0].id])
  })

  it('returns nothing when none are due', async () => {
    await seed()
    expect(await dueSnoozes(env.DB, base - 10_000, 100)).toEqual([])
  })
})

// A fake that fails on any use, to show a code path never reaches the database.
const untouchableDb = new Proxy({}, {
  get() {
    throw new Error('the database must not be used')
  },
}) as unknown as D1Database

const insertWithIds = (deviceId: string, ids: string[]) =>
  env.DB.batch(ids.map((id) => env.DB.prepare('INSERT INTO snoozes (id, device_id, fire_at) VALUES (?, ?, ?)').bind(id, deviceId, 1)))

describe('deleteSnoozeStatements', () => {
  it('returns no statements for an empty list, without touching the database', () => {
    expect(deleteSnoozeStatements(untouchableDb, [])).toEqual([])
  })

  it('returns one statement per 100 ids: 250 ids give 3, 100 give 1, 101 give 2', () => {
    const ids = (n: number) => Array.from({ length: n }, () => crypto.randomUUID())
    expect(deleteSnoozeStatements(env.DB, ids(250))).toHaveLength(3)
    expect(deleteSnoozeStatements(env.DB, ids(100))).toHaveLength(1)
    expect(deleteSnoozeStatements(env.DB, ids(101))).toHaveLength(2)
  })

  it('statements run in a db.batch and delete the listed rows', async () => {
    const { deviceId } = await register()
    const ids = Array.from({ length: 250 }, () => crypto.randomUUID())
    await insertWithIds(deviceId, ids)
    const [keep] = await insertSnoozes(deviceId, 1)

    await env.DB.batch(deleteSnoozeStatements(env.DB, ids))

    expect((await allSnoozes()).map((r) => r.id)).toEqual([keep])
  })

  it('shares one db.batch with other statements, which is what the sweep needs', async () => {
    const { deviceId } = await register()
    const [gone, kept] = await insertSnoozes(deviceId, 2)
    await env.DB.prepare('UPDATE devices SET failure_count = 5 WHERE id = ?').bind(deviceId).run()

    await env.DB.batch([
      env.DB.prepare('UPDATE devices SET failure_count = 0 WHERE id = ?').bind(deviceId),
      ...deleteSnoozeStatements(env.DB, [gone]),
    ])

    expect((await allSnoozes()).map((r) => r.id)).toEqual([kept])
    const row = await env.DB.prepare('SELECT failure_count FROM devices WHERE id = ?').bind(deviceId).first<{ failure_count: number }>()
    expect(row?.failure_count).toBe(0)
  })
})

describe('deleteSnoozes', () => {
  it('does not query the database for an empty list', async () => {
    await expect(deleteSnoozes(untouchableDb, [])).resolves.toBeUndefined()
  })

  it('deletes exactly the listed ids, ignoring unknown ones', async () => {
    const { deviceId } = await register()
    const ids = await insertSnoozes(deviceId, 4)
    await deleteSnoozes(env.DB, [ids[0], ids[2], crypto.randomUUID()])
    expect((await allSnoozes()).map((r) => r.id).sort()).toEqual([ids[1], ids[3]].sort())
  })

  it('handles more ids than D1 allows bound parameters in one statement', async () => {
    const { deviceId } = await register()
    const ids = Array.from({ length: 250 }, () => crypto.randomUUID())
    await insertWithIds(deviceId, ids)
    const [keep] = await insertSnoozes(deviceId, 1)
    await deleteSnoozes(env.DB, ids)
    expect((await allSnoozes()).map((r) => r.id)).toEqual([keep])
  })
})

