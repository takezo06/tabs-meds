import { ACCOUNT_LIMITS, nextFireAfter, type AlertSlot, type TimeRule } from '@tabs-meds/shared'

// The "hasn't logged" alerts' tables. The server knows rules, a zone and which slots are logged:
// never what the dose is.

export interface AlertStateRow {
  account_id: string
  revision: number
  time_zone: string
  rules_json: string
  slots_json: string
  next_slot_at: number | null
  next_check_at: number | null
}

/**
 * When to look at `slotAt`: an hour after it, or later while it is snoozed. Never before `notBefore`,
 * when the slot ahead of it stopped waiting: one held up by a snooze is not one the cron was late for.
 */
export function checkAt(slots: readonly AlertSlot[], slotAt: number, notBefore = 0): number {
  const hold = slots.find((s) => s.slotAt === slotAt)?.holdUntil ?? 0
  return Math.max(slotAt + ACCOUNT_LIMITS.alertDelayMs, hold, notBefore)
}

/**
 * Stores a phone's report. The last to arrive wins, unless it is from a device that had not pulled
 * the newest pieces (`seq`): it would call a dose logged elsewhere not logged. False when it was not
 * stored; the device syncs and reports again. A slot that is waiting is kept while the rules
 * still have it, unless they now have an earlier one still to come, which must not be passed over.
 * The write only lands on the row as it was read, so a cron run that advanced the slot meanwhile is
 * not undone (which would alert it twice).
 */
export async function saveAlertState(
  db: D1Database,
  accountId: string,
  r: { timeZone: string; rules: TimeRule[]; slots: AlertSlot[]; seq: number; nowMs: number },
): Promise<boolean> {
  const fresh = nextFireAfter(r.rules, r.timeZone, r.nowMs - ACCOUNT_LIMITS.alertDelayMs)
  for (let attempt = 0; attempt < 3; attempt++) {
    const old = await db
      .prepare('SELECT revision, next_slot_at, next_check_at FROM alert_state WHERE account_id = ?')
      .bind(accountId)
      .first<Pick<AlertStateRow, 'revision' | 'next_slot_at' | 'next_check_at'>>()
    const waiting = old?.next_slot_at ?? null
    const kept = waiting !== null && nextFireAfter(r.rules, r.timeZone, waiting - 1) === waiting
    const slot = kept ? Math.min(waiting, fresh ?? waiting) : fresh
    // Until now the row was waiting for its old check, perhaps a snooze that has just been logged.
    const waitedUntil = Math.min(old?.next_check_at ?? 0, r.nowMs)
    const values = [r.timeZone, JSON.stringify(r.rules), JSON.stringify(r.slots), slot, slot === null ? null : checkAt(r.slots, slot, waitedUntil)]
    const statement = old
      ? db
          .prepare(
            `UPDATE alert_state SET revision = revision + 1, time_zone = ?, rules_json = ?, slots_json = ?, next_slot_at = ?, next_check_at = ?
             WHERE account_id = ? AND revision = ? AND next_slot_at IS ?
               AND (SELECT seq FROM accounts WHERE id = alert_state.account_id) <= ?`,
          )
          .bind(...values, accountId, old.revision, waiting, r.seq)
      : db
          .prepare(
            `INSERT INTO alert_state (time_zone, rules_json, slots_json, next_slot_at, next_check_at, account_id, revision)
             SELECT ?, ?, ?, ?, ?, id, 1 FROM accounts WHERE id = ? AND seq <= ?
             ON CONFLICT(account_id) DO NOTHING`,
          )
          .bind(...values, accountId, r.seq)
    if ((await statement.run()).meta.changes > 0) return true
  }
  return false
}

/** Accounts whose check has come, oldest first. */
export async function dueAlertStates(db: D1Database, nowMs: number, limit: number): Promise<AlertStateRow[]> {
  const { results } = await db
    .prepare('SELECT * FROM alert_state WHERE next_check_at <= ? ORDER BY next_check_at, account_id LIMIT ?')
    .bind(nowMs, limit)
    .all<AlertStateRow>()
  return results
}

/** One caretaker link with alerts on, and one phone of that caretaker (null when they have none). */
export interface AlertTarget {
  owner_id: string
  link_id: string
  device_id: string | null
  endpoint: string | null
}

export async function alertTargets(db: D1Database, ownerIds: string[]): Promise<AlertTarget[]> {
  const { results } = await db
    .prepare(
      `SELECT l.owner_id, l.id AS link_id, d.id AS device_id, d.endpoint
       FROM links l
       LEFT JOIN sessions s ON s.account_id = l.caretaker_id AND s.device_id IS NOT NULL
       LEFT JOIN devices d ON d.id = s.device_id
       WHERE l.status = 'active' AND l.alerts = 1 AND l.owner_id IN (SELECT value FROM json_each(?))
       ORDER BY l.created_at, l.id, d.id`,
    )
    .bind(JSON.stringify(ownerIds))
    .all<AlertTarget>()
  return results
}

/** Moves the row on, only while no report has replaced it since it was read. */
export function moveAlertStatement(db: D1Database, row: AlertStateRow, slot: number | null, check: number | null): D1PreparedStatement {
  return db
    .prepare('UPDATE alert_state SET next_slot_at = ?, next_check_at = ? WHERE account_id = ? AND revision = ?')
    .bind(slot, check, row.account_id, row.revision)
}

export function dropAlertStatement(db: D1Database, row: AlertStateRow): D1PreparedStatement {
  return db.prepare('DELETE FROM alert_state WHERE account_id = ? AND revision = ?').bind(row.account_id, row.revision)
}

export function inboxStatement(db: D1Database, deviceId: string, linkId: string, slotAt: number, nowMs: number): D1PreparedStatement {
  return db
    .prepare('INSERT OR IGNORE INTO alert_inbox (device_id, link_id, slot_at, created_at) VALUES (?, ?, ?, ?)')
    .bind(deviceId, linkId, slotAt, nowMs)
}

export function purgeInboxStatement(db: D1Database, before: number): D1PreparedStatement {
  return db.prepare('DELETE FROM alert_inbox WHERE created_at < ?').bind(before)
}

/**
 * Puts the phone on this session and no other, in one transaction. Rows waiting on the phone for
 * someone else's links go: whoever had it before must not have their notes read here.
 */
export async function linkSessionDevice(db: D1Database, sessionHash: string, accountId: string, deviceId: string): Promise<void> {
  await db.batch([
    db.prepare('UPDATE sessions SET device_id = NULL WHERE device_id = ? AND token_hash <> ?').bind(deviceId, sessionHash),
    db
      .prepare('DELETE FROM alert_inbox WHERE device_id = ? AND link_id NOT IN (SELECT id FROM links WHERE caretaker_id = ?)')
      .bind(deviceId, accountId),
    db.prepare('UPDATE sessions SET device_id = ? WHERE token_hash = ?').bind(deviceId, sessionHash),
  ])
}

/** Removes and returns this session's phone's alerts, only those still meant for this account. */
export async function takeInbox(
  db: D1Database,
  sessionHash: string,
  accountId: string,
): Promise<{ link_id: string; slot_at: number; username: string }[]> {
  const { results } = await db
    .prepare(
      `DELETE FROM alert_inbox
       WHERE device_id = (SELECT device_id FROM sessions WHERE token_hash = ?)
         AND link_id IN (SELECT id FROM links WHERE status = 'active' AND alerts = 1 AND caretaker_id = ?)
       RETURNING link_id, slot_at,
         (SELECT a.username FROM links l JOIN accounts a ON a.id = l.owner_id WHERE l.id = alert_inbox.link_id) AS username`,
    )
    .bind(sessionHash, accountId)
    .all<{ link_id: string; slot_at: number; username: string }>()
  return results
}
