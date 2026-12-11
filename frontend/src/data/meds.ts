import { zonedParts } from '@tabs-meds/shared'
import { useLiveQuery } from 'dexie-react-hooks'
import { deviceTimeZone } from '../clock'
import { db } from '../db/db'
import type { Med, MedSchedule, SchedulePeriod, Snooze } from '../domain/types'
import { nothingToUndo, snoozesForMed, type Undo } from './snoozes'

// Meds and their schedule periods (the last period is the current one). A
// schedule change closes the current period and opens a new one, so earlier
// doses keep the times they had. A call that deletes snoozes returns them as
// `cancelled` (ruling R35). An undo reverts only its own write (ruling R26) and
// resolves to the snoozes it put back (ruling R33).
// No DOM APIs outside the hook: the service worker imports this file (phase 2).

export type MedInput = Pick<Med, 'name' | 'amount' | 'unit' | 'note' | 'look'> & MedSchedule

/** Adds an active med with one period, from now. */
export async function addMed(input: MedInput, now: number): Promise<Med> {
  const med: Med = {
    id: crypto.randomUUID(),
    ...ownFields(input),
    periods: [periodOf(input, now)],
    status: 'active',
    createdAt: now,
  }
  await db.transaction('rw', db.meds, () => db.meds.add(med))
  return med
}

/**
 * Saves an edit. A new schedule, start date or end date closes the current period
 * at now and opens one from now. If no time has passed since the current period
 * began, the new one takes its place (and its start) instead, so no empty period
 * is left. Other fields change in place, and fields the edit does not cover are
 * kept. A finished med keeps its periods (restartMed opens the next one).
 */
export async function updateMed(id: string, input: MedInput, now: number): Promise<void> {
  await db.transaction('rw', db.meds, async () => {
    const med = await db.meds.get(id)
    if (!med) return
    const current = currentPeriod(med)
    let periods = med.periods
    if (med.status === 'active' && !isEqual(scheduleOf(current), scheduleOf(input))) {
      periods =
        current.from < now
          ? [...closeCurrent(med.periods, now), periodOf(input, now)]
          : [...med.periods.slice(0, -1), periodOf(input, current.from)]
    }
    // Every other field of the med stays; note and look come only from the edit, which may clear them.
    const { note: _note, look: _look, ...kept } = med
    await db.meds.put({ ...kept, ...ownFields(input), periods })
  })
}

/**
 * Finishes an active med: its current period ends now (or where it began, if the
 * clock reads earlier) and its snoozes go, coming back as `cancelled`. Its logs
 * stay. A finished or unknown med changes nothing.
 */
export async function finishMed(id: string, now: number): Promise<{ undo: Undo; cancelled: Snooze[] }> {
  return db.transaction('rw', db.meds, db.snoozes, async () => {
    const med = await db.meds.get(id)
    return med?.status === 'active' ? finish(med, now) : { undo: nothingToUndo, cancelled: [] }
  })
}

/** Restarts a finished med: a new period from now with its last schedule, starting today in `tz`, with no end date. */
export async function restartMed(id: string, now: number, tz: string = deviceTimeZone()): Promise<Undo> {
  return db.transaction('rw', db.meds, async () => {
    const med = await db.meds.get(id)
    if (med?.status !== 'finished') return nothingToUndo
    const restarted: Med = {
      ...med,
      periods: [...med.periods, { schedule: currentPeriod(med).schedule, startDate: zonedParts(now, tz).date, from: now }],
      status: 'active',
    }
    await db.meds.put(restarted)
    return undoChange(med, restarted, [])
  })
}

/**
 * Deletes a med with its logs and snoozes. The snoozes come back as `cancelled`.
 * An unknown id changes nothing. Unless the med is back already, the undo puts
 * back the med, each of its logs whose slot is still free and each of its
 * snoozes that is missing, and resolves to the snoozes it put back.
 */
export async function deleteMed(id: string): Promise<{ undo: Undo; cancelled: Snooze[] }> {
  return db.transaction('rw', db.meds, db.doseLogs, db.snoozes, async () => {
    const med = await db.meds.get(id)
    if (!med) return { undo: nothingToUndo, cancelled: [] }
    const logs = await db.doseLogs.where('medId').equals(id).toArray()
    const snoozes = await snoozesForMed(id)
    await db.meds.delete(id)
    await db.doseLogs.bulkDelete(logs.map((log) => log.id))
    await db.snoozes.bulkDelete(snoozes.map((snooze) => snooze.id))

    const undo: Undo = () =>
      db.transaction('rw', db.meds, db.doseLogs, db.snoozes, async () => {
        if (await db.meds.get(id)) return [] // already undone
        await db.meds.add(med)
        // A dose logged since the delete keeps its slot.
        const logged = new Set((await db.doseLogs.where('medId').equals(id).toArray()).map((log) => log.slotAt))
        await db.doseLogs.bulkAdd(logs.filter((log) => !logged.has(log.slotAt)))
        // Only the snoozes that are gone come back, so it resolves to exactly those.
        const present = new Set((await snoozesForMed(id)).map((snooze) => snooze.id))
        const restored = snoozes.filter((snooze) => !present.has(snooze.id))
        await db.snoozes.bulkAdd(restored)
        return restored
      })
    return { undo, cancelled: snoozes }
  })
}

/**
 * Finishes, as finishMed does, every active med whose course ended before today
 * in `tz`. Returns their names and, as `cancelled`, the snoozes it deleted.
 */
export async function finishEndedCourses(now: number, tz: string): Promise<{ names: string[]; cancelled: Snooze[] }> {
  const today = zonedParts(now, tz).date
  return db.transaction('rw', db.meds, db.snoozes, async () => {
    const active = await db.meds.where('status').equals('active').toArray()
    const ended = active.filter((med) => {
      const { endDate } = currentPeriod(med)
      return endDate !== undefined && endDate < today
    })
    const cancelled: Snooze[] = []
    for (const med of ended) cancelled.push(...(await finish(med, now)).cancelled)
    return { names: ended.map((med) => med.name), cancelled }
  })
}

/** Every med, oldest first, kept up to date; undefined while loading. */
/** How many meds are stored (finished ones count), read now: for decisions made at the moment of a save. */
export async function medCount(): Promise<number> {
  return db.meds.count()
}

export function useMeds(): Med[] | undefined {
  return useLiveQuery(() => db.meds.toCollection().sortBy('createdAt'))
}

/** Finishes an active med inside the caller's transaction. Returns the undo and the snoozes it deleted. */
async function finish(med: Med, now: number): Promise<{ undo: Undo; cancelled: Snooze[] }> {
  const snoozes = await snoozesForMed(med.id)
  await db.snoozes.bulkDelete(snoozes.map((snooze) => snooze.id))
  const finished: Med = { ...med, periods: closeCurrent(med.periods, now), status: 'finished' }
  await db.meds.put(finished)
  return { undo: undoChange(med, finished, snoozes), cancelled: snoozes }
}

/**
 * The undo for a call that turned `before` into `after` and deleted `snoozes`. It
 * puts both back while the med is still exactly as the call left it, resolving
 * to those snoozes, and otherwise does nothing and resolves to none.
 */
function undoChange(before: Med, after: Med, snoozes: Snooze[]): Undo {
  return () =>
    db.transaction('rw', db.meds, db.snoozes, async () => {
      if (!isEqual(await db.meds.get(after.id), after)) return []
      await db.meds.put(before)
      await db.snoozes.bulkPut(snoozes)
      return snoozes
    })
}

/** The current period: the last one (a med always has one). */
export function currentPeriod(med: Med): SchedulePeriod {
  return med.periods[med.periods.length - 1]
}

/**
 * `periods` with the current one ended at `now`, or where it began if `now` is
 * earlier (the clock was set back): a period never ends before it starts.
 */
function closeCurrent(periods: SchedulePeriod[], now: number): SchedulePeriod[] {
  const current = periods[periods.length - 1]
  return [...periods.slice(0, -1), { ...current, to: Math.max(now, current.from) }]
}

/** The med's own fields from the input. An optional field left undefined gets no key. */
function ownFields({ name, amount, unit, note, look }: MedInput): Pick<Med, 'name' | 'amount' | 'unit' | 'note' | 'look'> {
  return { name, amount, unit, ...(note === undefined ? {} : { note }), ...(look === undefined ? {} : { look }) }
}

/** A period from `from` with the input's schedule and dates (no endDate key when there is none). */
function periodOf({ schedule, startDate, endDate }: MedSchedule, from: number): SchedulePeriod {
  return { schedule, startDate, ...(endDate === undefined ? {} : { endDate }), from }
}

/** The parts of a period that decide its doses. */
function scheduleOf({ schedule, startDate, endDate }: MedSchedule): MedSchedule {
  return { schedule, startDate, endDate }
}

/** Deep equality for stored data (plain objects, arrays, primitives). A key set to undefined counts as absent. */
function isEqual(a: unknown, b: unknown): boolean {
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return a === b
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const x = a as Record<string, unknown>
  const y = b as Record<string, unknown>
  const keys = Object.keys(x).filter((key) => x[key] !== undefined)
  return (
    keys.length === Object.keys(y).filter((key) => y[key] !== undefined).length &&
    keys.every((key) => isEqual(x[key], y[key]))
  )
}
