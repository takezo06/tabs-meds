import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import type { DoseLog, Snooze } from '../domain/types'
import { nothingToUndo, snoozesFor, type Undo } from './snoozes'

// Dose logs: at most one row per med and slot ([medId+slotAt] is unique). Every
// write makes a row with a fresh id, so an undo can tell whether the slot still
// holds the row its call wrote. An undo is a closure that carries all it puts
// back, so it still works after navigating away (Review Focus 4). It reverts only
// its own write (ruling R26), so an undo that comes late leaves a newer write
// alone, and it resolves to the snoozes it put back (ruling R33).
// No DOM APIs outside the hook: the service worker imports this file (phase 2).

/** The slot's log, if it has one. */
function logIn(medId: string, slotAt: number): Promise<DoseLog | undefined> {
  return db.doseLogs.where('[medId+slotAt]').equals([medId, slotAt]).first()
}

/** Makes `log` its slot's only row and returns the row it replaced. Runs in the caller's transaction. */
async function replaceLog(log: DoseLog): Promise<DoseLog | undefined> {
  const previous = await logIn(log.medId, log.slotAt)
  if (previous) await db.doseLogs.delete(previous.id)
  await db.doseLogs.add(log)
  return previous
}

/**
 * The undo for a call that wrote `log` over `previous` and deleted `snoozes`.
 * While the slot still holds `log`, it puts back `previous` (or leaves the slot
 * empty) and the snoozes, and resolves to those snoozes. If anything changed the
 * slot since, it does nothing and resolves to none.
 */
function undoWrite(log: DoseLog, previous: DoseLog | undefined, snoozes: Snooze[]): Undo {
  return () =>
    db.transaction('rw', db.doseLogs, db.snoozes, async () => {
      if ((await logIn(log.medId, log.slotAt))?.id !== log.id) return []
      await db.doseLogs.delete(log.id)
      if (previous) await db.doseLogs.add(previous)
      await db.snoozes.bulkPut(snoozes)
      return snoozes
    })
}

/**
 * Logs a dose as taken or skipped, replacing any log for that slot, and deletes
 * the dose's snoozes. They come back as `cancelled`, so callers can tell the
 * notifier. The undo restores the slot's previous log (or none) and those
 * snoozes, and resolves to them.
 */
export async function logDose(
  medId: string,
  slotAt: number,
  action: 'taken' | 'skipped',
  at: number,
): Promise<{ undo: Undo; cancelled: Snooze[] }> {
  return db.transaction('rw', db.doseLogs, db.snoozes, async () => {
    const log: DoseLog = { id: crypto.randomUUID(), medId, slotAt, action, at }
    const previous = await replaceLog(log)
    const cancelled = await snoozesFor(medId, slotAt)
    await db.snoozes.bulkDelete(cancelled.map((snooze) => snooze.id))
    return { undo: undoWrite(log, previous, cancelled), cancelled }
  })
}

/**
 * Logs an as-needed dose as taken at `at`, which is also its slot. It never replaces a log (R121):
 * when the med already has one at that very moment (a second tap), it writes nothing and returns
 * `nothingToUndo`, so the first log's own undo stays the one that takes the dose back.
 */
export async function logAsNeeded(medId: string, at: number): Promise<Undo> {
  return db.transaction('rw', db.doseLogs, async () => {
    if (await logIn(medId, at)) return nothingToUndo
    const log: DoseLog = { id: crypto.randomUUID(), medId, slotAt: at, action: 'taken', at }
    await db.doseLogs.add(log)
    return undoWrite(log, undefined, [])
  })
}

/**
 * Deletes the slot's log. The undo puts that exact row back, if the slot is still
 * empty and the med still exists: a log is never left without its med.
 */
export async function clearLog(medId: string, slotAt: number): Promise<Undo> {
  return db.transaction('rw', db.doseLogs, async () => {
    const cleared = await logIn(medId, slotAt)
    if (!cleared) return nothingToUndo
    await db.doseLogs.delete(cleared.id)
    return () =>
      db.transaction('rw', db.doseLogs, db.meds, async () => {
        if (!(await logIn(medId, slotAt)) && (await db.meds.get(medId))) await db.doseLogs.add(cleared)
        return []
      })
  })
}

/** The logs with fromMs <= slotAt < toMs, in slot order, kept up to date; undefined while loading. */
export function useLogsBetween(fromMs: number, toMs: number): DoseLog[] | undefined {
  return useLiveQuery(() => db.doseLogs.where('slotAt').between(fromMs, toMs, true, false).toArray(), [fromMs, toMs])
}

/** Whether any dose was ever logged as taken: the first one gets its own toast. */
export async function hasTakenLog(): Promise<boolean> {
  return (await db.doseLogs.filter((log) => log.action === 'taken').first()) !== undefined
}
