import { ACCOUNT_LIMITS, isPieceId, isSealed } from '@tabs-meds/shared'
import type { PullResponse, PutPiecesRequest, PutPiecesResponse } from '@tabs-meds/shared'
import { Hono } from 'hono'
import { pullPieces, putPieces } from '../db/pieces'
import type { PullCursor } from '../db/pieces'
import { hasOnlyKeys, isRecord, readJson } from '../http/body'
import { apiError } from '../http/errors'
import { requireSession } from '../http/session'
import type { SessionEnv } from '../http/session'

/** Mounted at /v1/sync. An account reads and writes its own pieces here and no one else's. */
export const sync = new Hono<SessionEnv>()
sync.use('*', requireSession)

/** `<seq>:<piece id>`, or empty for the start. Null when malformed. */
function parseCursor(text: string): PullCursor | null {
  if (text === '') return { seq: 0, id: '' }
  const [, seq, id] = /^(\d{1,15}):(.+)$/.exec(text) ?? []
  return seq !== undefined && isPieceId(id) ? { seq: Number(seq), id } : null
}

function parsePuts(value: unknown): PutPiecesRequest['puts'] | string {
  if (!Array.isArray(value)) return 'puts must be a list.'
  if (value.length > ACCOUNT_LIMITS.maxPiecesPerPut) return `At most ${ACCOUNT_LIMITS.maxPiecesPerPut} pieces can be sent at once.`
  const puts: PutPiecesRequest['puts'] = []
  for (const item of value as unknown[]) {
    if (!isRecord(item) || !hasOnlyKeys(item, ['id', 'baseVersion', 'sealed'])) return 'A piece has an unknown field.'
    const { id, baseVersion, sealed } = item
    if (!isPieceId(id)) return 'A piece id is not valid.'
    if (typeof baseVersion !== 'number' || !Number.isSafeInteger(baseVersion) || baseVersion < 0) return 'baseVersion must be a whole number from 0.'
    if (!isSealed(sealed, ACCOUNT_LIMITS.maxPieceChars)) return 'A sealed value is malformed or too long.'
    puts.push({ id, baseVersion, sealed })
  }
  if (new Set(puts.map((put) => put.id)).size !== puts.length) return 'A piece can appear only once.'
  return puts
}

sync.get('/', async (c) => {
  const given = c.req.query('cursor') ?? ''
  const after = parseCursor(given)
  if (!after) return apiError(c, 400, 'invalid_body', 'The cursor is not valid.')

  const page = await pullPieces(c.env.DB, c.var.account.id, after)
  // The account was deleted after the session check.
  if (!page) return apiError(c, 401, 'unauthorized', 'Sign in first.')
  const { last, ...rest } = page
  return c.json({ ...rest, cursor: last ? `${last.seq}:${last.id}` : given } satisfies PullResponse)
})

sync.put('/pieces', async (c) => {
  const body = await readJson<Record<string, unknown>>(c, ['puts'])
  if (body instanceof Response) return body
  const puts = parsePuts(body.puts)
  if (typeof puts === 'string') return apiError(c, 400, 'invalid_body', puts)

  const results = await putPieces(c.env.DB, c.var.account.id, puts, Date.now())
  if (results === 'limit') return apiError(c, 409, 'limit', 'This account is full.')
  return c.json({ results } satisfies PutPiecesResponse)
})
