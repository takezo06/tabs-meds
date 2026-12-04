export interface DeviceRow {
  id: string
  token_hash: string
  endpoint: string
  p256dh: string
  auth: string
  time_zone: string
  rules_json: string
  rules_revision: number
  next_fire_at: number | null
  failure_count: number
  created_at: number
  last_seen_at: number
}

/**
 * Registers a phone. If the endpoint is already registered (reinstall, lost storage), the old
 * device and its snoozes are removed in the same batch, which D1 runs as one transaction.
 */
export async function insertOrReplaceDevice(
  db: D1Database,
  d: { id: string; tokenHash: string; endpoint: string; p256dh: string; auth: string; timeZone: string; nowMs: number },
): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM snoozes WHERE device_id IN (SELECT id FROM devices WHERE endpoint = ?)').bind(d.endpoint),
    db.prepare('DELETE FROM devices WHERE endpoint = ?').bind(d.endpoint),
    db
      .prepare(
        'INSERT INTO devices (id, token_hash, endpoint, p256dh, auth, time_zone, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(d.id, d.tokenHash, d.endpoint, d.p256dh, d.auth, d.timeZone, d.nowMs, d.nowMs),
  ])
}

/** The device with this id whose token hash matches, or null. */
export async function findDevice(db: D1Database, id: string, tokenHash: string): Promise<DeviceRow | null> {
  return db.prepare('SELECT * FROM devices WHERE id = ? AND token_hash = ?').bind(id, tokenHash).first<DeviceRow>()
}

/** Marks the phone as seen; the daily purge drops phones not seen for 180 days. */
export async function touchDevice(db: D1Database, id: string, nowMs: number): Promise<void> {
  await db.prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?').bind(nowMs, id).run()
}
