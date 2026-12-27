import type { MiddlewareHandler } from 'hono'
import { hashToken } from '../crypto/token'
import type { Env } from '../env'
import { apiError } from './errors'

/** What `requireSession` leaves for the routes behind it. */
export interface SessionVars {
  account: { id: string; username: string }
  /** The session's own row key: hex SHA-256 of the bearer token. */
  sessionHash: string
}

/** For `new Hono<SessionEnv>()`. */
export type SessionEnv = { Bindings: Env; Variables: SessionVars }

/** `last_seen_at` only decides the 180-day purge, so one write an hour is plenty. */
const TOUCH_AFTER_MS = 3_600_000

/**
 * Bearer-token auth for a signed-in account. A missing, malformed, unknown or ended session is 401
 * with the same message, so a client treats them all as "signed out".
 */
export const requireSession: MiddlewareHandler<SessionEnv> = async (c, next) => {
  const token = /^Bearer ([A-Za-z0-9_-]+)$/.exec(c.req.header('Authorization') ?? '')?.[1]
  if (!token) return apiError(c, 401, 'unauthorized', 'Sign in first.')

  const sessionHash = await hashToken(token)
  const row = await c.env.DB.prepare(
    `SELECT a.id, a.username, s.last_seen_at FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE s.token_hash = ?`,
  )
    .bind(sessionHash)
    .first<{ id: string; username: string; last_seen_at: number }>()
  if (!row) return apiError(c, 401, 'unauthorized', 'Sign in first.')

  const now = Date.now()
  if (now - row.last_seen_at >= TOUCH_AFTER_MS) {
    await c.env.DB.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?').bind(now, sessionHash).run()
  }
  c.set('account', { id: row.id, username: row.username })
  c.set('sessionHash', sessionHash)
  await next()
}
