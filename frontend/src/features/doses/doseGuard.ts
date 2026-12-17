import { doseKey } from '../../domain/doses'
import type { Dose, Med } from '../../domain/types'
import type { DoseData } from './doseData'

/** What a guard key waits for: true once the write it guarded shows in the data on screen. */
export type Shows = (day: DoseData) => boolean

/** What a write leaves to wait for: `shows` once it is in the data, for the dose at `slotAt`. */
export type Pending = { shows: Shows; slotAt: number }

/**
 * A write that is over: its key stays guarded until `shows`, in any screen's data, or at once when
 * `slotAt` lies outside the range of logs the writing screen had (R87): a write there can never show
 * in that screen, and the dose would stay locked for good. Only the writer's range counts (B): a screen
 * with a narrower range must not free a key whose write can still show where it was made.
 */
export type Written = Pending & { logsFrom: number; logsTo: number }

/** Whether a written key may be written again: what it wrote shows, or never can where it was written. */
export const settled = ({ shows, slotAt, logsFrom, logsTo }: Written, day: DoseData): boolean =>
  shows(day) || slotAt < logsFrom || slotAt >= logsTo

/** A dose's log and its snooze (one med at one slot), and a med's as-needed log: what the guard keys on. */
export const logKey = (dose: Dose): string => `log|${doseKey(dose.med.id, dose.slotAt)}`
export const snoozeKey = (dose: Dose): string => `snooze|${doseKey(dose.med.id, dose.slotAt)}`
export const asNeededKey = (med: Med): string => `asNeeded|${med.id}`

/**
 * R74: one double-tap guard for the whole app, shared by the Next card, the log sheet, the
 * as-needed list, the in-app reminder and the missed-dose screen (Review Focus 4). A dose is left alone while it is being
 * written, and after that until the write shows in the data (by then every screen shows it). So
 * the same tap made twice, or from two places at once, writes once, and the one toast's Undo
 * takes it back. Logs, snoozes and as-needed logs each have their own keys.
 */
const writing = new Set<string>()
const written = new Map<string, Written>()
const guardListeners = new Set<() => void>()
let guardVersion = 0

export function guardChanged(): void {
  guardVersion += 1
  for (const listener of guardListeners) listener()
}

export function subscribeGuard(listener: () => void): () => void {
  guardListeners.add(listener)
  return () => guardListeners.delete(listener)
}

/** Marks the items being written and returns them, leaving out any already being written or just written. */
export function claim<T>(items: T[], keyOf: (item: T) => string): T[] {
  const fresh = items.filter((item) => !writing.has(keyOf(item)) && !written.has(keyOf(item)))
  for (const item of fresh) writing.add(keyOf(item))
  if (fresh.length > 0) guardChanged()
  return fresh
}

/** The write is over: once it succeeded, each key stays guarded until what it wrote shows. */
export function release(keys: string[], shows: Map<string, Written> | null): void {
  for (const key of keys) {
    writing.delete(key)
    const showing = shows?.get(key)
    if (showing) written.set(key, showing)
  }
  guardChanged()
}

/** An Undo was pressed: the keys may be written again at once. */
export function forget(keys: string[]): void {
  for (const key of keys) written.delete(key)
  guardChanged()
}

/** For tests: forgets every guarded dose. */
export function resetTakeGuard(): void {
  writing.clear()
  written.clear()
  guardChanged()
}

/** The guard's version, for useSyncExternalStore: it changes whenever a dose starts or stops being guarded. */
export const guardVersionNow = (): number => guardVersion

/** Whether a write of this key is under way. */
export const isWriting = (key: string): boolean => writing.has(key)

/**
 * Lets go of every written key whose write shows in `day`, or never can (`settled`). With `only`, just
 * those keys. Tells the listeners when any went, or always with `only` (a write that just finished).
 */
export function dropSettled(day: DoseData, only?: Iterable<string>): void {
  let dropped = only !== undefined
  for (const key of only ?? [...written.keys()]) {
    const entry = written.get(key)
    if (entry && settled(entry, day)) {
      written.delete(key)
      dropped = true
    }
  }
  if (dropped) guardChanged()
}
