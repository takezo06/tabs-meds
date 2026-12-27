import { ACCOUNT_LIMITS } from '@tabs-meds/shared'
import type { Piece, PersonPiecesResponse, PullResponse, PutPiecesRequest, PutPiecesResponse } from '@tabs-meds/shared'

interface PieceRow { id: string; version: number; seq: number; sealed: string; updated_at: number }

const toPiece = (row: PieceRow): Piece => ({ id: row.id, version: row.version, sealed: row.sealed, updatedAt: row.updated_at })

/** Where a pull goes on: after the row with this `(seq, id)`. `{ seq: 0, id: '' }` is the start, since the first put has seq 1. */
export interface PullCursor { seq: number; id: string }

/**
 * One page of the account's pieces after the cursor, or null when the account is gone. A piece that
 * changes while someone is paging moves to a higher seq, so it comes up again instead of being missed.
 */
export async function pullPieces(db: D1Database, accountId: string, after: PullCursor): Promise<Omit<PullResponse, 'cursor'> & { last: PullCursor | null } | null> {
  const size = ACCOUNT_LIMITS.piecesPerPage
  const [account, page] = await db.batch([
    db.prepare('SELECT keyring_version, seq FROM accounts WHERE id = ?').bind(accountId),
    // One row more than a page tells whether there is another page.
    db
      .prepare(
        `SELECT id, version, seq, sealed, updated_at FROM pieces
         WHERE account_id = ? AND (seq, id) > (?, ?) ORDER BY seq, id LIMIT ?`,
      )
      .bind(accountId, after.seq, after.id, size + 1),
  ])
  const found = account!.results[0] as { keyring_version: number; seq: number } | undefined
  if (found === undefined) return null

  const read = page!.results as PieceRow[]
  const rows = read.slice(0, size)
  const last = rows.at(-1)
  return {
    pieces: rows.map(toPiece),
    last: last ? { seq: last.seq, id: last.id } : null,
    more: read.length > size,
    keyringVersion: found.keyring_version,
    seq: found.seq,
  }
}

/**
 * Stores pieces in one transaction. A piece whose `baseVersion` is not the stored version is left
 * alone and answered `ok: false`; the others still go in. 'limit' means a new piece would pass
 * `maxPiecesPerAccount`, and then nothing at all was stored.
 */
export async function putPieces(
  db: D1Database,
  accountId: string,
  puts: PutPiecesRequest['puts'],
  now: number,
): Promise<PutPiecesResponse | 'limit'> {
  // "Nothing new, I am in step": no seq to spend on it.
  if (puts.length === 0) {
    const row = await db
      .prepare('UPDATE accounts SET last_sync_at = ? WHERE id = ? RETURNING seq')
      .bind(now, accountId)
      .first<{ seq: number }>()
    return { results: [], seq: row?.seq ?? 0 }
  }

  const statements = puts.map((put) =>
    put.baseVersion === 0
      ? // Past the limit seq becomes NULL, which the column refuses, so the whole batch rolls back.
        // A piece that is already there is a version conflict, not a limit.
        db
          .prepare(
            `INSERT INTO pieces (account_id, id, version, seq, sealed, updated_at)
             SELECT a.id, ?2, 1,
                    CASE WHEN EXISTS (SELECT 1 FROM pieces WHERE account_id = a.id AND id = ?2)
                           OR (SELECT COUNT(*) FROM pieces WHERE account_id = a.id) < ?5
                         THEN a.seq END,
                    ?3, ?4
             FROM accounts a WHERE a.id = ?1
             ON CONFLICT (account_id, id) DO NOTHING
             RETURNING version`,
          )
          .bind(accountId, put.id, put.sealed, now, ACCOUNT_LIMITS.maxPiecesPerAccount)
      : db
          .prepare(
            `UPDATE pieces SET version = version + 1, sealed = ?3, updated_at = ?4,
                               seq = (SELECT seq FROM accounts WHERE id = ?1)
             WHERE account_id = ?1 AND id = ?2 AND version = ?5
             RETURNING version`,
          )
          .bind(accountId, put.id, put.sealed, now, put.baseVersion),
  )
  let results: D1Result[]
  try {
    results = await db.batch([
      db.prepare('UPDATE accounts SET seq = seq + 1, last_sync_at = ? WHERE id = ? RETURNING seq').bind(now, accountId),
      ...statements,
    ])
  } catch (error) {
    if (String(error).includes('NOT NULL constraint failed: pieces.seq')) return 'limit'
    throw error
  }
  const seq = (results[0]!.results[0] as { seq: number } | undefined)?.seq ?? 0
  return {
    results: puts.map(({ id }, i) => {
      const row = results[i + 1]!.results[0] as { version: number } | undefined
      return row ? { id, ok: true, version: row.version } : { id, ok: false }
    }),
    seq,
  }
}

/**
 * What a caretaker reads: the given pieces of the person they care for, newest day first. Null
 * unless `caretakerId` is the active caretaker of this very link. The check and the read are one
 * query, so access that ends takes the data with it. The LEFT JOIN keeps one row for a person who
 * has none of these pieces, which is not the same as having no access.
 */
export async function readPersonPieces(
  db: D1Database,
  caretakerId: string,
  linkId: string,
  pieceIds: string[],
): Promise<PersonPiecesResponse | null> {
  const { results } = await db
    .prepare(
      `SELECT o.last_sync_at, p.id, p.version, p.seq, p.sealed, p.updated_at
       FROM links l
       JOIN accounts o ON o.id = l.owner_id
       LEFT JOIN pieces p ON p.account_id = l.owner_id AND p.id IN (SELECT value FROM json_each(?))
       WHERE l.id = ? AND l.caretaker_id = ? AND l.status = 'active'
       ORDER BY p.id DESC`,
    )
    .bind(JSON.stringify(pieceIds), linkId, caretakerId)
    .all<{ last_sync_at: number | null } & (PieceRow | { [K in keyof PieceRow]: null })>()
  if (results.length === 0) return null

  const pieces = results.flatMap((row) => (row.id === null ? [] : [toPiece(row)]))
  return {
    meds: pieces.find((piece) => piece.id === 'meds') ?? null,
    days: pieces.filter((piece) => piece.id !== 'meds'),
    lastSyncAt: results[0]!.last_sync_at,
  }
}
