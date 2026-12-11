import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import type { Snooze } from '../domain/types'

// Snoozed doses. A dose may be snoozed more than once; the dose engine reads the
// latest fireAt. Callers mirror every change to the notifier (ruling R13).
// No DOM APIs outside the hook: the service worker imports this file (phase 2).

export const SNOOZE_MS = 10 * 60_000

/**
 * Reverts one call of this data layer. Resolves to exactly the snoozes it put back
 * (ruling R33). That is none when the call deleted none, and none when a newer
 * write made the undo do nothing (ruling R26). Callers re-send to the notifier
 * those whose fireAt is still ahead.
 */
export type Undo = () => Promise<Snooze[]>

/** The undo of a call that changed nothing. */
export const nothingToUndo: Undo = async () => []

/** Snoozes a dose until SNOOZE_MS from `now`, under a fresh id (also the server's snoozeId). */
export async function snoozeDose(medId: string, slotAt: number, now: number): Promise<Snooze> {
  const snooze: Snooze = { id: crypto.randomUUID(), medId, slotAt, fireAt: now + SNOOZE_MS }
  await db.transaction('rw', db.snoozes, () => db.snoozes.add(snooze))
  return snooze
}

/** Every snooze of one dose. */
export async function snoozesFor(medId: string, slotAt: number): Promise<Snooze[]> {
  return db.snoozes
    .where('medId')
    .equals(medId)
    .filter((snooze) => snooze.slotAt === slotAt)
    .toArray()
}

/** Every snooze of one med, whatever the dose. */
export async function snoozesForMed(medId: string): Promise<Snooze[]> {
  return db.snoozes.where('medId').equals(medId).toArray()
}

/** Deletes one snooze (the Undo of snoozeDose). An unknown id changes nothing. */
export async function deleteSnooze(id: string): Promise<void> {
  await db.transaction('rw', db.snoozes, () => db.snoozes.delete(id))
}

/** Every snooze, kept up to date; undefined while loading. */
export function useSnoozes(): Snooze[] | undefined {
  return useLiveQuery(() => db.snoozes.toArray())
}
