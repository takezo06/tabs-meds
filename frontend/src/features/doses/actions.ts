import { useEffect, useRef, useSyncExternalStore } from 'react'
import { copy } from '../../copy'
import { clearLog, logAsNeeded, logDose } from '../../data/logs'
import { finishMed } from '../../data/meds'
import { deleteSnooze, snoozeDose, type Undo } from '../../data/snoozes'
import { lastDayOfCourse, todayDate } from '../../domain/doses'
import { formatTime } from '../../domain/format'
import type { DoseLog, Dose, Med, Snooze } from '../../domain/types'
import { useNotifier, type Notifier } from '../../notify/notifier'
import { useToast } from '../../ui/Toast'
import type { TodayData } from './useToday'

/** One med's dose at one slot: what the double-tap guard keys on. */
const keyOf = (dose: Dose): string => `${dose.med.id}|${dose.slotAt}`

/**
 * R74: one double-tap guard for the whole app, shared by the Next card, the log sheet and the
 * in-app reminder (Review Focus 4). A dose is left alone while a log of it is being written, and
 * after that until fresh logs arrive (by then every screen shows it logged). So the same dose
 * taken from two places at once is written once, and the one toast's Undo takes it back.
 */
const writing = new Set<string>()
const written = new Set<string>()
const guardListeners = new Set<() => void>()
let guardVersion = 0

function guardChanged(): void {
  guardVersion += 1
  for (const listener of guardListeners) listener()
}

function subscribeGuard(listener: () => void): () => void {
  guardListeners.add(listener)
  return () => guardListeners.delete(listener)
}

/** Marks the doses being written and returns them, leaving out any already being written or just written. */
function claim(doses: Dose[]): Dose[] {
  const fresh = doses.filter((dose) => !writing.has(keyOf(dose)) && !written.has(keyOf(dose)))
  for (const dose of fresh) writing.add(keyOf(dose))
  if (fresh.length > 0) guardChanged()
  return fresh
}

/** The write is over: once it succeeded, the doses stay guarded until fresh logs arrive. */
function release(doses: Dose[], succeeded: boolean): void {
  for (const dose of doses) {
    writing.delete(keyOf(dose))
    if (succeeded) written.add(keyOf(dose))
  }
  guardChanged()
}

/** For tests: forgets every guarded dose. */
export function resetTakeGuard(): void {
  writing.clear()
  written.clear()
  guardChanged()
}

/** The names of several meds in one phrase: "Amoxicillin and Cefalexin" (R73). */
const listOfNames = new Intl.ListFormat('en', { type: 'conjunction' })

/**
 * The dose actions of Today, its log sheet and the in-app reminder: each writes, tells the
 * notifier about every snooze it adds or removes (R13, R33, R35), and shows a toast with Undo.
 */
export function useDoseActions(day: TodayData) {
  const toast = useToast()
  const notifier = useNotifier()
  const latest = useRef(day)
  const seenLogs = useRef<DoseLog[]>(day.logs)
  useSyncExternalStore(subscribeGuard, () => guardVersion) // redraw as doses start and stop being written

  useEffect(() => {
    latest.current = day
  })
  // Fresh logs (not the first ones this sees): whatever was written shows now, so the guard may forget it.
  useEffect(() => {
    if (seenLogs.current === day.logs) return
    seenLogs.current = day.logs
    written.clear()
  }, [day.logs])

  /** Runs an undo, then re-sends to the notifier the snoozes it put back that still lie ahead (R33). */
  async function rearm(undo: Undo): Promise<void> {
    const restored = await undo()
    for (const snooze of restored) {
      if (snooze.fireAt > latest.current.now) await notifier.snooze(snooze)
    }
  }

  const time = (ms: number) => formatTime(ms, day.tz, day.timeFormat)

  /** Logs each dose, finishes a course whose last dose of the day this was, and toasts once with one Undo. */
  async function logAll(doses: Dose[], action: 'taken' | 'skipped', at: number, message: string): Promise<void> {
    const undos: Undo[] = []
    const finished: { name: string; undo: Undo }[] = []
    for (const dose of doses) {
      const { undo, cancelled } = await logDose(dose.med.id, dose.slotAt, action, at)
      undos.push(undo)
      await cancelAll(notifier, cancelled.map((snooze) => snooze.id))
      const finish = await finishIfLast(dose)
      if (finish) finished.push(finish)
    }
    const names = listOfNames.format(finished.map((finish) => finish.name))
    const courseLine = action === 'taken' ? copy.today.courseDone : copy.today.courseEnded
    toast({
      message: finished.length > 0 ? courseLine(names) : message,
      undo: async () => {
        for (const finish of finished.toReversed()) await rearm(finish.undo)
        for (const undo of undos.toReversed()) await rearm(undo)
        if (finished.length > 0) await notifier.syncSchedule()
      },
    })
  }

  /**
   * On the last day of an active med's course, logging its last dose of that day (no later dose of
   * it left unlogged today) finishes the med. Returns its undo, or null when this was not that dose.
   */
  async function finishIfLast(dose: Dose): Promise<{ name: string; undo: Undo } | null> {
    const { loading, today, tz, todayDoses, now } = latest.current
    const { med } = dose
    if (loading || med.status !== 'active' || !lastDayOfCourse(med, today)) return null
    if (todayDate(dose.slotAt, tz) !== today) return null
    const laterLeft = todayDoses.some((other) => other.med.id === med.id && other.slotAt > dose.slotAt && other.log === undefined)
    if (laterLeft) return null
    const { undo, cancelled } = await finishMed(med.id, now)
    await cancelAll(notifier, cancelled.map((snooze) => snooze.id))
    await notifier.syncSchedule()
    return { name: med.name, undo }
  }

  /** Take on the card or the reminder: logs the doses at now. A dose already being written is left out. */
  async function take(doses: Dose[]): Promise<void> {
    const now = latest.current.now
    await guarded(doses, (fresh) => logAll(fresh, 'taken', now, copy.today.logged(time(now))))
  }

  /** Runs `write` for the doses no other action is writing (R74), then releases them. */
  async function guarded(doses: Dose[], write: (fresh: Dose[]) => Promise<void>): Promise<void> {
    const fresh = claim(doses)
    if (fresh.length === 0) return
    let succeeded = false
    try {
      await write(fresh)
      succeeded = true
    } finally {
      release(fresh, succeeded)
    }
  }

  /** Snooze 10 min for every dose given, with one Undo that removes them all. */
  async function snooze(doses: Dose[]): Promise<void> {
    const now = latest.current.now
    const snoozes: Snooze[] = []
    for (const dose of doses) {
      const snoozed = await snoozeDose(dose.med.id, dose.slotAt, now)
      await notifier.snooze(snoozed)
      snoozes.push(snoozed)
    }
    if (snoozes.length === 0) return
    toast({
      message: copy.today.snoozed(time(snoozes[0].fireAt)),
      undo: async () => {
        for (const snoozed of snoozes.toReversed()) {
          await deleteSnooze(snoozed.id)
          await notifier.cancelSnooze(snoozed.id)
        }
      },
    })
  }

  /** The log sheet's Taken (at the time it resolved) and Skipped (at now). */
  async function log(dose: Dose, action: 'taken' | 'skipped', at: number): Promise<void> {
    const message = action === 'taken' ? copy.today.logged(time(at)) : copy.today.skipped
    await guarded([dose], (fresh) => logAll(fresh, action, at, message))
  }

  /** The log sheet's Clear. */
  async function clear(dose: Dose): Promise<void> {
    const undo = await clearLog(dose.med.id, dose.slotAt)
    toast({ message: copy.today.cleared, undo: () => rearm(undo) })
  }

  /** Log a dose of an as-needed med, at now. */
  async function asNeeded(med: Med): Promise<void> {
    const now = latest.current.now
    const undo = await logAsNeeded(med.id, now)
    toast({ message: copy.today.logged(time(now)), undo: () => rearm(undo) })
  }

  return {
    take,
    snooze,
    log,
    clear,
    asNeeded,
    /** Whether a log of this dose is still being written: its Take is off meanwhile. */
    isTaking: (dose: Dose): boolean => writing.has(keyOf(dose)),
  }
}

export type DoseActions = ReturnType<typeof useDoseActions>

async function cancelAll(notifier: Notifier, ids: string[]): Promise<void> {
  for (const id of ids) await notifier.cancelSnooze(id)
}
