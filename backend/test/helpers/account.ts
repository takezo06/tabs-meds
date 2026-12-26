import { env, SELF } from 'cloudflare:test'
import { toBase64Url } from '@tabs-meds/shared'
import { hashToken, newToken } from '../../src/crypto/token'
import { uniqueIp } from './register'

// Accounts and links written straight into D1, so the tests of one route file never need another's routes.

/** A well-formed sealed value (contract section 2) that opens for nobody. */
export function sealedFake(epoch = 0): string {
  const random = (size: number) => toBase64Url(crypto.getRandomValues(new Uint8Array(size)))
  return `1.${epoch}.${random(12)}.${random(32)}`
}

/** 65 bytes starting with 0x04, as an uncompressed P-256 point has them. Not a real point. */
export function publicKeyFake(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(65))
  bytes[0] = 4
  return toBase64Url(bytes)
}

/** A signed-in account. The username is random unless given. */
export async function makeAccount(username?: string): Promise<{ id: string; username: string; token: string; publicKey: string }> {
  const id = crypto.randomUUID()
  const name = username ?? `u${id.replace(/-/g, '').slice(0, 15)}`
  const token = newToken()
  const publicKey = publicKeyFake()
  const now = Date.now()
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO accounts (id, username, auth_hash, recovery_hash, public_key, wrapped_key, recovery_wrapped_key,
                             sealed_private_key, sealed_keyring, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, name, await hashToken(newToken()), await hashToken(newToken()), publicKey, sealedFake(), sealedFake(), sealedFake(), sealedFake(), now),
    env.DB.prepare('INSERT INTO sessions (token_hash, account_id, created_at, last_seen_at) VALUES (?, ?, ?, ?)').bind(await hashToken(token), id, now, now),
  ])
  return { id, username: name, token, publicKey }
}

/** A link in which `caretakerId` cares for `ownerId`: active, started by the caretaker, alerts off, with a grant, unless told otherwise. */
export async function makeLink(
  ownerId: string,
  caretakerId: string,
  o: Partial<{ status: 'pending' | 'active'; startedBy: 'owner' | 'caretaker'; alerts: boolean; sealedKeyring: string | null }> = {},
): Promise<string> {
  const id = crypto.randomUUID()
  const status = o.status ?? 'active'
  const startedBy = o.startedBy ?? 'caretaker'
  // A pending link the caretaker started has no grant yet: only the owner can make one.
  const grant = o.sealedKeyring !== undefined ? o.sealedKeyring : status === 'pending' && startedBy === 'caretaker' ? null : sealedFake()
  await env.DB.prepare(
    `INSERT INTO links (id, owner_id, caretaker_id, started_by, status, sealed_keyring, alerts, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, ownerId, caretakerId, startedBy, status, grant, o.alerts ? 1 : 0, Date.now())
    .run()
  return id
}

/** A request to the Worker from an address of its own. `path` starts with /v1. GET, or PUT/POST as `method` says. */
export function api(path: string, o: { token?: string; method?: string; body?: unknown } = {}): Promise<Response> {
  const headers: Record<string, string> = { 'CF-Connecting-IP': uniqueIp() }
  if (o.token !== undefined) headers.Authorization = `Bearer ${o.token}`
  if (o.body !== undefined) headers['Content-Type'] = 'application/json'
  return SELF.fetch(`https://api.test${path}`, {
    method: o.method ?? 'GET',
    headers,
    ...(o.body === undefined ? {} : { body: JSON.stringify(o.body) }),
  })
}
