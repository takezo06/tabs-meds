import type { PushSubscriptionJSON } from '@tabs-meds/shared'
import type { PingResult } from '../push/send'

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

// --- Minute sweep (DESIGN.md 6.5) ---------------------------------------------------------------

/** The sweep deletes a phone on its 10th consecutive failed ping. */
export const MAX_CONSECUTIVE_FAILURES = 10

/** D1 allows 100 bound parameters per statement. */
const MAX_IDS_PER_STATEMENT = 100

/** Phones whose scheduled time has come (`next_fire_at <= nowMs`), oldest first, at most `limit`. */
export async function dueDevices(db: D1Database, nowMs: number, limit: number): Promise<DeviceRow[]> {
  const { results } = await db
    .prepare('SELECT * FROM devices WHERE next_fire_at <= ? ORDER BY next_fire_at ASC, id ASC LIMIT ?')
    .bind(nowMs, limit)
    .all<DeviceRow>()
  return results
}

/**
 * How many phones are due: those with `next_fire_at <= nowMs` or a snooze with `fire_at <= nowMs`,
 * each phone counted once. A UNION of two index lookups, so it reads only the due rows.
 */
export async function countDue(db: D1Database, nowMs: number): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM (
         SELECT id FROM devices WHERE next_fire_at <= ?
         UNION
         SELECT d.id FROM snoozes s JOIN devices d ON d.id = s.device_id WHERE s.fire_at <= ?
       )`,
    )
    .bind(nowMs, nowMs)
    .first<{ n: number }>()
  return row?.n ?? 0
}

/** The phones with these ids (ids that no longer exist are simply absent), `MAX_IDS_PER_STATEMENT` per query. */
export async function devicesByIds(db: D1Database, ids: string[]): Promise<DeviceRow[]> {
  const chunks: string[][] = []
  for (let i = 0; i < ids.length; i += MAX_IDS_PER_STATEMENT) chunks.push(ids.slice(i, i + MAX_IDS_PER_STATEMENT))
  const found = await Promise.all(
    chunks.map(
      async (chunk) =>
        (await db.prepare(`SELECT * FROM devices WHERE id IN (${chunk.map(() => '?').join(', ')})`).bind(...chunk).all<DeviceRow>()).results,
    ),
  )
  return found.flat()
}

/** Whether this ping result removes the phone: its subscription is gone, or this was the 10th failure in a row. */
export function removesDevice(result: PingResult | 'stale', failureCount: number): boolean {
  return result === 'gone' || (result === 'retry' && failureCount + 1 >= MAX_CONSECUTIVE_FAILURES)
}

/**
 * The statements that delete a phone and its snoozes, for the sweep's single batch. They only match
 * while the phone still holds `endpoint`: if the browser rotated the subscription while the ping was
 * in flight, the failure belongs to the old endpoint and the phone stays.
 */
export function deleteDeviceStatements(db: D1Database, id: string, endpoint: string): D1PreparedStatement[] {
  return [
    db.prepare('DELETE FROM snoozes WHERE device_id IN (SELECT id FROM devices WHERE id = ? AND endpoint = ?)').bind(id, endpoint),
    db.prepare('DELETE FROM devices WHERE id = ? AND endpoint = ?').bind(id, endpoint),
  ]
}

/**
 * The statements that delete every snooze due at `nowMs` or earlier for these phones, for the sweep's
 * single batch: one ping covers everything due for a phone, including due snoozes the sweep did not
 * load (the snooze query is limited). Snoozes that are not due yet are left alone. `MAX_IDS_PER_STATEMENT`
 * minus one phones per statement (`nowMs` takes a parameter too); none for an empty list.
 */
export function deleteDueSnoozesStatements(db: D1Database, deviceIds: string[], nowMs: number): D1PreparedStatement[] {
  const perStatement = MAX_IDS_PER_STATEMENT - 1
  const statements: D1PreparedStatement[] = []
  for (let i = 0; i < deviceIds.length; i += perStatement) {
    const chunk = deviceIds.slice(i, i + perStatement)
    statements.push(
      db.prepare(`DELETE FROM snoozes WHERE fire_at <= ? AND device_id IN (${chunk.map(() => '?').join(', ')})`).bind(nowMs, ...chunk),
    )
  }
  return statements
}

/**
 * The statements that record one sweep outcome for a phone, for the sweep's single batch. `device` is
 * the row as the sweep read it.
 * - `gone`, or a retry that is the 10th failure in a row: delete the phone (see `removesDevice`, which
 *   decides from the failure count that was read).
 * - `ok`: `failure_count = 0` and `last_seen_at = nowMs`. `retry`: `failure_count = failure_count + 1`,
 *   added in SQL so that a reset that landed while the ping was in flight (a subscription rotation) is
 *   not overwritten and overlapping runs both count. `stale`: neither.
 * - `nextFireAt` (when not undefined; null means nothing left to schedule) is stored only while
 *   `rules_revision` is still the one the sweep read, so a rules PUT that landed while the ping was in
 *   flight keeps its own `next_fire_at`.
 */
export function recordPingStatements(
  db: D1Database,
  device: Pick<DeviceRow, 'id' | 'endpoint' | 'rules_revision' | 'failure_count'>,
  r: { result: PingResult | 'stale'; nextFireAt?: number | null; nowMs: number },
): D1PreparedStatement[] {
  if (removesDevice(r.result, device.failure_count)) return deleteDeviceStatements(db, device.id, device.endpoint)

  const sets: string[] = []
  const values: (number | null)[] = []
  if (r.result === 'ok') {
    sets.push('failure_count = 0', 'last_seen_at = ?')
    values.push(r.nowMs)
  } else if (r.result === 'retry') {
    sets.push('failure_count = failure_count + 1')
  }
  if (r.nextFireAt !== undefined) {
    sets.push('next_fire_at = CASE WHEN rules_revision = ? THEN ? ELSE next_fire_at END')
    values.push(device.rules_revision, r.nextFireAt)
  }
  if (sets.length === 0) return []
  return [db.prepare(`UPDATE devices SET ${sets.join(', ')} WHERE id = ?`).bind(...values, device.id)]
}
