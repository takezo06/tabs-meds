import type { PushSubscriptionJSON } from '@tabs-meds/shared'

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

/**
 * Points the phone at a new push subscription (the browser rotated it). If another phone already
 * holds the new endpoint, that phone and its snoozes are deleted first, the same "holding the
 * endpoint is proof enough" rule as registration. `failure_count` is reset, because the failures
 * belonged to the old endpoint. One batch, so it is one transaction.
 */
export async function updateSubscription(db: D1Database, id: string, sub: PushSubscriptionJSON, nowMs: number): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM snoozes WHERE device_id IN (SELECT id FROM devices WHERE endpoint = ? AND id <> ?)').bind(sub.endpoint, id),
    db.prepare('DELETE FROM devices WHERE endpoint = ? AND id <> ?').bind(sub.endpoint, id),
    db
      .prepare('UPDATE devices SET endpoint = ?, p256dh = ?, auth = ?, failure_count = 0, last_seen_at = ? WHERE id = ?')
      .bind(sub.endpoint, sub.keys.p256dh, sub.keys.auth, nowMs, id),
  ])
}

/**
 * Replaces the phone's rules, time zone and next fire time, but only when `revision` is higher than
 * the stored one. The check is part of the UPDATE, so two PUTs racing each other cannot leave an
 * older revision in place. Returns whether anything was updated.
 */
export async function updateRules(
  db: D1Database,
  id: string,
  r: { revision: number; timeZone: string; rulesJson: string; nextFireAt: number | null; nowMs: number },
): Promise<boolean> {
  const result = await db
    .prepare(
      'UPDATE devices SET time_zone = ?, rules_json = ?, rules_revision = ?, next_fire_at = ?, last_seen_at = ? WHERE id = ? AND rules_revision < ?',
    )
    .bind(r.timeZone, r.rulesJson, r.revision, r.nextFireAt, r.nowMs, id, r.revision)
    .run()
  return result.meta.changes > 0
}

/** The phone's stored `next_fire_at`; null when nothing is scheduled (or the phone is gone). */
export async function storedNextFireAt(db: D1Database, id: string): Promise<number | null> {
  const row = await db.prepare('SELECT next_fire_at FROM devices WHERE id = ?').bind(id).first<{ next_fire_at: number | null }>()
  return row?.next_fire_at ?? null
}

/** Deletes the phone and its snoozes in one batch. */
export async function deleteDevice(db: D1Database, id: string): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM snoozes WHERE device_id = ?').bind(id),
    db.prepare('DELETE FROM devices WHERE id = ?').bind(id),
  ])
}
