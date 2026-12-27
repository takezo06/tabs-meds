import { ACCOUNT_LIMITS, addDays, isRealDate, isUsername } from '@tabs-meds/shared'
import { Hono } from 'hono'
import { findAccount } from '../db/links'
import { readPersonPieces } from '../db/pieces'
import { apiError } from '../http/errors'
import { requireSession } from '../http/session'
import type { SessionEnv } from '../http/session'

/** Mounted at /v1/people: finding someone, and what a caretaker may read. Nothing here writes. */
export const people = new Hono<SessionEnv>()
people.use('*', requireSession)

// Exact usernames only: anything else would let someone list who is here.
people.get('/search', async (c) => {
  const username = c.req.query('username')
  if (!isUsername(username)) return apiError(c, 400, 'invalid_body', 'username is not valid.')
  const { success } = await c.env.SEARCH_LIMITER.limit({ key: c.var.account.id })
  if (!success) return apiError(c, 429, 'rate_limited', 'Too many requests. Try again in a minute.')

  const found = await findAccount(c.env.DB, username)
  // Nobody can be linked to themselves, so for this purpose they are not there.
  if (!found || found.accountId === c.var.account.id) return apiError(c, 404, 'not_found', 'Not found.')
  return c.json(found)
})

/** Every date from `from` to `to`, or null when that is backwards or more than a read may ask for. */
function datesBetween(from: string, to: string): string[] | null {
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1
  if (days < 1 || days > ACCOUNT_LIMITS.maxDaysPerRead) return null
  return Array.from({ length: days }, (_, i) => addDays(from, i))
}

people.get('/:linkId/pieces', async (c) => {
  const { from, to, meds } = c.req.query()
  const dates = isRealDate(from) && isRealDate(to) ? datesBetween(from, to) : null
  if (!dates) return apiError(c, 400, 'invalid_body', `from and to must be dates, in order, and cover at most ${ACCOUNT_LIMITS.maxDaysPerRead} days.`)
  if (meds !== undefined && meds !== '1') return apiError(c, 400, 'invalid_body', 'meds must be 1 or left out.')

  const ids = dates.map((date) => `day-${date}`)
  const pieces = await readPersonPieces(c.env.DB, c.var.account.id, c.req.param('linkId'), meds ? ['meds', ...ids] : ids)
  return pieces ? c.json(pieces) : apiError(c, 404, 'not_found', 'Not found.')
})
