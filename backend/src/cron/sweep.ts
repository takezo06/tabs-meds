import { nextFireAfter, type TimeRule } from '@tabs-meds/shared'
import {
  countDue,
  deleteDueSnoozesStatements,
  devicesByIds,
  dueDevices,
  recordPingStatements,
  removesDevice,
  type DeviceRow,
} from '../db/devices'
import { deleteSnoozeStatements, dueSnoozes } from '../db/snoozes'
import type { Env } from '../env'
import { fromBase64Url, toBase64Url } from '../push/base64url'
import { sendPing, type FetchFn, type PingResult } from '../push/send'
import { importVapidKeys, JwtCache, type VapidKeys } from '../push/vapid'

const DEFAULT_BATCH_SIZE = 40
/**
 * The most phones one run may ping. The Free plan allows 50 subrequests per invocation; a run makes
 * at most 5 D1 calls, and each ping is one more.
 */
const MAX_BATCH_SIZE = 45
/** A due time older than this is not pinged: the reminder would only confuse (DESIGN.md 6.5). */
const STALE_AFTER_MS = 60 * 60_000
const PING_TIMEOUT_MS = 10_000

/**
 * What one run did. `due` is the phones this run handled (at most the batch size), `sent` the pings
 * attempted (any answer), `deferred` the phones still due after the run (waiting for the next minute),
 * `removed` the phones deleted because of a 404/410 or their 10th failure in a row.
 */
export interface SweepCounts {
  due: number
  sent: number
  skippedStale: number
  deferred: number
  removed: number
}

/** The VAPID secrets are missing or do not belong together. Its name is safe to log; it never carries key material. */
class VapidConfigError extends Error {
  override name = 'VapidConfigError'
}

/**
 * Imports the signing key, and checks that `VAPID_PUBLIC_KEY` is the public half of it. A wrong or
 * empty public key would make every push service refuse the pings, and ten refusals in a row delete
 * the phone, so the sweep must not run with one.
 */
async function loadVapidKeys(env: Env): Promise<VapidKeys> {
  const keys = await importVapidKeys(env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY)
  const { x, y } = JSON.parse(env.VAPID_PRIVATE_KEY) as { x: string; y: string } // parsed once already by the import
  const point = new Uint8Array(65)
  point[0] = 4 // uncompressed
  point.set(fromBase64Url(x), 1)
  point.set(fromBase64Url(y), 33)
  if (keys.publicKey !== toBase64Url(point)) throw new VapidConfigError()
  return keys
}

/** The error's class name only: a message (a JSON.parse SyntaxError, say) can echo key bytes. */
export function errorName(err: unknown): string {
  const name = (err as { name?: unknown } | null)?.name
  return typeof name === 'string' ? name : 'Error'
}

/** `PUSH_BATCH_SIZE` as a whole number from 1 to `MAX_BATCH_SIZE`; missing, zero or not a finite number means 40. */
function batchSizeOf(setting: string): number {
  const n = Number(setting)
  if (!Number.isFinite(n) || n === 0) return DEFAULT_BATCH_SIZE
  return Math.min(MAX_BATCH_SIZE, Math.max(1, Math.floor(n)))
}

/** Everything due for one phone: its scheduled slot and/or its due snoozes. */
interface DueItem {
  deviceId: string
  /** The phone row, once known (the due-devices query has it; snooze-only phones are looked up). */
  device: DeviceRow | null
  /** The phone's own `next_fire_at` is due (as opposed to only a snooze). */
  slotDue: boolean
  earliest: number
  latest: number
  snoozeIds: string[]
}

function nextSlot(device: DeviceRow, nowMs: number): number | null {
  try {
    return nextFireAfter(JSON.parse(device.rules_json) as TimeRule[], device.time_zone, nowMs)
  } catch {
    // Unreadable rules cannot be scheduled. Taking the phone out of rotation beats leaving it due
    // forever and filling the batch every minute.
    return null
  }
}

/**
 * The every-minute sweep (DESIGN.md 6.5): one content-free ping per due phone, oldest first, at most
 * `PUSH_BATCH_SIZE` phones per run.
 *
 * Free plan budget: 50 subrequests per run, and every D1 call counts. A run makes at most 5: due
 * phones, due snoozes, one lookup of the snooze-only phones, one `db.batch` with every write, and the
 * count of what is left. The pings (at most `PUSH_BATCH_SIZE`) are the rest.
 *
 * Logs one line of counts. Never an endpoint, time zone, rule, token or status.
 */
export async function runSweep(env: Env, nowMs: number, fetchFn: FetchFn = fetch): Promise<SweepCounts> {
  let keys: VapidKeys
  try {
    keys = await loadVapidKeys(env)
  } catch (err) {
    console.log(JSON.stringify({ sweep: { error: errorName(err) } }))
    return { due: 0, sent: 0, skippedStale: 0, deferred: 0, removed: 0 }
  }
  const batchSize = batchSizeOf(env.PUSH_BATCH_SIZE)
  const db = env.DB

  // 1. Everything due, merged so that one phone is one item, oldest due time first, cut to the batch.
  const [devices, snoozes] = await Promise.all([dueDevices(db, nowMs, batchSize), dueSnoozes(db, nowMs, batchSize)])
  const items = new Map<string, DueItem>()
  for (const device of devices) {
    if (device.next_fire_at === null) continue
    items.set(device.id, {
      deviceId: device.id,
      device,
      slotDue: true,
      earliest: device.next_fire_at,
      latest: device.next_fire_at,
      snoozeIds: [],
    })
  }
  for (const snooze of snoozes) {
    let item = items.get(snooze.device_id)
    if (!item) {
      item = { deviceId: snooze.device_id, device: null, slotDue: false, earliest: snooze.fire_at, latest: snooze.fire_at, snoozeIds: [] }
      items.set(snooze.device_id, item)
    }
    item.earliest = Math.min(item.earliest, snooze.fire_at)
    item.latest = Math.max(item.latest, snooze.fire_at)
    item.snoozeIds.push(snooze.id)
  }
  const selected = [...items.values()]
    .sort((a, b) => a.earliest - b.earliest || (a.deviceId < b.deviceId ? -1 : 1))
    .slice(0, batchSize)

  const counts: SweepCounts = { due: 0, sent: 0, skippedStale: 0, deferred: 0, removed: 0 }
  if (selected.length === 0) {
    // Nothing was due when we looked, so there is nothing deferred either.
    console.log(JSON.stringify({ sweep: counts }))
    return counts
  }

  // 2. Rows for the phones that are due only through a snooze, in one query.
  const lookup = selected.filter((item) => item.device === null).map((item) => item.deviceId)
  const found = new Map((lookup.length > 0 ? await devicesByIds(db, lookup) : []).map((device) => [device.id, device]))
  const work: { item: DueItem; device: DeviceRow }[] = []
  for (const item of selected) {
    if (item.device === null) {
      // A phone deleted since the snoozes were read has no row; its snoozes went with it (ON DELETE CASCADE).
      const device = found.get(item.deviceId)
      if (!device) continue
      item.device = device
      // The slot query may have left this phone out (its limit), so its own slot can be due as well. Judge
      // it by the row, not by which query returned it: the slot is one more due item, and the ping must
      // move `next_fire_at` or the phone would be pinged again next minute.
      if (device.next_fire_at !== null && device.next_fire_at <= nowMs) {
        item.slotDue = true
        item.earliest = Math.min(item.earliest, device.next_fire_at)
        item.latest = Math.max(item.latest, device.next_fire_at)
      }
    }
    work.push({ item, device: item.device })
  }
  counts.due = work.length

  // 3. Ping. A phone is stale only when everything due for it is older than the guard.
  const jwts = new JwtCache(keys, nowMs)
  const timedFetch: FetchFn = (url, init) =>
    fetchFn(url, { ...init, signal: AbortSignal.timeout(PING_TIMEOUT_MS), redirect: 'manual' })
  const results: (PingResult | 'stale')[] = await Promise.all(
    work.map(({ item, device }) =>
      nowMs - item.latest > STALE_AFTER_MS ? 'stale' : sendPing(device.endpoint, jwts, keys.publicKey, timedFetch),
    ),
  )

  // 4. Record every outcome. A phone with a due slot moves to its next slot; a phone that is only
  // snoozed keeps its (future) one. A ping covers everything due for the phone, so every due snooze of a
  // pinged phone is deleted, including ones the snooze query did not return. A stale phone deletes only
  // the snoozes it loaded: an unloaded one may be fresh and still deserves its ping.
  const statements: D1PreparedStatement[] = []
  const pinged: string[] = []
  work.forEach(({ item, device }, i) => {
    const result = results[i]
    if (result === 'stale') counts.skippedStale++
    else counts.sent++

    if (removesDevice(result, device.failure_count)) {
      counts.removed++
      statements.push(...recordPingStatements(db, device, { result, nowMs }))
      return
    }
    statements.push(
      ...recordPingStatements(db, device, { result, nextFireAt: item.slotDue ? nextSlot(device, nowMs) : undefined, nowMs }),
    )
    if (result === 'stale') statements.push(...deleteSnoozeStatements(db, item.snoozeIds))
    else pinged.push(device.id)
  })
  statements.push(...deleteDueSnoozesStatements(db, pinged, nowMs))
  if (statements.length > 0) await db.batch(statements)

  // 5. What is still due waits for the next minute.
  counts.deferred = await countDue(db, nowMs)

  console.log(JSON.stringify({ sweep: counts }))
  return counts
}
