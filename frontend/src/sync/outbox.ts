import Dexie from 'dexie'
import { LIMITS, rulesFor, type MedSchedule, type PushSubscriptionJSON, type TimeRule } from '@tabs-meds/shared'
import { deviceTimeZone, nowForEvent } from '../clock'
import { currentPeriod } from '../data/meds'
import { getSetting, setSetting } from '../data/settings'
import { db } from '../db/db'
import type { OutboxItem, Settings } from '../domain/types'
import { createSnooze, deleteSnooze, putRules, putSubscription, type ApiResult, type FetchFn } from './api'

// The queue of changes the reminders server has yet to hear about (DESIGN.md 6.9). Items keep
// only what they need to be sent: putRules and putSubscription payloads are built when they are
// sent, from the meds and the push subscription as they are then. Time comes only from the `now`
// arguments. Logs name the item kind and the result kind (and status), never endpoints, tokens,
// ids, med names or bodies.

/** Omit applied to each member of a union, so each kind keeps its own fields. */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

/** An item as callers give it: the outbox fills in id, createdAt, attempts and nextAttemptAt. */
export type NewOutboxItem = DistributiveOmit<OutboxItem, 'id' | 'createdAt' | 'attempts' | 'nextAttemptAt'>

type Device = NonNullable<Settings['device']>

const BACKOFF_BASE_MS = 30_000
const BACKOFF_MAX_MS = 60 * 60_000
/** The Web Lock every context's flush holds (acrossContexts). */
const OUTBOX_LOCK = 'tabs-meds-outbox'
/** How soon the triggers try again when an item is due but was not sent in the last flush. */
const RETRY_SOON_MS = 1_000

/** Called after every enqueue that queued or cancelled something: startOutboxTriggers' flush. */
const enqueueListeners = new Set<() => void>()

/** The id of the item being sent now, so a deleteSnooze never cancels a createSnooze already on its way. */
let sending: number | null = null

/**
 * How many times the browser has come back online (startOutboxTriggers counts them). The online
 * trigger leaves the item on its way alone; if its request then fails for want of a network, it
 * was sent before the network came back, so it is due at once instead of after its backoff. Read
 * when the send starts, before the async work that precedes its fetch (building putRules, reading
 * the subscription): an `online` during that also counts. Harmless: at most one extra immediate
 * retry, then the normal backoff, as each retry reads the count afresh.
 */
let timesBackOnline = 0

/**
 * Queues a change for the server. Does nothing when the phone has no device (reminders are off).
 * A new putRules or putSubscription replaces any pending one of the same kind. A deleteSnooze
 * removes a pending createSnooze with the same id instead of queuing, unless that createSnooze was
 * already tried or is being sent right now: then the deleteSnooze is queued, after it.
 */
export async function enqueue(item: NewOutboxItem, now: number): Promise<void> {
  const changed = await db.transaction('rw', db.settings, db.outbox, async () => {
    if ((await getSetting('device')) === null) return false
    if (item.kind === 'putRules' || item.kind === 'putSubscription') {
      await db.outbox.where('kind').equals(item.kind).delete()
    } else if (item.kind === 'deleteSnooze') {
      const pending = await db.outbox
        .where('kind')
        .equals('createSnooze')
        // Only a create never tried: one already tried may have reached the server.
        .filter(
          (queued) =>
            queued.kind === 'createSnooze' && queued.snoozeId === item.snoozeId && queued.attempts === 0 && queued.id !== sending,
        )
        .primaryKeys()
      if (pending.length > 0) {
        await db.outbox.bulkDelete(pending)
        return true
      }
    }
    const row: OutboxItem = { ...item, createdAt: now, attempts: 0, nextAttemptAt: now }
    await db.outbox.add(row)
    return true
  })
  // Outside any transaction of the caller's (one that nests enqueue, as enable() does): the flush
  // it starts must not run inside it, where the tables it reads are missing.
  if (changed) Dexie.ignoreTransaction(() => {
    for (const listener of [...enqueueListeners]) listener()
  })
}

export interface FlushResult {
  /** Items the server accepted. */
  sent: number
  /** Items still queued. */
  left: number
}

let running: Promise<FlushResult> | null = null
let rerun: Promise<FlushResult> | null = null
/** The latest `now` and the latest FetchFn asked for while a flush runs: the rerun uses them. */
let rerunNow: number | null = null
let rerunFetch: FetchFn | undefined

/**
 * Sends the due items in id order. One flush runs at a time: a call made while one runs gets one
 * more flush after it (calls made meanwhile share that one, run at the latest `now` they asked
 * for), never a parallel one.
 */
export async function flushOutbox(now: number, f?: FetchFn): Promise<FlushResult> {
  if (running === null) {
    running = acrossContexts(() => flushOnce(now, f)).finally(() => {
      running = null
    })
    return running
  }
  rerunNow = Math.max(rerunNow ?? now, now)
  rerunFetch = f
  rerun ??= running
    .catch(() => undefined)
    .then(() => {
      const next = rerunNow ?? now
      const nextFetch = rerunFetch
      rerun = null
      rerunNow = null
      rerunFetch = undefined
      return flushOutbox(next, nextFetch)
    })
  return rerun
}

/**
 * Runs `send` holding the outbox's Web Lock, so the open tabs and the service worker never flush
 * at the same time: two of them sending the same createSnooze at once could land it after its
 * deleteSnooze, and the server would keep a snooze the person undid. Without Web Locks (older
 * browsers) it just runs.
 */
function acrossContexts<T>(send: () => Promise<T>): Promise<T> {
  const locks = (globalThis.navigator as { locks?: LockManager } | undefined)?.locks
  return locks === undefined ? send() : locks.request(OUTBOX_LOCK, send)
}

/**
 * Flushes on start, when the browser comes online, when the page becomes visible and after each
 * enqueue. Coming online makes every queued item due at once (what failed offline need not wait
 * out its backoff), and while items are left a timer flushes again: soon for an item already due,
 * else when the earliest backoff ends. Returns a function that removes every listener it added
 * and the timer.
 */
export function startOutboxTriggers(): () => void {
  let stopped = false
  let retry: ReturnType<typeof setTimeout> | undefined
  const failed = (error: unknown) => {
    console.error('Outbox flush failed:', error instanceof Error ? error.name : typeof error)
  }
  const arm = (delay: number) => {
    clearTimeout(retry)
    retry = stopped ? undefined : setTimeout(flush, delay)
  }
  /** One timer at most, at the next moment an item can go out; none when nothing can. */
  const scheduleRetry = async () => {
    if (stopped) return
    const items = await db.outbox.toArray()
    if (stopped) return
    if (items.length === 0 || (await getSetting('device')) === null) {
      clearTimeout(retry)
      retry = undefined
      return
    }
    const now = nowForEvent()
    // A deleteSnooze waits behind its createSnooze: the create's time is the one that counts.
    const heldBack = (item: OutboxItem) =>
      item.kind === 'deleteSnooze' &&
      items.some((other) => other.kind === 'createSnooze' && other.snoozeId === item.snoozeId && (other.id ?? 0) < (item.id ?? 0))
    const ready = items.filter((item) => !heldBack(item)).map((item) => item.nextAttemptAt)
    const next = Math.min(...ready)
    // Due already (its backoff ended while the flush ran, or a network failure stopped it early).
    if (next <= now) arm(RETRY_SOON_MS)
    else arm(Math.min(next - now, BACKOFF_MAX_MS))
  }
  function flush() {
    flushOutbox(nowForEvent()).then(
      () =>
        scheduleRetry().catch((error: unknown) => {
          failed(error)
          arm(BACKOFF_BASE_MS)
        }),
      (error: unknown) => {
        failed(error)
        arm(BACKOFF_BASE_MS) // a storage error: try again later, not in a loop
      },
    )
  }
  const onOnline = () => {
    timesBackOnline++
    const now = nowForEvent()
    db.outbox
      .where('nextAttemptAt')
      .above(now)
      // Not the item on its way now: its backoff stands if the server fails it, and a network
      // failure makes it due at once (flushOnce).
      .and((item) => item.id !== sending)
      .modify({ nextAttemptAt: now })
      .then(flush, failed)
  }
  const onVisibilityChange = () => {
    if (document.visibilityState === 'visible') flush()
  }
  window.addEventListener('online', onOnline)
  document.addEventListener('visibilitychange', onVisibilityChange)
  enqueueListeners.add(flush)
  flush()
  return () => {
    stopped = true
    clearTimeout(retry)
    window.removeEventListener('online', onOnline)
    document.removeEventListener('visibilitychange', onVisibilityChange)
    enqueueListeners.delete(flush)
  }
}

/** What happened to one item: the server's answer, or dropped without a request. */
type Outcome = ApiResult<unknown> | { ok: false; kind: 'dropped'; status?: undefined }

async function flushOnce(now: number, f?: FetchFn): Promise<FlushResult> {
  let sent = 0
  const ids = await db.outbox.toCollection().primaryKeys() // ascending: id order
  for (const id of ids) {
    const device = await getSetting('device')
    if (device === null) break
    const item = await db.outbox.get(id)
    // Gone (sent, cancelled or replaced) since the flush began, or not due yet.
    if (item === undefined || item.nextAttemptAt > now) continue
    // A deleteSnooze must not overtake the createSnooze it undoes.
    if (item.kind === 'deleteSnooze' && (await createQueuedBefore(item.snoozeId, id))) continue

    sending = id
    try {
      // Marked tried, with its backoff, before the request goes out: a page killed mid-request
      // leaves an item that may have reached the server looking tried, so a later deleteSnooze
      // queues behind its createSnooze instead of cancelling it (R99). update, not put: an item
      // cancelled or replaced since it was read stays gone, and is not sent.
      const attempts = item.attempts + 1
      const backoff = Math.min(BACKOFF_BASE_MS * 2 ** attempts, BACKOFF_MAX_MS)
      if ((await db.outbox.update(id, { attempts, nextAttemptAt: now + backoff })) === 0) continue

      // Read as the send starts, before send()'s own async work: see timesBackOnline.
      const onlineBefore = timesBackOnline
      const { outcome, revision } = await send(item, device, now, f)
      if (outcome.ok) {
        await db.transaction('rw', db.settings, db.outbox, async () => {
          await db.outbox.delete(id)
          // The server ignores a revision at or below the one it has, so storing it after any ok is safe.
          if (revision !== undefined) await setSetting('rulesRevision', revision)
        })
        sent++
        continue
      }
      log(item.kind, outcome)
      switch (outcome.kind) {
        case 'dropped':
        case 'rejected':
          await db.outbox.delete(id)
          break
        case 'gone':
          await forgetDevice(device)
          return { sent, left: await db.outbox.count() }
        case 'retry':
          break // the backoff written before the request stands
        case 'network':
          // The backoff written before the request stands, unless the browser came back online
          // while it was on its way: then it is due at once (the online trigger's flush sends it).
          if (timesBackOnline !== onlineBefore) await db.outbox.update(id, { nextAttemptAt: now })
          return { sent, left: await db.outbox.count() }
      }
    } finally {
      sending = null
    }
  }
  return { sent, left: await db.outbox.count() }
}

/** Sends one item, building putRules and putSubscription payloads now. */
async function send(
  item: OutboxItem,
  device: Device,
  now: number,
  f: FetchFn | undefined,
): Promise<{ outcome: Outcome; revision?: number }> {
  switch (item.kind) {
    case 'putRules': {
      const revision = Math.max(now, (await getSetting('rulesRevision')) + 1)
      const outcome = await putRules(device, { revision, timeZone: deviceTimeZone(), rules: await currentRules() }, f)
      return { outcome, revision }
    }
    case 'putSubscription': {
      const subscription = await currentSubscription()
      if (subscription === null) return { outcome: { ok: false, kind: 'dropped' } }
      return { outcome: await putSubscription(device, { subscription }, f) }
    }
    case 'createSnooze': {
      // The server takes only a fireAt from 1 minute to 24 hours ahead (both ends included).
      const ahead = item.fireAt - now
      if (ahead < LIMITS.snoozeMinAheadMs || ahead > LIMITS.snoozeMaxAheadMs) {
        return { outcome: { ok: false, kind: 'dropped' } }
      }
      return { outcome: await createSnooze(device, { snoozeId: item.snoozeId, fireAt: item.fireAt }, f) }
    }
    case 'deleteSnooze':
      return { outcome: await deleteSnooze(device, item.snoozeId, f) }
  }
}

/** The rules for the active meds' current periods, as `rulesFor` takes them (no `from` or `to`). */
async function currentRules(): Promise<TimeRule[]> {
  const meds = await db.meds.where('status').equals('active').toArray()
  const schedules = meds.map((med): MedSchedule => {
    const { schedule, startDate, endDate } = currentPeriod(med)
    return endDate === undefined ? { schedule, startDate } : { schedule, startDate, endDate }
  })
  return rulesFor(schedules)
}

/** The service worker's global scope, as far as this file needs it; DOM types do not include it. */
interface WorkerScope {
  ServiceWorkerGlobalScope?: abstract new () => unknown
  registration?: { pushManager: PushManager }
}

/**
 * The push manager in either scope (R99): inside the service worker, its own registration's;
 * in a page, the registration of the worker it has (none in phase 1). getRegistration, not
 * `ready`: `ready` never settles when no worker is registered.
 */
async function currentPushManager(): Promise<PushManager | undefined> {
  const scope = globalThis as unknown as WorkerScope
  if (typeof scope.ServiceWorkerGlobalScope === 'function' && globalThis instanceof scope.ServiceWorkerGlobalScope) {
    return scope.registration?.pushManager
  }
  return (await navigator.serviceWorker?.getRegistration())?.pushManager
}

/** The browser's current push subscription, or null when there is none (or no service worker, as in phase 1). */
async function currentSubscription(): Promise<PushSubscriptionJSON | null> {
  try {
    const json = (await (await currentPushManager())?.getSubscription())?.toJSON()
    const endpoint = json?.endpoint
    const p256dh = json?.keys?.p256dh
    const auth = json?.keys?.auth
    if (!endpoint || !p256dh || !auth) return null
    return { endpoint, keys: { p256dh, auth } }
  } catch {
    return null
  }
}

/** Whether a createSnooze for `snoozeId` is queued ahead of item `id`. */
async function createQueuedBefore(snoozeId: string, id: number): Promise<boolean> {
  const count = await db.outbox
    .where('kind')
    .equals('createSnooze')
    .filter((queued) => queued.kind === 'createSnooze' && queued.snoozeId === snoozeId && (queued.id ?? Infinity) < id)
    .count()
  return count > 0
}

/**
 * The server no longer knows this phone (401/404): reminders are off, visibly (Task I shows the
 * line), and nothing queued for it can be sent. Skipped if the phone registered again meanwhile.
 */
async function forgetDevice(device: Device): Promise<void> {
  await db.transaction('rw', db.settings, db.outbox, async () => {
    if ((await getSetting('device'))?.deviceId !== device.deviceId) return
    await setSetting('device', null)
    await db.outbox.clear()
  })
}

/** Logs a failed item by kinds (and status) only. */
function log(itemKind: OutboxItem['kind'], outcome: Exclude<Outcome, { ok: true }>): void {
  if (outcome.kind === 'network' || outcome.kind === 'retry') return // expected while offline; the item stays queued
  console.warn('Outbox item not sent:', itemKind, outcome.kind, ...(outcome.status === undefined ? [] : [outcome.status]))
}
