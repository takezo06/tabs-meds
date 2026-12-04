import { LIMITS } from '@tabs-meds/shared'

/** D1 allows 100 bound parameters per statement. */
const MAX_IDS_PER_STATEMENT = 100

/**
 * Creates a pending snooze in one statement, so the 20-per-phone limit cannot be raced past.
 * The `id` primary key makes it idempotent: an id that already exists (for this phone or any other)
 * is left untouched and reported as 'exists', even when the phone is at its limit. The limit only
 * applies to new ids.
 */
export async function createSnooze(
  db: D1Database,
  s: { id: string; deviceId: string; fireAt: number },
): Promise<'created' | 'exists' | 'limit'> {
  const inserted = await db
    .prepare(
      `INSERT INTO snoozes (id, device_id, fire_at)
       SELECT ?, ?, ? WHERE (SELECT COUNT(*) FROM snoozes WHERE device_id = ?) < ?
       ON CONFLICT(id) DO NOTHING`,
    )
    .bind(s.id, s.deviceId, s.fireAt, s.deviceId, LIMITS.maxPendingSnoozes)
    .run()
  if (inserted.meta.changes > 0) return 'created'

  // Nothing was inserted: either the id was already there, or the phone is at its limit.
  return (await snoozeExists(db, s.id)) ? 'exists' : 'limit'
}

/** Whether a snooze with this id exists, for any phone. */
export async function snoozeExists(db: D1Database, id: string): Promise<boolean> {
  return (await db.prepare('SELECT 1 AS found FROM snoozes WHERE id = ?').bind(id).first()) !== null
}

/** Deletes one of this phone's snoozes. Another phone's snooze with the same id is not touched. */
export async function deleteSnooze(db: D1Database, deviceId: string, id: string): Promise<void> {
  await db.prepare('DELETE FROM snoozes WHERE id = ? AND device_id = ?').bind(id, deviceId).run()
}

/** Snoozes due at `nowMs` (`fire_at <= nowMs`), oldest first, at most `limit`. For the minute sweep. */
export async function dueSnoozes(
  db: D1Database,
  nowMs: number,
  limit: number,
): Promise<{ id: string; device_id: string; fire_at: number }[]> {
  const { results } = await db
    .prepare('SELECT id, device_id, fire_at FROM snoozes WHERE fire_at <= ? ORDER BY fire_at ASC, id ASC LIMIT ?')
    .bind(nowMs, limit)
    .all<{ id: string; device_id: string; fire_at: number }>()
  return results
}

/**
 * The statements that delete snoozes by id, `MAX_IDS_PER_STATEMENT` ids each; none for an empty
 * list. They are not run here, so the sweep can put them in the same `db.batch` as its other writes.
 */
export function deleteSnoozeStatements(db: D1Database, ids: string[]): D1PreparedStatement[] {
  const statements: D1PreparedStatement[] = []
  for (let i = 0; i < ids.length; i += MAX_IDS_PER_STATEMENT) {
    const chunk = ids.slice(i, i + MAX_IDS_PER_STATEMENT)
    statements.push(db.prepare(`DELETE FROM snoozes WHERE id IN (${chunk.map(() => '?').join(', ')})`).bind(...chunk))
  }
  return statements
}

/** Deletes snoozes by id in one batch. An empty list does not touch the database. */
export async function deleteSnoozes(db: D1Database, ids: string[]): Promise<void> {
  const statements = deleteSnoozeStatements(db, ids)
  if (statements.length > 0) await db.batch(statements)
}
