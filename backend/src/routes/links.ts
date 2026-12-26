import { ACCOUNT_LIMITS, isSealed, isUsername, LIMITS } from '@tabs-meds/shared'
import type { RemoveCaretakerRequest } from '@tabs-meds/shared'
import { Hono } from 'hono'
import type { Context } from 'hono'
import { acceptLink, createLink, deleteLink, findAccount, findLink, listLinks, removeCaretaker, setLinkAlerts } from '../db/links'
import type { Grant } from '../db/links'
import { hasOnlyKeys, isRecord, readJson } from '../http/body'
import { apiError } from '../http/errors'
import { requireSession } from '../http/session'
import type { SessionEnv } from '../http/session'

/**
 * Mounted at /v1/links. Every query is limited to links the signed-in account is part of, so
 * someone else's link id answers 404 like one that never existed.
 */
export const links = new Hono<SessionEnv>()
links.use('*', requireSession)

const notFound = (c: Context) => apiError(c, 404, 'not_found', 'Not found.')
const conflict = (c: Context) => apiError(c, 409, 'conflict', 'Something changed in the meantime. Refresh and try again.')

/** Room for some 200 key changes. */
const isKeyring = (value: unknown): value is string => isSealed(value, LIMITS.maxBodyBytes)
const isVersion = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 1

/** The grant in a body. 'none' when neither field is there, null when it is incomplete or malformed. */
function parseGrant(body: Record<string, unknown>): Grant | 'none' | null {
  if (!('sealedKeyring' in body) && !('keyringVersion' in body)) return 'none'
  const { sealedKeyring, keyringVersion } = body
  return isKeyring(sealedKeyring) && isVersion(keyringVersion) ? { sealedKeyring, keyringVersion } : null
}

links.get('/', async (c) => c.json({ links: await listLinks(c.env.DB, c.var.account.id) }))

links.post('/', async (c) => {
  const body = await readJson<Record<string, unknown>>(c, ['username', 'role', 'sealedKeyring', 'keyringVersion'])
  if (body instanceof Response) return body
  const { username, role } = body
  if (!isUsername(username)) return apiError(c, 400, 'invalid_body', 'username is not valid.')
  if (role !== 'caretaker' && role !== 'person') return apiError(c, 400, 'invalid_body', 'role must be caretaker or person.')
  // Only the watched person has a keyring to share, and must share it to ask.
  const grant = parseGrant(body)
  if (grant === null || (grant === 'none') !== (role === 'person')) {
    return apiError(c, 400, 'invalid_body', 'sealedKeyring and keyringVersion go with role caretaker, and only with it.')
  }

  const me = c.var.account.id
  const { success } = await c.env.SEARCH_LIMITER.limit({ key: me })
  if (!success) return apiError(c, 429, 'rate_limited', 'Too many requests. Try again in a minute.')

  const other = await findAccount(c.env.DB, username)
  if (!other || other.accountId === me) return notFound(c)

  const created = await createLink(c.env.DB, me, other.accountId, grant === 'none' ? null : grant, Date.now())
  if (created === 'missing') return notFound(c)
  if (created === 'exists') return apiError(c, 409, 'already_linked', 'You are already linked.')
  if (created === 'conflict') return conflict(c)
  if (created === 'limit') return apiError(c, 409, 'limit', 'One of you has reached the limit of links.')
  return c.json(created, 201)
})

links.post('/:id/accept', async (c) => {
  const body = await readJson<Record<string, unknown>>(c, ['sealedKeyring', 'keyringVersion'])
  if (body instanceof Response) return body

  const me = c.var.account.id
  const link = await findLink(c.env.DB, me, c.req.param('id'))
  // Whoever asked cannot also say yes.
  if (!link || link.status !== 'pending' || link.startedBy === 'me') return notFound(c)

  const grant = parseGrant(body)
  if (grant === null || (grant === 'none') !== (link.role === 'person')) {
    return apiError(c, 400, 'invalid_body', 'sealedKeyring and keyringVersion come from the watched person, and only from them.')
  }
  const accepted = await acceptLink(c.env.DB, me, link.linkId, grant === 'none' ? null : grant)
  if (accepted === 'missing') return notFound(c)
  if (accepted === 'conflict') return conflict(c)
  return c.json(accepted)
})

links.put('/:id/alerts', async (c) => {
  const body = await readJson<Record<string, unknown>>(c, ['alerts'])
  if (body instanceof Response) return body
  if (typeof body.alerts !== 'boolean') return apiError(c, 400, 'invalid_body', 'alerts must be true or false.')
  const done = await setLinkAlerts(c.env.DB, c.var.account.id, c.req.param('id'), body.alerts)
  return done ? c.body(null, 204) : notFound(c)
})

function parseRemoval(body: Record<string, unknown>): RemoveCaretakerRequest | null {
  const { keyringVersion, sealedKeyring, grants } = body
  if (!isVersion(keyringVersion) || !isKeyring(sealedKeyring) || !Array.isArray(grants)) return null
  const parsed: RemoveCaretakerRequest['grants'] = []
  for (const grant of grants as unknown[]) {
    if (!isRecord(grant) || !hasOnlyKeys(grant, ['linkId', 'sealedKeyring'])) return null
    if (typeof grant.linkId !== 'string' || !isKeyring(grant.sealedKeyring)) return null
    parsed.push({ linkId: grant.linkId, sealedKeyring: grant.sealedKeyring })
  }
  // More grants than anyone can have caretakers is no real request, and each one is a statement.
  if (parsed.length > ACCOUNT_LIMITS.maxCaretakers || new Set(parsed.map((g) => g.linkId)).size !== parsed.length) return null
  return { keyringVersion, sealedKeyring, grants: parsed }
}

links.post('/:id/remove', async (c) => {
  const body = await readJson<Record<string, unknown>>(c, ['keyringVersion', 'sealedKeyring', 'grants'])
  if (body instanceof Response) return body
  const removal = parseRemoval(body)
  if (!removal) return apiError(c, 400, 'invalid_body', 'The new keyring or its grants are not valid.')
  const result = await removeCaretaker(c.env.DB, c.var.account.id, c.req.param('id'), removal)
  if (result === 'missing') return notFound(c)
  return result === 'conflict' ? conflict(c) : c.body(null, 204)
})

links.delete('/:id', async (c) => {
  const result = await deleteLink(c.env.DB, c.var.account.id, c.req.param('id'))
  if (result === 'missing') return notFound(c)
  return result === 'conflict' ? conflict(c) : c.body(null, 204)
})
