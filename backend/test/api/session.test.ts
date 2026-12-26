import { env } from 'cloudflare:test'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { hashToken } from '../../src/crypto/token'
import { requireSession, type SessionEnv } from '../../src/http/session'
import { makeAccount, makeLink } from '../helpers/account'

const app = new Hono<SessionEnv>()
app.use('*', requireSession)
app.get('/', (c) => c.json(c.var.account))

const get = (authorization?: string) => app.request('/', authorization === undefined ? {} : { headers: { Authorization: authorization } }, env)

const lastSeen = async (token: string) =>
  (await env.DB.prepare('SELECT last_seen_at AS at FROM sessions WHERE token_hash = ?').bind(await hashToken(token)).first<{ at: number }>())?.at

describe('requireSession', () => {
  it('lets a signed-in account through, as itself', async () => {
    const me = await makeAccount()
    await makeAccount()
    const res = await get(`Bearer ${me.token}`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ id: me.id, username: me.username })
  })

  it.each([undefined, 'Basic abc', 'Bearer ', 'Bearer not-a-session'])('answers 401 unauthorized to %s', async (header) => {
    const res = await get(header)
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: { code: 'unauthorized', message: 'Sign in first.' } })
  })

  it('refreshes last_seen_at at most once an hour', async () => {
    const { token } = await makeAccount()
    const hash = await hashToken(token)
    const set = (at: number) => env.DB.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?').bind(at, hash).run()

    const recent = Date.now() - 30 * 60_000
    await set(recent)
    await get(`Bearer ${token}`)
    expect(await lastSeen(token)).toBe(recent)

    await set(Date.now() - 2 * 3_600_000)
    await get(`Bearer ${token}`)
    expect(await lastSeen(token)).toBeGreaterThan(Date.now() - 60_000)
  })
})

describe('the accounts schema', () => {
  it('takes one link per direction, and none to oneself', async () => {
    const [ana, ben] = [await makeAccount(), await makeAccount()]
    await makeLink(ana.id, ben.id)
    await makeLink(ben.id, ana.id)
    await expect(makeLink(ana.id, ben.id)).rejects.toThrow(/UNIQUE/)
    await expect(makeLink(ana.id, ana.id)).rejects.toThrow(/CHECK/)
  })
})
