import { useEffect, useRef, useState } from 'react'
import { copy } from '../../copy'
import { clearLog, logAsNeeded, logDose } from '../../data/logs'
import { finishMed } from '../../data/meds'
import { deleteSnooze, snoozeDose, type Undo } from '../../data/snoozes'
import { lastDayOfCourse, todayDate } from '../../domain/doses'
import { formatTime } from '../../domain/format'
import type { Dose, Med, Snooze } from '../../domain/types'
import { useNotifier, type Notifier } from '../../notify/notifier'
import { useToast } from '../../ui/Toast'
import type { TodayData } from './useToday'

/** One med's dose at one slot: what the double-tap guard keys on. */
const keyOf = (dose: Dose): string => `${dose.med.id}|${dose.slotAt}`

/**
 * The dose actions of Today, its log sheet and the in-app reminder: each writes, tells the
 * notifier about every snooze it adds or removes (R13, R33, R35), and shows a toast with Undo.
 *
 * Take is guarded against a double tap (Review Focus 4): a dose is ignored while its Take is
 * pending, and after it succeeded until fresh logs arrive (the card has re-rendered by then).
 */
export function useDoseActions(day: TodayData) {
  const toast = useToast()
  const notifier = useNotifier()
  const latest = useRef(day)
  const pending = useRef(new Set<string>())
  const done = useRef(new Set<string>())
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set())

  useEffect(() => {
    latest.current = day
  })
  // Fresh logs: whatever was taken shows as taken now, so the guard may forget it.
  useEffect(() => {
    done.current.clear()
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
    toast({
      message: finished.length > 0 ? copy.today.courseDone(finished[0].name) : message,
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

  /** Take on the card or the reminder: logs the doses at now. A dose already being taken is left out. */
  async function take(doses: Dose[]): Promise<void> {
    const fresh = doses.filter((dose) => !pending.current.has(keyOf(dose)) && !done.current.has(keyOf(dose)))
    if (fresh.length === 0) return
    const keys = fresh.map(keyOf)
    for (const key of keys) pending.current.add(key)
    setBusy(new Set(pending.current))
    try {
      const now = latest.current.now
      await logAll(fresh, 'taken', now, copy.today.logged(time(now)))
      for (const key of keys) done.current.add(key)
    } finally {
      for (const key of keys) pending.current.delete(key)
      setBusy(new Set(pending.current))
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
    await logAll([dose], action, at, action === 'taken' ? copy.today.logged(time(at)) : copy.today.skipped)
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
    /** Whether this dose's Take is still being written: its button is off meanwhile. */
    isTaking: (dose: Dose): boolean => busy.has(keyOf(dose)),
  }
}

export type DoseActions = ReturnType<typeof useDoseActions>

async function cancelAll(notifier: Notifier, ids: string[]): Promise<void> {
  for (const id of ids) await notifier.cancelSnooze(id)
}
