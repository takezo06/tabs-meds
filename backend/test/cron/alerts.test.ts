import { env } from 'cloudflare:test'
import type { AlertSlot, TimeRule } from '@tabs-meds/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runAlerts } from '../../src/cron/alerts'
import { saveAlertState, takeInbox } from '../../src/db/alerts'
import { hashToken } from '../../src/crypto/token'
import type { Env } from '../../src/env'
import type { FetchFn } from '../../src/push/send'
import { api, makeAccount, makeLink } from '../helpers/account'
import { testVapid } from '../helpers/keys'

// 08:00 in Asia/Manila on 2026-12-05.
const SLOT = Date.UTC(2026, 11, 5, 0, 0, 0)
const MINUTE = 60_000
const HOUR = 3_600_000
const EIGHT: TimeRule[] = [{ kind: 'daily', times: ['08:00'], startDate: '2026-01-01' }]
const ZONE = 'Asia/Manila'

let testEnv: Env
type Account = Awaited<ReturnType<typeof makeAccount>>

beforeEach(async () => {
  const vapid = await testVapid()
  testEnv = { ...env, VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateJwk }
  vi.spyOn(console, 'log').mockImplementation(() => {})
  await env.DB.batch(['accounts', 'devices'].map((table) => env.DB.prepare(`DELETE FROM ${table}`)))
})
afterEach(() => vi.restoreAllMocks())

/** A phone on the account's session. */
async function phone(account: Account, id: string = crypto.randomUUID()): Promise<string> {
  await env.DB.prepare(
    `INSERT OR IGNORE INTO devices (id, token_hash, endpoint, p256dh, auth, time_zone, created_at, last_seen_at)
     VALUES (?, ?, ?, 'P', 'A', ?, 0, 0)`,
  )
    .bind(id, await hashToken(id), `https://fcm.googleapis.com/fcm/send/${id}`, ZONE)
    .run()
  await env.DB.prepare('UPDATE sessions SET device_id = ? WHERE token_hash = ?').bind(id, await hashToken(account.token)).run()
  return id
}

/** Another signed-in device of the same account, with its own phone. */
async function extraPhone(account: Account): Promise<void> {
  const token = crypto.randomUUID()
  await env.DB.prepare('INSERT INTO sessions (token_hash, account_id, created_at, last_seen_at) VALUES (?, ?, 0, 0)')
    .bind(await hashToken(token), account.id)
    .run()
  await phone({ ...account, token })
}

async function watched(o: { slots?: AlertSlot[]; at?: number; rules?: TimeRule[] } = {}) {
  const person = await makeAccount()
  const caretaker = await makeAccount()
  const link = await makeLink(person.id, caretaker.id, { alerts: true })
  const device = await phone(caretaker)
  await report(person, o)
  return { person, caretaker, link, device }
}

const report = (person: Account, o: { slots?: AlertSlot[]; at?: number; rules?: TimeRule[] } = {}) =>
  saveAlertState(env.DB, person.id, { timeZone: ZONE, rules: o.rules ?? EIGHT, slots: o.slots ?? [], seq: 0, nowMs: o.at ?? SLOT - HOUR })

async function run(at: number, status = 201): Promise<string[]> {
  const urls: string[] = []
  const fetchFn: FetchFn = async (url, init) => {
    expect(init.body).toBeUndefined()
    urls.push(url)
    return new Response(null, { status })
  }
  await runAlerts(testEnv, at, fetchFn)
  return urls
}

const inbox = async () => (await env.DB.prepare('SELECT device_id, link_id, slot_at FROM alert_inbox ORDER BY slot_at').all()).results
const state = (person: Account) =>
  env.DB.prepare('SELECT next_slot_at, next_check_at FROM alert_state WHERE account_id = ?')
    .bind(person.id)
    .first<{ next_slot_at: number | null; next_check_at: number | null }>()

describe('runAlerts', () => {
  it('gives no ping for a dose taken in time, and moves on', async () => {
    const { person } = await watched()
    await report(person, { slots: [{ slotAt: SLOT, done: true }], at: SLOT + 10 * MINUTE })
    expect(await run(SLOT + HOUR)).toEqual([])
    expect((await state(person))?.next_slot_at).toBe(SLOT + 24 * HOUR)
  })

  it('pings once, at the first run after 60 minutes, and never again for that slot', async () => {
    const { person, link, device } = await watched()
    expect(await run(SLOT + HOUR - MINUTE)).toEqual([])
    expect(await run(SLOT + HOUR + 4 * MINUTE)).toHaveLength(1)
    expect(await inbox()).toEqual([{ device_id: device, link_id: link, slot_at: SLOT }])
    expect(await run(SLOT + HOUR + 9 * MINUTE)).toEqual([])
    await report(person, { at: SLOT + HOUR + 10 * MINUTE })
    expect(await run(SLOT + HOUR + 14 * MINUTE)).toEqual([])
  })

  it('counts a dose logged early', async () => {
    const { person } = await watched()
    await report(person, { slots: [{ slotAt: SLOT, done: true }], at: SLOT - 2 * HOUR })
    expect(await run(SLOT + HOUR)).toEqual([])
  })

  it('waits for a snooze, also one past 3 hours', async () => {
    const { person } = await watched()
    await report(person, { slots: [{ slotAt: SLOT, done: false, holdUntil: SLOT + 5 * HOUR }], at: SLOT + MINUTE })
    expect(await run(SLOT + HOUR)).toEqual([])
    expect(await run(SLOT + 5 * HOUR - MINUTE)).toEqual([])
    expect(await run(SLOT + 5 * HOUR)).toHaveLength(1)
  })

  it('moves the check to a hold that the stored check is behind', async () => {
    const { person } = await watched()
    await env.DB.prepare('UPDATE alert_state SET slots_json = ?')
      .bind(JSON.stringify([{ slotAt: SLOT, done: false, holdUntil: SLOT + 2 * HOUR }]))
      .run()
    expect(await run(SLOT + HOUR)).toEqual([])
    expect(await state(person)).toEqual({ next_slot_at: SLOT, next_check_at: SLOT + 2 * HOUR })
  })

  describe('a dose snoozed over and over, with another one due meanwhile', () => {
    const TWO: TimeRule[] = [{ kind: 'daily', times: ['08:00', '09:00'], startDate: '2026-01-01' }]
    const held: AlertSlot[] = [{ slotAt: SLOT, done: false, holdUntil: SLOT + 6 * HOUR }]

    it('still alerts for the later one when the snooze runs out', async () => {
      const { person } = await watched({ rules: TWO })
      await report(person, { rules: TWO, slots: held, at: SLOT + MINUTE })
      expect(await run(SLOT + 6 * HOUR)).toHaveLength(1)
      expect(await run(SLOT + 6 * HOUR + 5 * MINUTE)).toHaveLength(1)
      expect((await inbox()).map((r) => r.slot_at)).toEqual([SLOT, SLOT + HOUR])
    })

    it('still alerts for the later one when the snoozed one is logged', async () => {
      const { person } = await watched({ rules: TWO })
      await report(person, { rules: TWO, slots: held, at: SLOT + MINUTE })
      await report(person, { rules: TWO, slots: [{ slotAt: SLOT, done: true }], at: SLOT + 5.5 * HOUR })
      expect(await run(SLOT + 5.5 * HOUR + MINUTE)).toEqual([])
      expect(await run(SLOT + 5.5 * HOUR + 6 * MINUTE)).toHaveLength(1)
      expect((await inbox()).map((r) => r.slot_at)).toEqual([SLOT + HOUR])
    })

    it('stays silent about both when the cron was down after it', async () => {
      const { person } = await watched({ rules: TWO })
      await report(person, { rules: TWO, slots: held, at: SLOT + MINUTE })
      expect(await run(SLOT + 9 * HOUR + MINUTE)).toEqual([])
      expect(await run(SLOT + 9 * HOUR + 6 * MINUTE)).toEqual([])
      expect(await inbox()).toEqual([])
    })
  })

  it('says nothing about a slot the cron is more than 3 hours late for', async () => {
    const { person } = await watched()
    expect(await run(SLOT + 4 * HOUR + MINUTE)).toEqual([])
    expect(await inbox()).toEqual([])
    expect((await state(person))?.next_slot_at).toBe(SLOT + 24 * HOUR)
  })

  it('alerts nobody for a med added at 8:30 for 8:00', async () => {
    const person = await makeAccount()
    const caretaker = await makeAccount()
    await makeLink(person.id, caretaker.id, { alerts: true })
    await phone(caretaker)
    await report(person, { slots: [{ slotAt: SLOT, done: true }], at: SLOT + 30 * MINUTE })
    expect(await run(SLOT + HOUR)).toEqual([])
  })

  it('keeps a waiting slot when a med is edited', async () => {
    const { person } = await watched()
    await report(person, {
      rules: [{ kind: 'daily', times: ['08:00', '21:00'], startDate: '2026-01-01' }],
      at: SLOT + HOUR + 2 * MINUTE,
    })
    expect(await run(SLOT + HOUR + 4 * MINUTE)).toHaveLength(1)
  })

  it('does not pass over an earlier time added while a later one waits', async () => {
    const { person } = await watched({ at: SLOT + 2 * HOUR })
    await report(person, {
      rules: [{ kind: 'daily', times: ['08:00', '14:00'], startDate: '2026-01-01' }],
      at: SLOT + 3 * HOUR,
    })
    expect((await state(person))?.next_slot_at).toBe(SLOT + 6 * HOUR)
  })

  it.each([
    ['alerts off', { alerts: false }],
    ['a pending link', { alerts: true, status: 'pending' as const }],
  ])('gives nothing with %s, and forgets the account', async (_name, options) => {
    const person = await makeAccount()
    const caretaker = await makeAccount()
    await makeLink(person.id, caretaker.id, options)
    await phone(caretaker)
    await report(person)
    expect(await run(SLOT + HOUR)).toEqual([])
    expect(await inbox()).toEqual([])
    expect(await state(person)).toBeNull()
  })

  it('gives nothing from the inbox once alerts are off or the caretaker is removed', async () => {
    const { caretaker, link } = await watched()
    await run(SLOT + HOUR)
    const hash = await hashToken(caretaker.token)
    await env.DB.prepare('UPDATE links SET alerts = 0').run()
    expect(await takeInbox(env.DB, hash, caretaker.id)).toEqual([])
    await env.DB.prepare('DELETE FROM links WHERE id = ?').bind(link).run()
    expect(await inbox()).toEqual([])
    expect(await run(SLOT + 25 * HOUR)).toEqual([])
  })

  it('pings every phone of every caretaker, with a row each', async () => {
    const { person, caretaker } = await watched()
    await extraPhone(caretaker)
    const second = await makeAccount()
    await makeLink(person.id, second.id, { alerts: true })
    await phone(second)
    await extraPhone(second)
    expect(await run(SLOT + HOUR)).toHaveLength(4)
    expect(await inbox()).toHaveLength(4)
  })

  it('sends 60 due pings as 40 and then 20', async () => {
    const caretaker = await makeAccount()
    await phone(caretaker)
    for (let i = 1; i < 10; i++) await extraPhone(caretaker)
    // Six people, each watched by one caretaker of their own with 10 phones.
    for (let i = 0; i < 6; i++) {
      const person = await makeAccount()
      const own = i === 0 ? caretaker : await makeAccount()
      if (i > 0) {
        await phone(own)
        for (let j = 1; j < 10; j++) await extraPhone(own)
      }
      await makeLink(person.id, own.id, { alerts: true })
      await report(person)
    }
    expect(await run(SLOT + HOUR)).toHaveLength(40)
    expect(await run(SLOT + HOUR + 5 * MINUTE)).toHaveLength(20)
    expect(await run(SLOT + HOUR + 10 * MINUTE)).toHaveLength(0)
  })

  it('cuts one account with 50 phones to 40 and does not block the next', async () => {
    const large = await watched({ at: SLOT - 2 * HOUR })
    for (let i = 1; i < 50; i++) await extraPhone(large.caretaker)
    await env.DB.prepare('UPDATE alert_state SET next_check_at = next_check_at - 1').run()
    await watched()
    expect(await run(SLOT + HOUR)).toHaveLength(40)
    expect(await run(SLOT + HOUR + 5 * MINUTE)).toHaveLength(1)
  })

  it('deletes a phone that is gone and rows older than a day', async () => {
    const { device } = await watched()
    await run(SLOT + HOUR, 410)
    expect(await env.DB.prepare('SELECT id FROM devices WHERE id = ?').bind(device).first()).toBeNull()
    const other = await watched({ at: SLOT + 2 * HOUR })
    await env.DB.prepare('INSERT INTO alert_inbox (device_id, link_id, slot_at, created_at) VALUES (?, ?, ?, ?)')
      .bind(other.device, other.link, SLOT, SLOT)
      .run()
    await run(SLOT + 25 * HOUR + MINUTE)
    expect((await inbox()).filter((r) => r.slot_at === SLOT)).toEqual([])
  })

  it('a second person on a phone never reads the first one’s notes', async () => {
    const { caretaker, device } = await watched()
    await run(SLOT + HOUR)
    const next = await makeAccount()
    await phone(next, device)
    const linked = await api('/v1/session/device', { token: next.token, method: 'PUT', body: { deviceId: device, deviceToken: device } })
    expect(linked.status).toBe(204)
    const taken = await api('/v1/alerts/inbox/take', { token: next.token, method: 'POST' })
    expect(await taken.json()).toEqual({ alerts: [] })
    expect(await inbox()).toEqual([])
    expect(await takeInbox(env.DB, await hashToken(caretaker.token), caretaker.id)).toEqual([])
  })
})
