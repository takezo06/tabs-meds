import { errorKind, nextFireAfter, type AlertSlot, type TimeRule } from '@tabs-meds/shared'
import {
  alertTargets,
  checkAt,
  dropAlertStatement,
  dueAlertStates,
  inboxStatement,
  moveAlertStatement,
  purgeInboxStatement,
  type AlertStateRow,
  type AlertTarget,
} from '../db/alerts'
import { deleteDeviceStatements } from '../db/devices'
import type { Env } from '../env'
import { sendPing, type FetchFn } from '../push/send'
import { importVapidKeys, JwtCache, type VapidKeys } from '../push/vapid'

const MAX_ACCOUNTS = 100
/** 50 subrequests per run on the Free plan, at most 5 of them database calls. */
const MAX_PINGS = 40
/** A check this late means the cron was down: the alert would only confuse. */
const STALE_AFTER_MS = 3 * 3_600_000
const INBOX_KEPT_MS = 24 * 3_600_000
const PING_TIMEOUT_MS = 10_000

interface Plan {
  slot: number
  slots: AlertSlot[]
  rules: TimeRule[]
}

/** The row's waiting slot and what it is read against; null when nothing can be scheduled from it. */
function readRow(row: AlertStateRow): Plan | null {
  if (row.next_slot_at === null) return null
  try {
    return { slot: row.next_slot_at, slots: JSON.parse(row.slots_json), rules: JSON.parse(row.rules_json) }
  } catch {
    return null
  }
}

function advance(db: D1Database, row: AlertStateRow, plan: Plan): D1PreparedStatement {
  let next: number | null = null
  try {
    next = nextFireAfter(plan.rules, row.time_zone, plan.slot)
  } catch {
    // Unreadable rules: out of rotation until the phone reports again.
  }
  return moveAlertStatement(db, row, next, next === null ? null : checkAt(plan.slots, next, row.next_check_at ?? 0))
}

/**
 * The five-minute run: tells caretakers, with an empty push, about a dose not logged an hour after
 * its time. What the push is for waits in `alert_inbox` for the phone to fetch. Logs one line of
 * counts and nothing else.
 */
export async function runAlerts(env: Env, nowMs: number, fetchFn: FetchFn = fetch): Promise<void> {
  let keys: VapidKeys
  try {
    keys = await importVapidKeys(env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY)
  } catch (err) {
    console.log(JSON.stringify({ alerts: { error: errorKind(err) } }))
    return
  }
  const db = env.DB
  const counts = { due: 0, alerted: 0, sent: 0, removed: 0 }

  const rows = await dueAlertStates(db, nowMs, MAX_ACCOUNTS)
  counts.due = rows.length
  const targets = new Map<string, AlertTarget[]>()
  if (rows.length > 0) {
    for (const target of await alertTargets(db, rows.map((row) => row.account_id))) {
      const list = targets.get(target.owner_id)
      if (list) list.push(target)
      else targets.set(target.owner_id, [target])
    }
  }

  const statements: D1PreparedStatement[] = [purgeInboxStatement(db, nowMs - INBOX_KEPT_MS)]
  /** Phones to ping, by id: one ping covers everything waiting for that phone. */
  const pings = new Map<string, string>()
  for (const row of rows) {
    const links = targets.get(row.account_id)
    if (!links) {
      statements.push(dropAlertStatement(db, row))
      continue
    }
    const plan = readRow(row)
    if (!plan) {
      statements.push(moveAlertStatement(db, row, null, null))
      continue
    }
    const state = plan.slots.find((s) => s.slotAt === plan.slot)
    if (state?.done) {
      statements.push(advance(db, row, plan))
    } else if (state?.holdUntil !== undefined && state.holdUntil > nowMs) {
      statements.push(moveAlertStatement(db, row, plan.slot, state.holdUntil))
    } else if (nowMs - (row.next_check_at ?? nowMs) > STALE_AFTER_MS) {
      statements.push(advance(db, row, plan))
    } else {
      const phones = new Map<string, string>()
      for (const link of links) {
        if (link.device_id !== null && link.endpoint !== null) phones.set(link.device_id, link.endpoint)
      }
      const added = [...phones].filter(([id]) => !pings.has(id))
      if (pings.size > 0 && pings.size + added.length > MAX_PINGS) continue // stays due for the next run
      for (const [id, endpoint] of added.slice(0, MAX_PINGS - pings.size)) pings.set(id, endpoint)
      for (const link of links) {
        if (link.device_id !== null && pings.has(link.device_id)) {
          statements.push(inboxStatement(db, link.device_id, link.link_id, plan.slot, nowMs))
        }
      }
      counts.alerted++
      statements.push(advance(db, row, plan))
    }
  }
  // Before the pings: a phone asks for its alerts the moment one reaches it.
  await db.batch(statements)

  const jwts = new JwtCache(keys, nowMs)
  const timedFetch: FetchFn = (url, init) =>
    fetchFn(url, { ...init, signal: AbortSignal.timeout(PING_TIMEOUT_MS), redirect: 'manual' })
  const gone: D1PreparedStatement[] = []
  await Promise.all(
    [...pings].map(async ([id, endpoint]) => {
      counts.sent++
      if ((await sendPing(endpoint, jwts, keys.publicKey, timedFetch)) !== 'gone') return
      counts.removed++
      gone.push(...deleteDeviceStatements(db, id, endpoint))
    }),
  )
  if (gone.length > 0) await db.batch(gone)

  console.log(JSON.stringify({ alerts: counts }))
}
