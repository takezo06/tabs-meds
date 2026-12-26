import { env, SELF } from 'cloudflare:test'
import type { CreateAccountRequest, SessionResponse, Vault } from '@tabs-meds/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hashToken, newToken } from '../../src/crypto/token'
import { api, makeAccount, makeLink, publicKeyFake, sealedFake } from '../helpers/account'
import { register, uniqueIp } from '../helpers/register'

const newUsername = () => `u${crypto.randomUUID().replace(/-/g, '').slice(0, 15)}`

const signUpBody = (overrides: Partial<CreateAccountRequest> = {}): CreateAccountRequest => ({
  username: newUsername(),
  authKey: newToken(),
  recoveryAuthKey: newToken(),
  publicKey: publicKeyFake(),
  wrappedKey: sealedFake(),
  recoveryWrappedKey: sealedFake(),
  sealedPrivateKey: sealedFake(),
  sealedKeyring: sealedFake(),
  ...overrides,
})

const signUp = (body: unknown) => api('/v1/accounts', { method: 'POST', body })
const signIn = (username: string, authKey: string) => api('/v1/sessions', { method: 'POST', body: { username, authKey } })
const recover = (username: string, recoveryAuthKey: string) => api('/v1/recovery', { method: 'POST', body: { username, recoveryAuthKey } })
const codeOf = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code
const count = async (sql: string, ...values: string[]) => (await env.DB.prepare(sql).bind(...values).first<{ n: number }>())?.n

const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => ({ level, lines: [] as unknown[][] }))
beforeEach(() => {
  for (const { level, lines } of logs) {
    lines.length = 0
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void lines.push(args))
  }
})
afterEach(() => {
  vi.restoreAllMocks()
  // Nothing here may log anything, in any test of this file.
  expect(logs.flatMap(({ lines }) => lines)).toEqual([])
})

describe('POST /v1/accounts', () => {
  it('creates the account, signs in, and stores only hashes', async () => {
    const body = signUpBody()
    const res = await signUp(body)
    expect(res.status).toBe(201)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    const { token, vault } = (await res.json()) as SessionResponse
    const row = await env.DB.prepare('SELECT * FROM accounts WHERE username = ?').bind(body.username).first<Record<string, unknown>>()
    expect(vault).toEqual({
      accountId: row?.id,
      username: body.username,
      publicKey: body.publicKey,
      wrappedKey: body.wrappedKey,
      sealedPrivateKey: body.sealedPrivateKey,
      sealedKeyring: body.sealedKeyring,
      keyringVersion: 1,
    })
    expect(row).toMatchObject({
      auth_hash: await hashToken(body.authKey),
      recovery_hash: await hashToken(body.recoveryAuthKey),
      recovery_wrapped_key: body.recoveryWrappedKey,
    })
    const stored = JSON.stringify([row, (await env.DB.prepare('SELECT * FROM sessions WHERE account_id = ?').bind(vault.accountId).all()).results])
    for (const secret of [token, body.authKey, body.recoveryAuthKey]) expect(stored).not.toContain(secret)
    expect(await (await api('/v1/account', { token })).json()).toEqual(vault)
  })

  it('normalizes the username', async () => {
    const username = newUsername()
    const res = await signUp(signUpBody({ username: ` @${username.toUpperCase()} ` }))
    expect(((await res.json()) as SessionResponse).vault.username).toBe(username)
  })

  it('answers 409 to a taken username and leaves the first account alone', async () => {
    const first = signUpBody()
    await signUp(first)
    const res = await signUp(signUpBody({ username: first.username.toUpperCase() }))
    expect(res.status).toBe(409)
    expect(await codeOf(res)).toBe('username_taken')
    expect((await signIn(first.username, first.authKey)).status).toBe(201)
  })

  it('lets one of two parallel sign-ups win', async () => {
    const username = newUsername()
    const statuses = (await Promise.all([signUp(signUpBody({ username })), signUp(signUpBody({ username }))])).map((r) => r.status)
    expect(statuses.sort()).toEqual([201, 409])
    expect(await count('SELECT COUNT(*) AS n FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE a.username = ?', username)).toBe(1)
  })

  const wrongPoint = `A${publicKeyFake().slice(1)}` // the first byte is no longer 0x04
  it.each<[string, Record<string, unknown>]>([
    ['an unknown field', { extra: 1 }],
    ['a short username', { username: 'ab' }],
    ['a username that is not text', { username: 7 }],
    ['a missing authKey', { authKey: undefined }],
    ['a short authKey', { authKey: newToken().slice(0, 42) }],
    ['a padded authKey', { authKey: `${newToken()}=` }],
    ['an authKey with stray last bits', { authKey: `${'A'.repeat(42)}B` }],
    ['a long recoveryAuthKey', { recoveryAuthKey: `${newToken()}AA` }],
    ['a public key of the wrong size', { publicKey: newToken() }],
    ['a public key that is not an uncompressed point', { publicKey: wrongPoint }],
    ['an unsealed wrappedKey', { wrappedKey: 'plain' }],
    ['an unsealed recoveryWrappedKey', { recoveryWrappedKey: null }],
    ['an unsealed sealedPrivateKey', { sealedPrivateKey: 'plain' }],
    ['a huge sealedKeyring', { sealedKeyring: `${sealedFake()}${'A'.repeat(4096)}` }],
  ])('refuses %s', async (_name, overrides) => {
    const res = await signUp({ ...signUpBody(), ...overrides })
    expect(res.status).toBe(400)
    expect(await codeOf(res)).toBe('invalid_body')
  })
})

describe('GET /v1/account', () => {
  it('gives my own vault only, uncached and without hashes', async () => {
    const [me, other] = [await makeAccount(), await makeAccount()]
    const res = await api('/v1/account', { token: me.token })
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    const vault = (await res.json()) as Vault
    expect(vault).toMatchObject({ accountId: me.id, username: me.username, publicKey: me.publicKey })
    expect(Object.keys(vault).sort()).toEqual(
      ['accountId', 'keyringVersion', 'publicKey', 'sealedKeyring', 'sealedPrivateKey', 'username', 'wrappedKey'],
    )
    const text = JSON.stringify(vault)
    const row = await env.DB.prepare('SELECT auth_hash, recovery_hash FROM accounts WHERE id = ?').bind(me.id).first<Record<string, string>>()
    for (const secret of [other.id, other.username, ...Object.values(row ?? {})]) expect(text).not.toContain(secret)
  })
})

describe('PUT /v1/account/password', () => {
  it('sets the new password and ends every session but this one', async () => {
    const body = signUpBody()
    const { token } = (await (await signUp(body)).json()) as SessionResponse
    const older = (await (await signIn(body.username, body.authKey)).json()) as SessionResponse
    const other = await makeAccount()

    const next = { authKey: newToken(), wrappedKey: sealedFake() }
    expect((await api('/v1/account/password', { token, method: 'PUT', body: next })).status).toBe(204)

    expect((await api('/v1/account', { token: older.token })).status).toBe(401)
    expect(((await (await api('/v1/account', { token })).json()) as Vault).wrappedKey).toBe(next.wrappedKey)
    expect((await api('/v1/account', { token: other.token })).status).toBe(200)
    expect((await signIn(body.username, body.authKey)).status).toBe(401)
    expect((await signIn(body.username, next.authKey)).status).toBe(201)
  })

  it('lets only one of two sessions racing each other set the password', async () => {
    const body = signUpBody()
    const a = (await (await signUp(body)).json()) as SessionResponse
    const b = (await (await signIn(body.username, body.authKey)).json()) as SessionResponse
    const put = (token: string) => api('/v1/account/password', { token, method: 'PUT', body: { authKey: newToken(), wrappedKey: sealedFake() } })
    const statuses = (await Promise.all([put(a.token), put(b.token)])).map((r) => r.status)
    expect(statuses.sort()).toEqual([204, 401])
  })
})

describe('PUT /v1/account/recovery', () => {
  it('replaces the recovery code and keeps the sessions', async () => {
    const body = signUpBody()
    const { token } = (await (await signUp(body)).json()) as SessionResponse
    const older = (await (await signIn(body.username, body.authKey)).json()) as SessionResponse
    const next = { recoveryAuthKey: newToken(), recoveryWrappedKey: sealedFake() }
    expect((await api('/v1/account/recovery', { token, method: 'PUT', body: next })).status).toBe(204)
    expect((await api('/v1/account', { token: older.token })).status).toBe(200)
    expect((await recover(body.username, body.recoveryAuthKey)).status).toBe(401)
    const res = await recover(body.username, next.recoveryAuthKey)
    expect(res.status).toBe(201)
    expect(((await res.json()) as SessionResponse).vault.wrappedKey).toBe(next.recoveryWrappedKey)
  })
})

describe('the signed-in account routes', () => {
  it.each([
    ['/v1/account/password', { authKey: newToken(), wrappedKey: sealedFake() }],
    ['/v1/account/recovery', { recoveryAuthKey: newToken(), recoveryWrappedKey: sealedFake() }],
  ])('PUT %s refuses an unknown, missing or malformed field and changes nothing', async (path, good) => {
    const { id, token } = await makeAccount()
    const read = () => env.DB.prepare('SELECT * FROM accounts WHERE id = ?').bind(id).first()
    const before = await read()
    const [key, sealed] = Object.keys(good) as [string, string]
    for (const body of [{ ...good, extra: 1 }, {}, { ...good, [key]: 'short' }, { ...good, [sealed]: 'plain' }]) {
      const res = await api(path, { token, method: 'PUT', body })
      expect(res.status).toBe(400)
      expect(await codeOf(res)).toBe('invalid_body')
    }
    expect(await read()).toEqual(before)
  })

  it.each([
    ['GET', '/v1/account'],
    ['PUT', '/v1/account/password'],
    ['PUT', '/v1/account/recovery'],
    ['DELETE', '/v1/account'],
    ['DELETE', '/v1/session'],
  ])('%s %s needs a session', async (method, path) => {
    for (const token of [undefined, newToken()]) {
      const res = await api(path, { method, ...(token === undefined ? {} : { token }) })
      expect(res.status).toBe(401)
      expect(await codeOf(res)).toBe('unauthorized')
    }
  })
})

describe('DELETE /v1/account', () => {
  it('removes everything about the account, and nothing else', async () => {
    const [me, ana, ben] = [await makeAccount(), await makeAccount(), await makeAccount()]
    const [phone, anasPhone] = [await register(), await register()]
    const watchedByAna = await makeLink(me.id, ana.id, { alerts: true })
    const caringForBen = await makeLink(ben.id, me.id, { alerts: true })
    const anaAndBen = await makeLink(ben.id, ana.id, { alerts: true })
    const piece = (id: string) =>
      env.DB.prepare(`INSERT INTO pieces (account_id, id, version, seq, sealed, updated_at) VALUES (?, 'meds', 1, 1, ?, 1)`).bind(id, sealedFake())
    const alertState = (id: string) =>
      env.DB.prepare(`INSERT INTO alert_state (account_id, revision, time_zone, rules_json, slots_json, next_check_at) VALUES (?, 1, 'UTC', '[]', '[]', 9e15)`).bind(id)
    const inbox = (deviceId: string, linkId: string) =>
      env.DB.prepare('INSERT INTO alert_inbox (device_id, link_id, slot_at, created_at) VALUES (?, ?, 1, 1)').bind(deviceId, linkId)
    await env.DB.batch([
      env.DB.prepare('UPDATE sessions SET device_id = ? WHERE account_id = ?').bind(phone.deviceId, me.id),
      piece(me.id), piece(ben.id), alertState(me.id), alertState(ben.id),
      inbox(anasPhone.deviceId, watchedByAna), inbox(phone.deviceId, caringForBen), inbox(anasPhone.deviceId, anaAndBen),
    ])

    expect((await api('/v1/account', { token: me.token, method: 'DELETE' })).status).toBe(204)

    expect((await api('/v1/account', { token: me.token })).status).toBe(401)
    expect(await count('SELECT COUNT(*) AS n FROM accounts WHERE id = ?', me.id)).toBe(0)
    for (const table of ['sessions', 'pieces', 'alert_state']) {
      expect(await count(`SELECT COUNT(*) AS n FROM ${table} WHERE account_id = ?`, me.id), table).toBe(0)
      if (table !== 'sessions') expect(await count(`SELECT COUNT(*) AS n FROM ${table} WHERE account_id = ?`, ben.id), table).toBe(1)
    }
    expect(await count('SELECT COUNT(*) AS n FROM links WHERE owner_id = ?1 OR caretaker_id = ?1', me.id)).toBe(0)
    expect(await count('SELECT COUNT(*) AS n FROM links WHERE id = ?', anaAndBen)).toBe(1)
    expect(await count('SELECT COUNT(*) AS n FROM alert_inbox WHERE link_id IN (?, ?)', watchedByAna, caringForBen)).toBe(0)
    expect(await count('SELECT COUNT(*) AS n FROM alert_inbox WHERE link_id = ?', anaAndBen)).toBe(1)
    expect((await api('/v1/account', { token: ana.token })).status).toBe(200)
    // Reminders work without an account, so the phone stays registered.
    expect(await count('SELECT COUNT(*) AS n FROM devices WHERE id = ?', phone.deviceId)).toBe(1)
  })
})

describe('the sign-up limit', () => {
  it('answers 429 to the 11th sign-up from one address, before reading the body', async () => {
    const ip = uniqueIp()
    const statuses: number[] = []
    let last = new Response()
    for (let i = 0; i < 11; i++) {
      last = await SELF.fetch('https://api.test/v1/accounts', { method: 'POST', headers: { 'CF-Connecting-IP': ip }, body: 'not json' })
      statuses.push(last.status)
      if (i < 10) await last.text()
    }
    expect(statuses).toEqual([...Array<number>(10).fill(400), 429])
    expect(await codeOf(last)).toBe('rate_limited')
  })
})
