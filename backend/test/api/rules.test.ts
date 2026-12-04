import { env, SELF } from 'cloudflare:test'
import { LIMITS, nextFireAfter, validateRules } from '@tabs-meds/shared'
import type { ApiError, PutRulesResponse, TimeRule } from '@tabs-meds/shared'
import { beforeEach, describe, expect, it } from 'vitest'
import { updateRules } from '../../src/db/devices'
import { register } from '../helpers/register'

const rules: TimeRule[] = [{ kind: 'daily', times: ['08:00'], startDate: '2026-12-01' }]
const ruleAt = (time: string): TimeRule[] => [{ kind: 'daily', times: [time], startDate: '2026-12-01' }]

interface PutBody { revision?: unknown; timeZone?: unknown; rules?: unknown; [extra: string]: unknown }

function putRules(deviceId: string, token: string | undefined, body: PutBody | string): Promise<Response> {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (token) headers.authorization = `Bearer ${token}`
  return SELF.fetch(`https://api.test/v1/devices/${deviceId}/rules`, {
    method: 'PUT',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

const deviceRow = (id: string) => env.DB.prepare('SELECT * FROM devices WHERE id = ?').bind(id).first<Record<string, unknown>>()

async function expectError(res: Response, status: number, code: string): Promise<void> {
  expect(res.status).toBe(status)
  expect(((await res.json()) as ApiError).error.code).toBe(code)
}

// D1 state carries over between the tests of one file, so start each test from empty tables.
beforeEach(async () => {
  await env.DB.batch([env.DB.prepare('DELETE FROM snoozes'), env.DB.prepare('DELETE FROM devices')])
})

describe('PUT /v1/devices/:id/rules', () => {
  it('stores rules and returns nextFireAt from nextFireAfter', async () => {
    const { deviceId, token } = await register()
    const earliest = nextFireAfter(rules, 'Asia/Manila', Date.now())
    const before = Date.now()

    const res = await putRules(deviceId, token, { revision: 1, timeZone: 'Asia/Manila', rules })

    const latest = nextFireAfter(rules, 'Asia/Manila', Date.now())
    expect(res.status).toBe(200)
    const { nextFireAt } = (await res.json()) as PutRulesResponse
    expect(nextFireAt).not.toBeNull()
    expect([earliest, latest]).toContain(nextFireAt)

    const row = await deviceRow(deviceId)
    expect(row).toMatchObject({ rules_revision: 1, time_zone: 'Asia/Manila', next_fire_at: nextFireAt })
    expect(JSON.parse(row?.rules_json as string)).toEqual(rules)
    expect(row?.last_seen_at).toBeGreaterThanOrEqual(before)
  })

  it('stores the clean copy that validateRules returns', async () => {
    const { deviceId, token } = await register()
    const weekdays: TimeRule[] = [
      { kind: 'weekdays', days: [1, 3], times: ['07:30', '19:00'], startDate: '2026-12-01', endDate: '2027-06-30' },
      { kind: 'interval', everyHours: 6, startTime: '06:00', startDate: '2026-12-01' },
    ]
    await putRules(deviceId, token, { revision: 1, timeZone: 'Europe/Berlin', rules: weekdays })
    const clean = validateRules(weekdays)
    expect(clean.ok).toBe(true)
    expect((await deviceRow(deviceId))?.rules_json).toBe(JSON.stringify(clean.ok ? clean.rules : null))
  })

  it('stores the canonical time zone name', async () => {
    const { deviceId, token } = await register()
    await putRules(deviceId, token, { revision: 1, timeZone: 'asia/manila', rules })
    expect((await deviceRow(deviceId))?.time_zone).toBe('Asia/Manila')
  })

  describe('revisions', () => {
    it('an older or equal revision is ignored with 200 and leaves the stored rules and time zone', async () => {
      const { deviceId, token } = await register()
      const first = await putRules(deviceId, token, { revision: 2, timeZone: 'Asia/Manila', rules: ruleAt('09:00') })
      const { nextFireAt: stored } = (await first.json()) as PutRulesResponse
      expect(stored).not.toBeNull()

      for (const [revision, time] of [[1, '08:00'], [2, '10:00']] as const) {
        const res = await putRules(deviceId, token, { revision, timeZone: 'Europe/Berlin', rules: ruleAt(time) })

        expect(res.status).toBe(200)
        expect(((await res.json()) as PutRulesResponse).nextFireAt).toBe(stored)
        const row = await deviceRow(deviceId)
        expect(row).toMatchObject({ rules_revision: 2, time_zone: 'Asia/Manila', next_fire_at: stored })
        expect(JSON.parse(row?.rules_json as string)).toEqual(ruleAt('09:00'))
      }
    })

    it('a higher revision replaces the stored rules, also when it skips numbers', async () => {
      const { deviceId, token } = await register()
      await putRules(deviceId, token, { revision: 1, timeZone: 'Asia/Manila', rules: ruleAt('09:00') })
      expect((await putRules(deviceId, token, { revision: 10, timeZone: 'Asia/Manila', rules: ruleAt('21:00') })).status).toBe(200)
      const row = await deviceRow(deviceId)
      expect(row?.rules_revision).toBe(10)
      expect(JSON.parse(row?.rules_json as string)).toEqual(ruleAt('21:00'))
    })

    it('the revision that arrives last is not the one that wins: the highest is kept', async () => {
      const { deviceId, token } = await register()
      const results = await Promise.all([
        putRules(deviceId, token, { revision: 6, timeZone: 'Asia/Manila', rules: ruleAt('06:00') }),
        putRules(deviceId, token, { revision: 5, timeZone: 'Asia/Manila', rules: ruleAt('05:00') }),
        putRules(deviceId, token, { revision: 4, timeZone: 'Asia/Manila', rules: ruleAt('04:00') }),
      ])
      expect(results.map((r) => r.status)).toEqual([200, 200, 200])
      const row = await deviceRow(deviceId)
      expect(row?.rules_revision).toBe(6)
      expect(JSON.parse(row?.rules_json as string)).toEqual(ruleAt('06:00'))
    })

    it.each<[string, unknown]>([
      ['0', 0],
      ['negative', -1],
      ['fractional (1.5)', 1.5],
      ['a string ("2")', '2'],
      ['null', null],
      ['a boolean', true],
      ['beyond the safe integers', 2 ** 53],
      ['missing', undefined],
    ])('revision %s -> 400 invalid_body and nothing changes', async (_label, revision) => {
      const { deviceId, token } = await register()
      await expectError(await putRules(deviceId, token, { revision, timeZone: 'Asia/Manila', rules }), 400, 'invalid_body')
      expect(await deviceRow(deviceId)).toMatchObject({ rules_revision: 0, rules_json: '[]', next_fire_at: null })
    })
  })

  it('a time zone change in the same PUT recomputes nextFireAt', async () => {
    const { deviceId, token } = await register()
    const manila = (await (await putRules(deviceId, token, { revision: 1, timeZone: 'Asia/Manila', rules })).json()) as PutRulesResponse

    const res = await putRules(deviceId, token, { revision: 2, timeZone: 'America/New_York', rules })

    const { nextFireAt } = (await res.json()) as PutRulesResponse
    expect(nextFireAt).not.toBe(manila.nextFireAt)
    const expected = nextFireAfter(rules, 'America/New_York', Date.now())
    expect(Math.abs((nextFireAt as number) - (expected as number))).toBeLessThan(24 * 3_600_000)
    expect(await deviceRow(deviceId)).toMatchObject({ time_zone: 'America/New_York', next_fire_at: nextFireAt })
  })

  describe('empty rules', () => {
    it('nextFireAt is null', async () => {
      const { deviceId, token } = await register()
      const res = await putRules(deviceId, token, { revision: 1, timeZone: 'Asia/Manila', rules: [] })
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ nextFireAt: null })
      expect(await deviceRow(deviceId)).toMatchObject({ rules_revision: 1, rules_json: '[]', next_fire_at: null })
    })

    it('clears rules that were scheduled before', async () => {
      const { deviceId, token } = await register()
      await putRules(deviceId, token, { revision: 1, timeZone: 'Asia/Manila', rules })
      expect((await deviceRow(deviceId))?.next_fire_at).not.toBeNull()

      expect(await (await putRules(deviceId, token, { revision: 2, timeZone: 'Asia/Manila', rules: [] })).json()).toEqual({ nextFireAt: null })
      expect(await deviceRow(deviceId)).toMatchObject({ rules_json: '[]', next_fire_at: null })
    })
  })

  describe('invalid rules -> 400 invalid_rules', () => {
    it('a time that is not HH:MM', async () => {
      const { deviceId, token } = await register()
      await expectError(
        await putRules(deviceId, token, { revision: 1, timeZone: 'Asia/Manila', rules: [{ kind: 'daily', times: ['8:00'], startDate: '2026-12-01' }] }),
        400,
        'invalid_rules',
      )
      expect(await deviceRow(deviceId)).toMatchObject({ rules_revision: 0, rules_json: '[]' })
    })

    it('a med name smuggled into a rule, and the message does not repeat it', async () => {
      const { deviceId, token } = await register()
      const res = await putRules(deviceId, token, {
        revision: 1,
        timeZone: 'Asia/Manila',
        rules: [{ ...rules[0], medName: 'Metformin' }],
      })
      expect(res.status).toBe(400)
      const text = await res.text()
      expect(JSON.parse(text).error.code).toBe('invalid_rules')
      expect(text).not.toContain('Metformin')
      expect(text).not.toContain('medName')
      expect(await deviceRow(deviceId)).toMatchObject({ rules_revision: 0, rules_json: '[]' })
    })

    it('rules that are not an array', async () => {
      const { deviceId, token } = await register()
      await expectError(await putRules(deviceId, token, { revision: 1, timeZone: 'Asia/Manila', rules: 'daily at 8' }), 400, 'invalid_rules')
    })

    it(`more than ${LIMITS.maxRules} rules`, async () => {
      const { deviceId, token } = await register()
      const tooMany = Array.from({ length: LIMITS.maxRules + 1 }, () => rules[0])
      await expectError(await putRules(deviceId, token, { revision: 1, timeZone: 'Asia/Manila', rules: tooMany }), 400, 'invalid_rules')
    })

    it('invalid rules are rejected even when the revision is old', async () => {
      const { deviceId, token } = await register()
      await putRules(deviceId, token, { revision: 5, timeZone: 'Asia/Manila', rules })
      await expectError(
        await putRules(deviceId, token, { revision: 1, timeZone: 'Asia/Manila', rules: [{ kind: 'daily', times: ['8:00'], startDate: '2026-12-01' }] }),
        400,
        'invalid_rules',
      )
    })
  })

  describe('invalid body -> 400 invalid_body', () => {
    it.each<[string, unknown]>([
      ['a bad time zone', 'Mars/Base'],
      ['a fixed-offset time zone (+08:00)', '+08:00'],
      ['a fixed-offset time zone (-23:59)', '-23:59'],
      ['an empty time zone', ''],
      ['a non-string time zone', 8],
      ['a missing time zone', undefined],
    ])('%s', async (_label, timeZone) => {
      const { deviceId, token } = await register()
      await expectError(await putRules(deviceId, token, { revision: 1, timeZone, rules }), 400, 'invalid_body')
      expect(await deviceRow(deviceId)).toMatchObject({ rules_revision: 0, rules_json: '[]', time_zone: 'Asia/Manila' })
    })

    it('an unknown field at the top level', async () => {
      const { deviceId, token } = await register()
      await expectError(await putRules(deviceId, token, { revision: 1, timeZone: 'Asia/Manila', rules, medName: 'Metformin' }), 400, 'invalid_body')
      expect(await deviceRow(deviceId)).toMatchObject({ rules_revision: 0, rules_json: '[]' })
    })

    it('missing rules', async () => {
      const { deviceId, token } = await register()
      await expectError(await putRules(deviceId, token, { revision: 1, timeZone: 'Asia/Manila' }), 400, 'invalid_body')
    })

    it.each([
      ['a JSON array', '[]'],
      ['a JSON string', '"rules"'],
      ['malformed JSON', '{"revision":'],
      ['an empty body', ''],
    ])('%s', async (_label, raw) => {
      const { deviceId, token } = await register()
      await expectError(await putRules(deviceId, token, raw), 400, 'invalid_body')
    })
  })

  describe('size', () => {
    it('the largest valid rule list (50 rules of 24 times, with weekdays) fits the 16 KB body limit', async () => {
      const { deviceId, token } = await register()
      const times = Array.from({ length: LIMITS.maxTimesPerRule }, (_, i) => `${String(i).padStart(2, '0')}:59`)
      const biggest: TimeRule[] = Array.from({ length: LIMITS.maxRules }, () => ({
        kind: 'weekdays',
        days: [0, 1, 2, 3, 4, 5, 6],
        times,
        startDate: '2026-12-01',
        endDate: '2027-12-01',
      }))
      const body = JSON.stringify({ revision: 1, timeZone: 'Asia/Manila', rules: biggest })
      expect(body.length).toBeLessThan(LIMITS.maxBodyBytes)

      const res = await putRules(deviceId, token, body)

      expect(res.status).toBe(200)
      expect(JSON.parse((await deviceRow(deviceId))?.rules_json as string)).toHaveLength(LIMITS.maxRules)
    })

    it('a body over 16 KB -> 413 invalid_body', async () => {
      const { deviceId, token } = await register()
      await expectError(await putRules(deviceId, token, { revision: 1, timeZone: 'Asia/Manila', rules, padding: 'x'.repeat(17_000) }), 413, 'invalid_body')
    })
  })

  describe('auth', () => {
    it('no token -> 401 unauthorized and nothing changes', async () => {
      const { deviceId } = await register()
      await expectError(await putRules(deviceId, undefined, { revision: 1, timeZone: 'Asia/Manila', rules }), 401, 'unauthorized')
      expect(await deviceRow(deviceId)).toMatchObject({ rules_revision: 0, rules_json: '[]' })
    })

    it("another phone's token -> 404 not_found and nothing changes", async () => {
      const mine = await register()
      const theirs = await register()
      await expectError(await putRules(theirs.deviceId, mine.token, { revision: 1, timeZone: 'Asia/Manila', rules }), 404, 'not_found')
      expect(await deviceRow(theirs.deviceId)).toMatchObject({ rules_revision: 0, rules_json: '[]' })
    })

    it('an unknown device id -> 404 not_found', async () => {
      const { token } = await register()
      await expectError(await putRules(crypto.randomUUID(), token, { revision: 1, timeZone: 'Asia/Manila', rules }), 404, 'not_found')
    })
  })

  it('leaves the subscription, the failure count and the snoozes alone', async () => {
    const { deviceId, token, endpoint } = await register()
    await env.DB.batch([
      env.DB.prepare('UPDATE devices SET failure_count = 3 WHERE id = ?').bind(deviceId),
      env.DB.prepare('INSERT INTO snoozes (id, device_id, fire_at) VALUES (?, ?, ?)').bind(crypto.randomUUID(), deviceId, Date.now() + 600_000),
    ])
    await putRules(deviceId, token, { revision: 1, timeZone: 'Asia/Manila', rules })
    expect(await deviceRow(deviceId)).toMatchObject({ endpoint, p256dh: 'P', auth: 'A', failure_count: 3 })
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM snoozes').first<{ n: number }>())?.n).toBe(1)
  })
})

describe('updateRules', () => {
  const args = (revision: number, time: string) => ({
    revision,
    timeZone: 'Asia/Manila',
    rulesJson: JSON.stringify(ruleAt(time)),
    nextFireAt: 1_800_000_000_000 + revision,
    nowMs: 1_700_000_000_000,
  })

  it('updates only when the revision is higher, and says whether it did', async () => {
    const { deviceId } = await register()
    expect(await updateRules(env.DB, deviceId, args(3, '09:00'))).toBe(true)
    expect(await updateRules(env.DB, deviceId, args(3, '10:00'))).toBe(false)
    expect(await updateRules(env.DB, deviceId, args(2, '11:00'))).toBe(false)
    expect(await deviceRow(deviceId)).toMatchObject({
      rules_revision: 3,
      rules_json: JSON.stringify(ruleAt('09:00')),
      next_fire_at: 1_800_000_000_003,
      last_seen_at: 1_700_000_000_000,
    })
    expect(await updateRules(env.DB, deviceId, args(4, '12:00'))).toBe(true)
  })

  it('stores a null nextFireAt', async () => {
    const { deviceId } = await register()
    await updateRules(env.DB, deviceId, { ...args(1, '09:00'), nextFireAt: 5 })
    expect(await updateRules(env.DB, deviceId, { ...args(2, '09:00'), nextFireAt: null })).toBe(true)
    expect((await deviceRow(deviceId))?.next_fire_at).toBeNull()
  })

  it('returns false for a device that does not exist', async () => {
    expect(await updateRules(env.DB, crypto.randomUUID(), args(1, '09:00'))).toBe(false)
  })
})
