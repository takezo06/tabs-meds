import { ACCOUNT_LIMITS, canonicalTimeZone, errorKind, type Piece, type PutPiecesRequest } from '@tabs-meds/shared'
import { pull, putPieces } from '../account/api'
import { MissingKeyError, openPiece, refreshKeyring, sealPiece } from '../account/keyring'
import { getAccount, patchAccount, type AccountRow, type SyncPieceRow } from '../account/store'
import { deviceTimeZone } from '../clock'
import { OpenError } from '../crypto'
import { clampEnd } from '../data/backup'
import { getSetting } from '../data/settings'
import { db } from '../db/db'
import type { DoseLog, Med, Snooze } from '../domain/types'
import type { ApiResult } from './api'
import { isSame, mergeDay, mergeMeds, slotKey, type Revived } from './merge'
import { enqueue } from './outbox'
import {
  dayPieceId,
  decodeDay,
  decodeMeds,
  emptyDay,
  encodePiece,
  isDayPieceId,
  MEDS_PIECE,
  NewerPieceError,
  type DayPiece,
  type MedsPiece,
} from './pieces'

// Keeps this device and the encrypted online copy the same. The data functions know nothing about
// it: what changed here is found by comparing the tables with what both sides last agreed on
// (syncPieces.base). The account can change under a run (sign-out, Delete all data, a new sign-in
// do not wait), so every transaction first checks that it is still the one the run began with.
// One run at a time: the tick's lock sees to it. Logs name the error's kind only.
// No DOM APIs: the service worker imports this file.

export type SyncResult = 'ok' | 'none' | 'signedOut' | 'offline' | 'updateNeeded' | 'failed'

const MAX_ROUNDS = 5
/** With nothing to send, an empty put this often lets caretakers see the copy is up to date. */
const CHECK_IN_MS = 10 * 60_000
const MAX_REQUEST_CHARS = 200_000

type Run = Pick<AccountRow, 'accountId' | 'token'>

/** Signed out, or in as someone else, since the run began: it must not write anything more. */
class AccountChanged extends Error {
  override name = 'AccountChanged'
}

/**
 * `unreadable` is the version of an online piece this device could not open. The cursor has moved
 * past it, so it is remembered here: the piece is not sent until a readable version comes.
 */
interface StoredPiece extends SyncPieceRow {
  unreadable?: number
}

/** Brings this device and the online copy together. 'none' when there is no account, or it changed meanwhile. */
export async function syncNow(now: number): Promise<SyncResult> {
  const account = await getAccount()
  if (!account) return 'none'
  if (account.state !== 'ok') return account.state
  const run: Run = { accountId: account.accountId, token: account.token }
  try {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const pulled = await pullChanges(run, now)
      if (pulled !== 'ok') return pulled
      const sent = await sendChanges(run, now)
      if (sent !== 'refused') return sent
    }
    return 'failed' // others keep writing; the next tick goes on
  } catch (error) {
    if (error instanceof AccountChanged) return 'none'
    throw error
  }
}

/** The account row, if it is still the run's. Call it first in every transaction. */
async function sameAccount(run: Run): Promise<AccountRow> {
  const account = await getAccount()
  if (account?.accountId !== run.accountId || account.token !== run.token) throw new AccountChanged()
  return account
}

async function patchRun(run: Run, patch: Partial<AccountRow>): Promise<void> {
  await db.transaction('rw', db.account, async () => {
    await sameAccount(run)
    await patchAccount(patch)
  })
}

async function stopFor(run: Run, failure: Extract<ApiResult<unknown>, { ok: false }>): Promise<SyncResult> {
  if (failure.status === 401) {
    await patchRun(run, { state: 'signedOut' })
    return 'signedOut'
  }
  return failure.kind === 'network' || failure.kind === 'retry' ? 'offline' : 'failed'
}

// ---------------------------------------------------------------- pull

interface Pulled {
  meds: { version: number; piece: MedsPiece } | undefined
  days: Map<string, { version: number; piece: DayPiece }>
  unreadable: { id: string; version: number }[]
}

async function pullChanges(run: Run, now: number): Promise<SyncResult> {
  let account = await sameAccount(run)
  let { cursor } = account
  let keyringVersion = 0
  const newest = new Map<string, Piece>() // a piece written between two pages comes twice
  for (let more = true; more; ) {
    const page = await pull(run.token, cursor)
    if (!page.ok) return stopFor(run, page)
    for (const piece of page.data.pieces) {
      if (piece.version > (newest.get(piece.id)?.version ?? 0)) newest.set(piece.id, piece)
    }
    keyringVersion = Math.max(keyringVersion, page.data.keyringVersion)
    more = page.data.more
    if (more && page.data.cursor === cursor) return 'failed' // it would never end
    cursor = page.data.cursor
  }

  // Also before sending: a removed caretaker still holds the older key.
  let refreshed = false
  if (keyringVersion > account.keyringVersion) {
    const next = await newerKeyring(run, keyringVersion)
    if (typeof next === 'string') return next
    account = next
    refreshed = true
  }

  // Every piece is opened before the transaction: awaiting crypto inside would end it.
  const stored = new Map((await db.syncPieces.toArray()).map((row: StoredPiece) => [row.id, row]))
  const pulled: Pulled = { meds: undefined, days: new Map(), unreadable: [] }
  for (const piece of newest.values()) {
    const { id, version } = piece
    if (id !== MEDS_PIECE && !isDayPieceId(id)) continue
    const row = stored.get(id)
    // My own put coming back, or an old copy played again.
    if (version <= Math.max(row?.version ?? 0, row?.unreadable ?? 0)) continue
    try {
      let json: string
      try {
        json = await openPiece(account.accountId, account.keyring, piece)
      } catch (error) {
        if (!(error instanceof MissingKeyError) || refreshed) throw error
        const next = await newerKeyring(run, keyringVersion)
        if (typeof next === 'string') return next
        account = next
        refreshed = true
        json = await openPiece(account.accountId, account.keyring, piece)
      }
      if (!keep(pulled, id, version, json)) {
        console.error('Account sync: a piece was skipped:', 'Malformed')
        pulled.unreadable.push({ id, version })
      }
    } catch (error) {
      if (error instanceof MissingKeyError) return 'offline'
      if (error instanceof NewerPieceError) {
        await patchRun(run, { state: 'updateNeeded' })
        return 'updateNeeded'
      }
      if (!(error instanceof OpenError)) throw error
      console.error('Account sync: a piece was skipped:', errorKind(error))
      pulled.unreadable.push({ id, version })
    }
  }

  await applyPull(run, pulled, cursor, now)
  return 'ok'
}

/** The account with its keyring fetched again, or the result to stop with. */
async function newerKeyring(run: Run, atLeast: number): Promise<AccountRow | SyncResult> {
  let refreshed: AccountRow | null = null
  try {
    refreshed = await refreshKeyring()
  } catch (error) {
    console.error('Account sync: keys not refreshed:', errorKind(error))
  }
  const account = await sameAccount(run)
  if (refreshed !== null && account.keyringVersion >= atLeast) return account
  return account.state === 'signedOut' ? 'signedOut' : 'offline'
}

/** Files a decoded piece under `pulled`. False when it is malformed. */
function keep(pulled: Pulled, id: string, version: number, json: string): boolean {
  if (id === MEDS_PIECE) {
    const piece = decodeMeds(json)
    if (piece !== null) pulled.meds = { version, piece }
    return piece !== null
  }
  const piece = decodeDay(json)
  // A row under another day would clash with the same dose in its own piece.
  if (piece === null || ![...piece.logs, ...piece.snoozes].every((row) => dayOf(row) === id)) return false
  pulled.days.set(id, { version, piece })
  return true
}

/**
 * Merges the whole pull into the tables in one transaction, and moves the cursor in it. Today must
 * never show a med before its logs: a taken dose would read Due now, and could be taken twice.
 */
async function applyPull(run: Run, pulled: Pulled, cursor: string, now: number): Promise<void> {
  const tables = [db.account, db.meds, db.doseLogs, db.snoozes, db.syncPieces, db.settings, db.outbox]
  await db.transaction('rw', tables, async () => {
    const account = await sameAccount(run)
    if (account.cursor !== cursor) await patchAccount({ cursor })
    if (pulled.meds === undefined && pulled.days.size === 0 && pulled.unreadable.length === 0) return

    const local = await readLocal()
    const localDays = daysOf(local)
    const agreedMeds = local.pieces.get(MEDS_PIECE)

    let meds = local.meds
    if (pulled.meds !== undefined) {
      const pending = agreedMeds?.pending === undefined ? undefined : decodeMeds(agreedMeds.pending)?.meds
      meds = mergeMeds(medsBase(local)?.meds ?? null, local.meds.map(clamped), pulled.meds.piece.meds, pending)
    }
    const medIds = idsOf(meds)
    const localIds = idsOf(local.meds)
    const remoteIds = pulled.meds === undefined ? medIds : idsOf(pulled.meds.piece.meds)
    const revived: Revived = { here: without(medIds, localIds), there: without(medIds, remoteIds) }
    const removed = without(localIds, medIds)

    // The days to work out: those pulled, and every stored one when a med is new here, for its rows
    // may have come before it, or have gone from the tables with it.
    const dayIds = new Set(pulled.days.keys())
    if (revived.here.size > 0) for (const id of local.pieces.keys()) if (id !== MEDS_PIECE) dayIds.add(id)

    // A row whose med is not here stays in the base only.
    const untouched = (row: DoseLog | Snooze) => !dayIds.has(dayOf(row) ?? '') && !removed.has(row.medId)
    const logs = local.logs.filter(untouched)
    const snoozes = local.snoozes.filter(untouched)
    for (const id of dayIds) {
      const row = local.pieces.get(id)
      const base = dayFrom(row?.base)
      const remote = pulled.days.get(id)
      const merged = mergeDay(
        base,
        localDays.get(id) ?? emptyDay(),
        remote?.piece ?? base ?? emptyDay(),
        remote === undefined ? undefined : (dayFrom(row?.pending) ?? undefined),
        revived,
      )
      logs.push(...merged.logs.filter((log) => medIds.has(log.medId)))
      snoozes.push(...merged.snoozes.filter((snooze) => medIds.has(snooze.medId)))
    }

    const medChanges = changes(local.meds, meds)
    const logChanges = changes(local.logs, logs)
    const snoozeChanges = changes(local.snoozes, snoozes)
    await db.meds.bulkDelete(medChanges.gone)
    await db.meds.bulkPut(medChanges.put)
    await db.doseLogs.bulkDelete(logChanges.gone) // first: a slot takes one log
    await db.doseLogs.bulkPut(logChanges.put)
    await db.snoozes.bulkDelete(snoozeChanges.gone)
    await db.snoozes.bulkPut(snoozeChanges.put)

    const agreed: StoredPiece[] = [...pulled.days].map(([id, { version, piece }]) => ({ id, version, base: encodePiece(piece) }))
    if (pulled.meds !== undefined) agreed.push({ id: MEDS_PIECE, version: pulled.meds.version, base: encodePiece(pulled.meds.piece) })
    for (const { id, version } of pulled.unreadable) {
      agreed.push({ ...(local.pieces.get(id) ?? { id, version: 0, base: null }), unreadable: version })
    }
    await db.syncPieces.bulkPut(agreed)

    // This phone's own reminders follow. Queued with the change, so neither goes without the other.
    if (medChanges.gone.length > 0 || medChanges.put.length > 0) await enqueue({ kind: 'putRules' }, now)
    for (const snoozeId of snoozeChanges.gone) await enqueue({ kind: 'deleteSnooze', snoozeId }, now)
  })
}

/** What turns the rows of a table into the wanted ones. */
function changes<T extends { id: string }>(rows: T[], wanted: T[]): { gone: string[]; put: T[] } {
  const before = new Map(rows.map((row) => [row.id, row]))
  const after = idsOf(wanted)
  return {
    gone: [...before.keys()].filter((id) => !after.has(id)),
    put: wanted.filter((row) => !isSame(before.get(row.id), row)),
  }
}

// ---------------------------------------------------------------- send

interface Change {
  id: string
  baseVersion: number
  text: string
  /** A day that lost the rows of a med deleted here. */
  afterMeds: boolean
}

async function sendChanges(run: Run, now: number): Promise<SyncResult | 'refused'> {
  // One read for every piece. It must be the read from before the meds piece goes: once the online
  // meds lack a med deleted here, its logs would look like those of a med still to arrive.
  const { found, lastSyncAt } = await db.transaction(
    'r',
    [db.account, db.meds, db.doseLogs, db.snoozes, db.syncPieces, db.settings],
    async () => {
      const account = await sameAccount(run)
      const local = await readLocal()
      return { found: localChanges(local, (await getSetting('device')) !== null), lastSyncAt: account.lastSyncAt }
    },
  )

  if (found.length === 0) {
    if (lastSyncAt !== null && Math.abs(now - lastSyncAt) < CHECK_IN_MS) return 'ok'
    const checkedIn = await putPieces(run.token, { puts: [] })
    if (!checkedIn.ok) return stopFor(run, checkedIn)
    await patchRun(run, { lastSyncAt: now })
    return 'ok'
  }

  // The signal can go between any two requests. A new med online without its doses would read as due
  // on another device and could be taken twice, while a dose without its med just waits: so the days
  // go first. Only the days a deleted med left go after the meds: the other way round, the med
  // would be there without its doses.
  const isMeds = (change: Change) => change.id === MEDS_PIECE
  let result: SyncResult = 'ok'
  for (const part of [
    found.filter((change) => !isMeds(change) && !change.afterMeds),
    found.filter(isMeds),
    found.filter((change) => change.afterMeds),
  ]) {
    const sent = await sendAll(run, part, now)
    if (sent === 'failed') result = 'failed' // one piece that can't go does not hold the rest back
    else if (sent !== 'ok') return sent
  }
  return result
}

/** Sends the pieces in as many requests as they need. A refused one does not hold the others back. */
async function sendAll(run: Run, found: Change[], now: number): Promise<SyncResult | 'refused'> {
  let result: SyncResult | 'refused' = 'ok'
  let batch: { change: Change; sealed: string }[] = []
  let chars = 0
  const flush = async (): Promise<SyncResult | 'refused'> => {
    const sending = batch
    batch = []
    chars = 0
    return sending.length === 0 ? 'ok' : sendBatch(run, sending, now)
  }

  for (const change of found) {
    const sealed = await sealPiece(await sameAccount(run), change.id, change.baseVersion + 1, change.text)
    if (sealed.length > ACCOUNT_LIMITS.maxPieceChars) {
      console.error('Account sync: a piece was not sent:', 'TooLong') // the server would refuse the whole request
      result = 'failed'
      continue
    }
    if (batch.length === ACCOUNT_LIMITS.maxPiecesPerPut || chars + sealed.length > MAX_REQUEST_CHARS) {
      const sent = await flush()
      if (sent === 'refused') result = 'refused'
      else if (sent !== 'ok') return sent
    }
    batch.push({ change, sealed })
    chars += sealed.length
  }
  const sent = await flush()
  return sent === 'ok' ? result : sent
}

async function sendBatch(run: Run, batch: { change: Change; sealed: string }[], now: number): Promise<SyncResult | 'refused'> {
  // Stored before the request: if its answer is lost, the next pull can tell that it arrived.
  const earlier = new Map<string, string | undefined>()
  await db.transaction('rw', db.account, db.syncPieces, async () => {
    await sameAccount(run)
    for (const { change } of batch) {
      const row = await storedPiece(change.id)
      earlier.set(change.id, row.pending)
      await db.syncPieces.put({ ...row, pending: change.text })
    }
  })

  const puts: PutPiecesRequest['puts'] = batch.map(({ change, sealed }) => ({ id: change.id, baseVersion: change.baseVersion, sealed }))
  const answer = await putPieces(run.token, { puts })
  // Only a definite no takes `pending` back: with no answer, or a server error, it may have arrived.
  const refusedAll = !answer.ok && answer.kind === 'rejected'
  if (!answer.ok && !refusedAll) return stopFor(run, answer)

  const results = new Map(answer.ok ? answer.data.results.map((result) => [result.id, result]) : [])
  let refused = false
  let unanswered = false
  await db.transaction('rw', db.account, db.syncPieces, async () => {
    await sameAccount(run)
    let accepted = false
    for (const { change } of batch) {
      const result = results.get(change.id)
      if (result === undefined && !refusedAll) {
        unanswered = true
        continue
      }
      const { pending: _pending, ...row } = await storedPiece(change.id)
      if (result?.ok) {
        // What was sent, whatever the tables hold by now: a write made meanwhile still differs from it.
        await db.syncPieces.put({ ...row, version: result.version, base: change.text })
        accepted = true
      } else {
        // An earlier put with no answer may be the very one that got in the way of this one.
        const before = earlier.get(change.id)
        await db.syncPieces.put({ ...row, ...(before === undefined ? {} : { pending: before }) })
        refused = true
      }
    }
    if (accepted) await patchAccount({ lastSyncAt: now })
  })
  if (!answer.ok) return stopFor(run, answer)
  if (unanswered) return 'offline'
  return refused ? 'refused' : 'ok'
}

async function storedPiece(id: string): Promise<StoredPiece> {
  return (await db.syncPieces.get(id)) ?? { id, version: 0, base: null }
}

// ---------------------------------------------------------------- this device's pieces

interface Local {
  meds: Med[]
  logs: DoseLog[]
  snoozes: Snooze[]
  pieces: Map<string, StoredPiece>
}

/** Runs in the caller's transaction. */
async function readLocal(): Promise<Local> {
  return {
    meds: await db.meds.toArray(),
    logs: await db.doseLogs.toArray(),
    snoozes: await db.snoozes.toArray(),
    pieces: new Map((await db.syncPieces.toArray()).map((row) => [row.id, row])),
  }
}

const idsOf = (rows: { id: string }[]): Set<string> => new Set(rows.map((row) => row.id))
const without = (ids: Set<string>, others: Set<string>): Set<string> => new Set([...ids].filter((id) => !others.has(id)))
const clamped = (med: Med): Med => ({ ...med, periods: med.periods.map(clampEnd) })

function dayFrom(text: string | null | undefined): DayPiece | null {
  return text === null || text === undefined ? null : decodeDay(text)
}

function medsBase(local: Local): MedsPiece | null {
  const base = local.pieces.get(MEDS_PIECE)?.base
  return base === null || base === undefined ? null : decodeMeds(base)
}

/** The day piece a row belongs to, or null for a time no piece can hold: such a row stays on this device. */
function dayOf({ slotAt }: { slotAt: number }): string | null {
  if (Number.isNaN(new Date(slotAt).getTime())) return null
  const id = dayPieceId(slotAt)
  return isDayPieceId(id) ? id : null
}

/**
 * Each day as this device has it: the rows in the tables, plus the base's rows whose med is in
 * neither the tables nor the agreed meds. Those wait for a med still to arrive; they are not
 * deletions. A med that is agreed on but not in the tables was deleted here, and its rows with it.
 */
function daysOf(local: Local): Map<string, DayPiece> {
  const days = new Map<string, DayPiece>()
  const dayWith = (id: string): DayPiece => {
    const day = days.get(id) ?? emptyDay()
    days.set(id, day)
    return day
  }
  for (const log of local.logs) {
    const id = dayOf(log)
    if (id !== null) dayWith(id).logs.push(log)
  }
  for (const snooze of local.snoozes) {
    const id = dayOf(snooze)
    if (id !== null) dayWith(id).snoozes.push(snooze)
  }

  // While the online meds cannot be read, a med deleted here is still in them, so its rows stay too.
  const deletable = local.pieces.get(MEDS_PIECE)?.unreadable === undefined ? (medsBase(local)?.meds ?? []) : []
  const known = new Set([...idsOf(local.meds), ...idsOf(deletable)])
  for (const { id, base } of local.pieces.values()) {
    if (id === MEDS_PIECE) continue
    const day = dayWith(id)
    const agreed = dayFrom(base) ?? emptyDay()
    const slots = new Set(day.logs.map(slotKey))
    const snoozeIds = idsOf(day.snoozes)
    day.logs.push(...agreed.logs.filter((log) => !known.has(log.medId) && !slots.has(slotKey(log))))
    day.snoozes.push(...agreed.snoozes.filter((snooze) => !known.has(snooze.medId) && !snoozeIds.has(snooze.id)))
  }
  return days
}

/** The pieces that differ from what was agreed on: the newest days first, they matter most. */
function localChanges(local: Local, isPhone: boolean): Change[] {
  const found: Change[] = []
  const agreed = medsBase(local)
  const deleted = without(idsOf(agreed?.meds ?? []), idsOf(local.meds))
  const lostRows = (day: DayPiece | null) => day !== null && [...day.logs, ...day.snoozes].some((row) => deleted.has(row.medId))
  const compare = (id: string, text: string, unsent: string | null) => {
    const row = local.pieces.get(id)
    if (row?.unreadable !== undefined) return // never written over
    if (text !== (row?.base ?? unsent)) {
      found.push({ id, baseVersion: row?.version ?? 0, text, afterMeds: id !== MEDS_PIECE && lostRows(dayFrom(row?.base)) })
    }
  }

  const mine: MedsPiece = { v: 1, timeZone: canonicalTimeZone(deviceTimeZone()) ?? 'UTC', meds: local.meds }
  // The zone is that of the device that last changed the meds. Alone it counts only on the phone
  // the reminders go to: a laptop somewhere else must not move it.
  const inAgreedZone = agreed && encodePiece({ ...mine, timeZone: agreed.timeZone })
  const onlyZone = inAgreedZone !== null && inAgreedZone === local.pieces.get(MEDS_PIECE)?.base
  compare(MEDS_PIECE, onlyZone && !isPhone ? inAgreedZone : encodePiece(mine), null)

  const nothing = encodePiece(emptyDay())
  for (const [id, day] of [...daysOf(local)].sort(([a], [b]) => (a < b ? 1 : -1))) compare(id, encodePiece(day), nothing)
  return found
}
