import type { DoseLog, Med, Snooze } from '../domain/types'
import type { DayPiece } from './pieces'

// The three-way merge of one piece: what both sides last agreed on (base), this device (local) and
// the online copy (remote). Pure; the service worker runs it (sync/accountSync.ts).
//
// `pending` is a put whose answer never came. Where the remote value equals the one in it, the put
// did arrive, so that value is what both sides agree on: without this, Taken, a lost answer, then
// Undo would come back as Taken.

/**
 * Meds the merge kept although one side no longer had them: it deleted them while the other changed
 * them, or never had them. A row that side lacks went with the med, so it is not an undo: the med
 * must not come back without its doses, or a taken one would read as due.
 */
export interface Revived {
  /** This device's tables did not have the med. */
  here: ReadonlySet<string>
  /** The online meds did not have it. */
  there: ReadonlySet<string>
}

const NONE_REVIVED: Revived = { here: new Set(), there: new Set() }

/** `base` is null before the first time: then both sides' meds stay, and the remote wins for the same id. */
export function mergeMeds(base: Med[] | null, local: Med[], remote: Med[], pending?: Med[]): Med[] {
  return mergeRows({
    base: base ?? [],
    local,
    remote,
    pending,
    keyOf: (med) => med.id,
    both: mergeMed,
  })
}

export function mergeDay(
  base: DayPiece | null,
  local: DayPiece,
  remote: DayPiece,
  pending?: DayPiece,
  revived: Revived = NONE_REVIVED,
): DayPiece {
  const wentWithMed = (row: DoseLog | Snooze, side: 'here' | 'there') => revived[side].has(row.medId)
  const logs = mergeRows<DoseLog>({
    base: base?.logs ?? [],
    local: local.logs,
    remote: remote.logs,
    pending: pending?.logs,
    keyOf: slotKey,
    both: (mine, theirs, agreed) => {
      if (isSame(theirs, agreed)) return mine
      return isSame(mine, agreed) ? theirs : betterLog(mine, theirs)
    },
    wentWithMed,
  })
  const snoozes = mergeRows<Snooze>({
    base: base?.snoozes ?? [],
    local: local.snoozes,
    remote: remote.snoozes,
    pending: pending?.snoozes,
    keyOf: (snooze) => snooze.id,
    both: (mine, theirs, agreed) => (isSame(theirs, agreed) ? mine : theirs),
    wentWithMed,
  })
  // Logged on one device and snoozed on another: the dose is done with.
  const logged = new Set(logs.map(slotKey))
  return { v: 1, logs, snoozes: snoozes.filter((snooze) => !logged.has(slotKey(snooze))) }
}

/** The dose a log or snooze belongs to: at most one log each. */
export function slotKey({ medId, slotAt }: { medId: string; slotAt: number }): string {
  return `${medId}|${slotAt}`
}

/** Deep equality for stored data (plain objects, arrays, primitives). A key set to undefined counts as absent. */
export function isSame(a: unknown, b: unknown): boolean {
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return a === b
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const x = a as Record<string, unknown>
  const y = b as Record<string, unknown>
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((key) => isSame(x[key], y[key]))
}

interface Sides<T> {
  base: T[]
  local: T[]
  remote: T[]
  pending: T[] | undefined
  keyOf: (row: T) => string
  /** Both sides have the row and they differ. `sent` is the row in `pending`, whether or not it arrived. */
  both: (mine: T, theirs: T, agreed: T | undefined, sent: T | undefined) => T
  wentWithMed?: (row: T, side: 'here' | 'there') => boolean
}

/** Changed on one side only: that side wins, deletions included. Deleted on one side and changed on the other: the change wins. */
function mergeRows<T>({ base, local, remote, pending, keyOf, both, wentWithMed }: Sides<T>): T[] {
  const byKey = (rows: T[]) => new Map(rows.map((row) => [keyOf(row), row]))
  const bases = byKey(base)
  const mine = byKey(local)
  const theirs = byKey(remote)
  const sent = pending && byKey(pending)

  const merged: T[] = []
  for (const key of new Set([...mine.keys(), ...theirs.keys()])) {
    const l = mine.get(key)
    const r = theirs.get(key)
    const p = sent?.get(key)
    const agreed = sent !== undefined && isSame(r, p) ? p : bases.get(key)
    if (l !== undefined && r !== undefined) {
      merged.push(isSame(l, r) ? l : both(l, r, agreed, p))
      continue
    }
    const row = (l ?? r) as T
    // Still as agreed on, so the side without it deleted it.
    const deleted = isSame(row, agreed) && !wentWithMed?.(row, l === undefined ? 'here' : 'there')
    if (!deleted) merged.push(row)
  }
  return merged
}

/**
 * Field by field: a field the remote left as it was takes mine, any other takes the remote's.
 * `status` and `periods` are one field: merged apart, a finished med could get an open period back
 * and go on producing doses with no reminders.
 */
function mergeMed(mine: Med, theirs: Med, agreed: Med | undefined, sent: Med | undefined): Med {
  const pick = <T>(field: (med: Med) => T): T => {
    const remote = field(theirs)
    const unchanged = [agreed, sent].some((med) => med !== undefined && isSame(remote, field(med)))
    return unchanged ? field(mine) : remote
  }
  const note = pick((med) => med.note)
  const look = pick((med) => med.look)
  return {
    id: mine.id,
    name: pick((med) => med.name),
    amount: pick((med) => med.amount),
    unit: pick((med) => med.unit),
    ...(note === undefined ? {} : { note }),
    ...(look === undefined ? {} : { look }),
    ...pick(({ status, periods }) => ({ status, periods })),
    createdAt: pick((med) => med.createdAt),
  }
}

/** The log that stays when both sides logged one dose. The same one whichever device asks. */
function betterLog(a: DoseLog, b: DoseLog): DoseLog {
  if (a.action !== b.action) return a.action === 'taken' ? a : b
  if (a.at !== b.at) return a.at < b.at ? a : b
  return a.id < b.id ? a : b
}
