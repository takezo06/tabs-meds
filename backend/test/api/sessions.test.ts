import { env, SELF } from 'cloudflare:test'
import type { SessionResponse, Vault } from '@tabs-meds/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hashToken, newToken } from '../../src/crypto/token'
import { api, makeAccount, sealedFake } from '../helpers/account'
import { uniqueIp } from '../helpers/register'

/** An account whose password and recovery keys the test knows. */
async function makeKnown() {
  const me = await makeAccount()
  const [authKey, recoveryAuthKey, recoveryWrappedKey] = [newToken(), newToken(), sealedFake()]
  await env.DB.prepare('UPDATE accounts SET auth_hash = ?, recovery_hash = ?, recovery_wrapped_key = ? WHERE id = ?')
    .bind(await hashToken(authKey), await hashToken(recoveryAuthKey), recoveryWrappedKey, me.id)
    .run()
  return { ...me, authKey, recoveryAuthKey, recoveryWrappedKey }
}

const post = (path: string, body: unknown) => api(path, { method: 'POST', body })
const vaultOf = async (token: string) => (await (await api('/v1/account', { token })).json()) as Vault
const sessionCount = async (id: string) =>
  (await env.DB.prepare('SELECT COUNT(*) AS n FROM sessions WHERE account_id = ?').bind(id).first<{ n: number }>())?.n

const lines: unknown[][] = []
beforeEach(() => {
  lines.length = 0
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void lines.push(args))
  }
})
afterEach(() => {
  vi.restoreAllMocks()
  expect(lines).toEqual([])
})

describe('POST /v1/sessions', () => {
  it('signs in with a session of its own, uncached and without hashes', async () => {
    const me = await makeKnown()
    const res = await post('/v1/sessions', { username: `@${me.username.toUpperCase()}`, authKey: me.authKey })
    expect(res.status).toBe(201)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    const text = await res.text()
    const { token, vault } = JSON.parse(text) as SessionResponse
    expect(token).not.toBe(me.token)
    expect(vault).toEqual(await vaultOf(me.token))
    expect(await vaultOf(token)).toEqual(vault)
    for (const secret of [await hashToken(me.authKey), await hashToken(me.recoveryAuthKey), await hashToken(token), me.recoveryWrappedKey]) {
      expect(text).not.toContain(secret)
    }
  })
})

describe('POST /v1/recovery', () => {
  it('signs in with the recovery-wrapped key, and the old password works until a new one is set', async () => {
    const me = await makeKnown()
    const res = await post('/v1/recovery', { username: me.username, recoveryAuthKey: me.recoveryAuthKey })
    expect(res.status).toBe(201)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    const { token, vault } = (await res.json()) as SessionResponse
    expect(vault).toEqual({ ...(await vaultOf(token)), wrappedKey: me.recoveryWrappedKey })

    const signIn = () => post('/v1/sessions', { username: me.username, authKey: me.authKey })
    expect((await signIn()).status).toBe(201)
    await api('/v1/account/password', { token, method: 'PUT', body: { authKey: newToken(), wrappedKey: sealedFake() } })
    expect((await signIn()).status).toBe(401)
  })
})

describe.each([
  ['/v1/sessions', 'authKey', 'recoveryAuthKey'],
  ['/v1/recovery', 'recoveryAuthKey', 'authKey'],
] as const)('POST %s', (path, field, otherField) => {
  it('gives the same 401 for an unknown username, a wrong key and the other kind of key', async () => {
    const me = await makeKnown()
    const attempts = [
      { username: `x${crypto.randomUUID().replace(/-/g, '').slice(0, 15)}`, [field]: me[field] },
      { username: me.username, [field]: newToken() },
      { username: me.username, [field]: me[otherField] },
    ]
    const bodies: string[] = []
    for (const body of attempts) {
      const res = await post(path, body)
      expect(res.status).toBe(401)
      bodies.push(await res.text())
    }
    expect(new Set(bodies).size).toBe(1)
    expect(JSON.parse(bodies[0] ?? '')).toMatchObject({ error: { code: 'wrong_credentials' } })
    expect(await sessionCount(me.id)).toBe(1)
  })

  it('refuses unknown, missing and malformed fields', async () => {
    const me = await makeKnown()
    const good = { username: me.username, [field]: me[field] }
    for (const body of [{ ...good, extra: 1 }, { username: me.username }, { ...good, username: 'a b' }, { ...good, [field]: 'short' }, []]) {
      const res = await post(path, body)
      expect(res.status).toBe(400)
      expect(await res.json()).toMatchObject({ error: { code: 'invalid_body' } })
    }
  })

  it('limits tries per username, whatever the address, right key or not', async () => {
    const [me, other] = [await makeKnown(), await makeKnown()]
    for (let i = 0; i < 10; i++) {
      const res = await post(path, { username: me.username, [field]: newToken() })
      expect(res.status).toBe(401)
      await res.text()
    }
    const res = await post(path, { username: me.username, [field]: me[field] })
    expect(res.status).toBe(429)
    expect(await res.json()).toMatchObject({ error: { code: 'rate_limited' } })
    expect((await post(path, { username: other.username, [field]: other[field] })).status).toBe(201)
  })

  it('limits tries per address', async () => {
    const ip = uniqueIp()
    const statuses: number[] = []
    for (let i = 0; i < 11; i++) {
      const res = await SELF.fetch(`https://api.test${path}`, { method: 'POST', headers: { 'CF-Connecting-IP': ip }, body: '{}' })
      statuses.push(res.status)
      await res.text()
    }
    expect(statuses).toEqual([...Array<number>(10).fill(400), 429])
  })
})

describe('DELETE /v1/session', () => {
  it('ends this session only', async () => {
    const me = await makeKnown()
    const { token } = (await (await post('/v1/sessions', { username: me.username, authKey: me.authKey })).json()) as SessionResponse
    expect((await api('/v1/session', { token, method: 'DELETE' })).status).toBe(204)
    expect((await api('/v1/account', { token })).status).toBe(401)
    expect((await api('/v1/account', { token: me.token })).status).toBe(200)
  })
})
