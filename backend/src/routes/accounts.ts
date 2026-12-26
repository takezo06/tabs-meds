import { fromBase64Url, isSealed, isUsername, normalizeUsername, toBase64Url } from '@tabs-meds/shared'
import type { Sealed, SessionResponse } from '@tabs-meds/shared'
import { Hono } from 'hono'
import type { Context } from 'hono'
import { hashToken, newToken } from '../crypto/token'
import { deleteAccount, deleteSession, findVault, insertAccount, insertSession, updatePassword, updateRecovery } from '../db/accounts'
import type { Credential } from '../db/accounts'
import type { Env } from '../env'
import { readJson } from '../http/body'
import { apiError } from '../http/errors'
import { requireSession } from '../http/session'
import type { SessionEnv } from '../http/session'

// Accounts and sign-in (plans/accounts/contract.md, sections 2 and 5). The server gets keys derived
// on the phone, never a password or recovery code, and keeps only their SHA-256.

export const accounts = new Hono<{ Bindings: Env }>()
export const sessions = new Hono<{ Bindings: Env }>()
export const recovery = new Hono<{ Bindings: Env }>()
export const account = new Hono<SessionEnv>()
export const session = new Hono<SessionEnv>()

/** Room for the largest of the sealed keys, the keyring, after many key changes. */
const MAX_SEALED_KEY_CHARS = 4096

/**
 * The bytes of an unpadded base64url string of exactly `size` bytes, or null. Encoding them again
 * must give the same text: the text is what gets hashed, so one key may have only one spelling.
 */
function bytesOf(value: unknown, size: number): Uint8Array | null {
  if (typeof value !== 'string' || value.length !== Math.ceil((size * 4) / 3) || !/^[A-Za-z0-9_-]+$/.test(value)) return null
  const bytes = fromBase64Url(value)
  return toBase64Url(bytes) === value ? bytes : null
}

const isAuthKey = (value: unknown): value is string => bytesOf(value, 32) !== null
/** An uncompressed P-256 point: 0x04, then x and y. */
const isPublicKey = (value: unknown): value is string => bytesOf(value, 65)?.[0] === 4
const isSealedKey = (value: unknown): value is Sealed => isSealed(value, MAX_SEALED_KEY_CHARS)

function parseUsername(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const username = normalizeUsername(value)
  return isUsername(username) ? username : null
}

/** The 429 when this key has used up its tries, else null. No key is stored by us. */
async function limited(c: Context<{ Bindings: Env }>, key: string): Promise<Response | null> {
  const { success } = await c.env.AUTH_LIMITER.limit({ key })
  return success ? null : apiError(c, 429, 'rate_limited', 'Too many tries. Try again in a minute.')
}

const addressKey = (c: Context<{ Bindings: Env }>) => `ip:${c.req.header('CF-Connecting-IP') ?? 'unknown'}`

/** 201 with the token, which is shown this once; keep it out of every cache. */
function sessionStarted(c: Context<{ Bindings: Env }>, response: SessionResponse): Response {
  c.header('Cache-Control', 'no-store')
  return c.json(response, 201)
}

accounts.post('/', async (c) => {
  const tooMany = await limited(c, addressKey(c))
  if (tooMany) return tooMany

  const body = await readJson<Record<string, unknown>>(c, [
    'username', 'authKey', 'recoveryAuthKey', 'publicKey', 'wrappedKey', 'recoveryWrappedKey', 'sealedPrivateKey', 'sealedKeyring',
  ])
  if (body instanceof Response) return body
  const { authKey, recoveryAuthKey, publicKey, wrappedKey, recoveryWrappedKey, sealedPrivateKey, sealedKeyring } = body
  const username = parseUsername(body.username)
  if (!username) return apiError(c, 400, 'invalid_body', 'The username is not valid.')
  if (!isAuthKey(authKey) || !isAuthKey(recoveryAuthKey) || !isPublicKey(publicKey)) {
    return apiError(c, 400, 'invalid_body', 'A key is not valid.')
  }
  if (!isSealedKey(wrappedKey) || !isSealedKey(recoveryWrappedKey) || !isSealedKey(sealedPrivateKey) || !isSealedKey(sealedKeyring)) {
    return apiError(c, 400, 'invalid_body', 'A sealed key is not valid.')
  }

  const accountId = crypto.randomUUID()
  const token = newToken()
  const created = await insertAccount(c.env.DB, {
    id: accountId,
    username,
    authHash: await hashToken(authKey),
    recoveryHash: await hashToken(recoveryAuthKey),
    publicKey,
    wrappedKey,
    recoveryWrappedKey,
    sealedPrivateKey,
    sealedKeyring,
    sessionHash: await hashToken(token),
    nowMs: Date.now(),
  })
  if (!created) return apiError(c, 409, 'username_taken', 'That username is taken.')
  return sessionStarted(c, { token, vault: { accountId, username, publicKey, wrappedKey, sealedPrivateKey, sealedKeyring, keyringVersion: 1 } })
})

/**
 * Sign-in and recovery differ only in which key they take. An unknown username and a wrong key do the
 * same work and get the same answer, so neither shows whether a username exists.
 */
async function startSession(c: Context<{ Bindings: Env }>, credential: Credential, keyField: string): Promise<Response> {
  const tooManyHere = await limited(c, addressKey(c))
  if (tooManyHere) return tooManyHere

  const body = await readJson<Record<string, unknown>>(c, ['username', keyField])
  if (body instanceof Response) return body
  const username = parseUsername(body.username)
  const key = body[keyField]
  if (!username || !isAuthKey(key)) return apiError(c, 400, 'invalid_body', 'The username or key is not valid.')

  // Guesses at one account from many addresses.
  const tooManyForUser = await limited(c, `user:${username}`)
  if (tooManyForUser) return tooManyForUser

  const token = newToken()
  const vault = await insertSession(c.env.DB, credential, {
    username,
    hash: await hashToken(key),
    sessionHash: await hashToken(token),
    nowMs: Date.now(),
  })
  if (!vault) return apiError(c, 401, 'wrong_credentials', 'The username or password is wrong.')
  return sessionStarted(c, { token, vault })
}

sessions.post('/', (c) => startSession(c, 'password', 'authKey'))
recovery.post('/', (c) => startSession(c, 'recovery', 'recoveryAuthKey'))

// `/*` matches the bare path as well, so this covers every route below.
account.use('/*', requireSession)

account.get('/', async (c) => {
  const vault = await findVault(c.env.DB, c.var.account.id)
  // Deleted from another device since the session check.
  if (!vault) return apiError(c, 401, 'unauthorized', 'Sign in first.')
  c.header('Cache-Control', 'no-store')
  return c.json(vault)
})

account.put('/password', async (c) => {
  const body = await readJson<Record<string, unknown>>(c, ['authKey', 'wrappedKey'])
  if (body instanceof Response) return body
  const { authKey, wrappedKey } = body
  if (!isAuthKey(authKey) || !isSealedKey(wrappedKey)) return apiError(c, 400, 'invalid_body', 'A key is not valid.')

  const updated = await updatePassword(c.env.DB, c.var.account.id, {
    sessionHash: c.var.sessionHash,
    authHash: await hashToken(authKey),
    wrappedKey,
  })
  if (!updated) return apiError(c, 401, 'unauthorized', 'Sign in first.')
  return c.body(null, 204)
})

account.put('/recovery', async (c) => {
  const body = await readJson<Record<string, unknown>>(c, ['recoveryAuthKey', 'recoveryWrappedKey'])
  if (body instanceof Response) return body
  const { recoveryAuthKey, recoveryWrappedKey } = body
  if (!isAuthKey(recoveryAuthKey) || !isSealedKey(recoveryWrappedKey)) return apiError(c, 400, 'invalid_body', 'A key is not valid.')

  await updateRecovery(c.env.DB, c.var.account.id, { recoveryHash: await hashToken(recoveryAuthKey), recoveryWrappedKey })
  return c.body(null, 204)
})

account.delete('/', async (c) => {
  await deleteAccount(c.env.DB, c.var.account.id)
  return c.body(null, 204)
})

// Sign out. The check sits on the route, not on `/*`, which would also cover `/v1/session/device`.
session.delete('/', requireSession, async (c) => {
  await deleteSession(c.env.DB, c.var.sessionHash)
  return c.body(null, 204)
})
