import { errorKind } from '@tabs-meds/shared'
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { nowForEvent } from '../../clock'
import { copy } from '../../copy'
import { clearLog, hasTakenLog, logAsNeeded, logDose } from '../../data/logs'
import { finishMed } from '../../data/meds'
import { deleteSnooze, nothingToUndo, snoozeDose, type Undo } from '../../data/snoozes'
import { lastDayOfCourse, todayDate } from '../../domain/doses'
import { formatTime } from '../../text/format'
import type { Dose, Med, Snooze } from '../../domain/types'
import { notifyInOrder, type NotifierCall } from '../../notify/calls'
import { useNotifier } from '../../notify/notifier'
import { haptic } from '../../ui/haptics'
import { useToast } from '../../ui/Toast'
import type { DoseData } from './doseData'
import {
  asNeededKey,
  claim,
  dropSettled,
  forget,
  guardVersionNow,
  isWriting,
  logKey,
  release,
  snoozeKey,
  subscribeGuard,
  type Pending,
  type Shows,
  type Written,
} from './doseGuard'

/** R121: a second as-needed log of the same med from the same screen within this many ms is a double tap. */
const AS_NEEDED_REPEAT_MS = 2_000

/** The names of several meds in one phrase: "Amoxicillin and Cefalexin" (R73). */
const listOfNames = new Intl.ListFormat('en', { type: 'conjunction' })

/**
 * The dose actions of Today, its log sheet, the in-app reminder and the missed-dose screen: each writes, shows a toast
 * with Undo, then tells the notifier about every snooze it added or removed (R13, R33, R35, R81).
 */
export function useDoseActions(day: DoseData) {
  const toast = useToast()
  const notifier = useNotifier()
  const latest = useRef(day)
  /** R121: when this screen last logged each as-needed med, by med id. */
  const lastAsNeeded = useRef(new Map<string, number>())
  useSyncExternalStore(subscribeGuard, guardVersionNow) // redraw as doses start and stop being written

  useEffect(() => {
    latest.current = day
  })
  // Fresh data: a guarded write that shows in it may be written again (E: only those, never all).
  useEffect(() => dropSettled(day), [day])

  const cancelCalls = (snoozes: Snooze[]): NotifierCall[] =>
    snoozes.map((snooze) => ({ kind: 'cancelSnooze', run: () => notifier.cancelSnooze(snooze.id) }))
  const syncCall: NotifierCall = { kind: 'syncSchedule', run: () => notifier.syncSchedule() }
  /**
   * R33: the snoozes an undo put back that still lie ahead go back to the notifier. Called after the
   * undo's write, so "ahead" is judged at that moment (R88): the toast outlives its screen, and an
   * Undo pressed long after the screen last rendered must not send a snooze whose time has passed.
   */
  const rearmCalls = (restored: Snooze[]): NotifierCall[] => {
    const now = nowForEvent()
    return restored
      .filter((snooze) => snooze.fireAt > now)
      .map((snooze) => ({ kind: 'snooze', run: () => notifier.snooze(snooze) }))
  }

  const time = (ms: number) => formatTime(ms, day.tz, day.timeFormat)

  /** R85: a forward data write failed. Never silent: logged by kind only, and a toast says it didn't save. */
  function failed(action: string, error: unknown): void {
    console.error('Dose write failed:', action, errorKind(error))
    toast({ message: copy.today.writeFailed })
  }

  /**
   * Shows the toast, then runs the action's notifier calls. Its Undo awaits the data undo only, which
   * adds to `after` the notifier calls of each of its steps once that step is done; they follow the
   * action's, so the notifier hears of both in order. An Undo whose write fails is logged by kind and
   * re-thrown (R86): the Toast, which awaits it, then shows the kit's "Couldn't undo that." (persistent
   * when its toast was). The notifier still hears of the steps done before it failed (F), and of no other.
   */
  function toastThenNotify(message: string, calls: NotifierCall[], undo: (after: NotifierCall[]) => Promise<void>, mark = false): void {
    let chain = Promise.resolve()
    toast({
      message,
      mark,
      undo: async () => {
        const after: NotifierCall[] = []
        try {
          await undo(after)
        } catch (error) {
          console.error('Dose write failed:', 'undo', errorKind(error))
          throw error
        } finally {
          chain = notifyInOrder(after, chain)
        }
      },
    })
    chain = notifyInOrder(calls)
  }

  /**
   * When an action of several writes fails part way, takes back the writes that did happen (best
   * effort: a failure there is logged by kind), so a failed action leaves nothing half done.
   */
  async function rollBack(undos: Undo[]): Promise<void> {
    for (const undo of undos.toReversed()) {
      try {
        await undo()
      } catch (error) {
        console.error('Dose write roll-back failed:', errorKind(error))
      }
    }
  }

  /** Logs each dose, finishes a course whose last dose of the day this was, and toasts once with one Undo. */
  async function logAll(doses: Dose[], action: 'taken' | 'skipped', at: number, message: string): Promise<Map<string, Pending>> {
    // The first dose ever taken gets its own line and mark (PLAN-delight.md). A failed read means not first.
    const firstTaken = action === 'taken' && !(await hasTakenLog().catch(() => true))
    const undos: Undo[] = []
    const finished: { name: string; undo: Undo }[] = []
    const calls: NotifierCall[] = []
    const shows = new Map<string, Pending>()
    const done: Undo[] = [] // every write so far, in order, for a roll-back
    try {
      for (const dose of doses) {
        const { undo, cancelled } = await logDose(dose.med.id, dose.slotAt, action, at)
        undos.push(undo)
        done.push(undo)
        calls.push(...cancelCalls(cancelled))
        shows.set(logKey(dose), {
          shows: ({ logs }) =>
            logs.some((log) => log.medId === dose.med.id && log.slotAt === dose.slotAt && log.action === action && log.at === at),
          slotAt: dose.slotAt,
        })
        const finish = await finishIfLast(dose)
        if (finish) {
          finished.push(finish)
          done.push(finish.undo)
          calls.push(...cancelCalls(finish.cancelled), syncCall)
        }
      }
    } catch (error) {
      await rollBack(done)
      throw error
    }
    if (action === 'taken') haptic('take')
    const firstMark = firstTaken && finished.length === 0
    const names = listOfNames.format(finished.map((finish) => finish.name))
    const courseLine = action === 'taken' ? copy.today.courseDone : copy.today.courseEnded
    const line = finished.length > 0 ? courseLine(names) : firstMark ? copy.today.firstLogged(time(at)) : message
    toastThenNotify(line, calls, async (after) => {
      forget([...shows.keys()])
      let courseBack = false
      try {
        for (const finish of finished.toReversed()) {
          after.push(...rearmCalls(await finish.undo()))
          courseBack = true
        }
        for (const undo of undos.toReversed()) after.push(...rearmCalls(await undo()))
      } finally {
        // A course brought back has doses again: the schedule goes to the notifier, even when a later step failed (F).
        if (courseBack) after.push(syncCall)
      }
    }, firstMark)
    return shows
  }

  /**
   * On the last day of an active med's course, logging its last dose of that day (no later dose of
   * it left unlogged today) finishes the med. Returns its undo, or null when this was not that dose.
   */
  async function finishIfLast(dose: Dose): Promise<{ name: string; undo: Undo; cancelled: Snooze[] } | null> {
    const { loading, today, tz, todayDoses, now } = latest.current
    const { med } = dose
    if (loading || med.status !== 'active' || !lastDayOfCourse(med, today)) return null
    if (todayDate(dose.slotAt, tz) !== today) return null
    const laterLeft = todayDoses.some((other) => other.med.id === med.id && other.slotAt > dose.slotAt && other.log === undefined)
    if (laterLeft) return null
    const { undo, cancelled } = await finishMed(med.id, now)
    return { name: med.name, undo, cancelled }
  }

  /**
   * Runs `write` for the items no other tap is writing (R74), then releases them. A write that fails
   * releases them at once and says so (R85); it never rejects. Resolves to whether anything was written.
   */
  async function guarded<T>(
    action: string,
    items: T[],
    keyOf: (item: T) => string,
    write: (fresh: T[]) => Promise<Map<string, Pending>>,
  ): Promise<boolean> {
    const fresh = claim(items, keyOf)
    if (fresh.length === 0) return false
    const { logsFrom, logsTo } = latest.current // the writing screen's range, kept with each key (B)
    let shows: Map<string, Written> | null = null
    try {
      const pending = await write(fresh)
      shows = new Map([...pending].map(([key, entry]) => [key, { ...entry, logsFrom, logsTo }]))
    } catch (error) {
      failed(action, error)
    } finally {
      release(fresh.map(keyOf), shows)
    }
    // The write may already show (the data came back before it returned): then nothing waits for it.
    if (shows) dropSettled(latest.current, shows.keys())
    return shows !== null
  }

  /**
   * Take on the card or the reminder: logs the doses at now. A dose already being written is left out.
   * Resolves to whether it logged any.
   */
  async function take(doses: Dose[]): Promise<boolean> {
    const now = latest.current.now
    return guarded('take', doses, logKey, (fresh) => logAll(fresh, 'taken', now, copy.today.logged(time(now))))
  }

  /** Snooze 10 min for every dose given, with one Undo that removes them all. A dose being snoozed is left out (D). */
  async function snooze(doses: Dose[]): Promise<void> {
    const now = latest.current.now
    await guarded('snooze', doses, snoozeKey, async (fresh) => {
      const snoozes: Snooze[] = []
      const shows = new Map<string, Pending>()
      try {
        for (const dose of fresh) {
          const snoozed = await snoozeDose(dose.med.id, dose.slotAt, now)
          snoozes.push(snoozed)
          shows.set(snoozeKey(dose), { shows: (data) => data.snoozes.some((each) => each.id === snoozed.id), slotAt: dose.slotAt })
        }
      } catch (error) {
        await rollBack(snoozes.map((snoozed) => () => deleteSnooze(snoozed.id).then(() => [])))
        throw error
      }
      toastThenNotify(
        copy.today.snoozed(time(snoozes[0].fireAt)),
        snoozes.map((snoozed) => ({ kind: 'snooze', run: () => notifier.snooze(snoozed) })),
        async (after) => {
          forget([...shows.keys()])
          for (const snoozed of snoozes.toReversed()) {
            await deleteSnooze(snoozed.id)
            after.push(...cancelCalls([snoozed]))
          }
        },
      )
      return shows
    })
  }

  /** The log sheet's Taken (at the time it resolved) and Skipped (at now). */
  async function log(dose: Dose, action: 'taken' | 'skipped', at: number): Promise<void> {
    const message = action === 'taken' ? copy.today.logged(time(at)) : copy.today.skipped
    await guarded(action === 'taken' ? 'logTaken' : 'logSkipped', [dose], logKey, (fresh) => logAll(fresh, action, at, message))
  }

  /** The log sheet's Clear. */
  async function clear(dose: Dose): Promise<void> {
    let undo: Undo
    try {
      undo = await clearLog(dose.med.id, dose.slotAt)
    } catch (error) {
      return failed('clear', error)
    }
    toastThenNotify(copy.today.cleared, [], async (after) => {
      after.push(...rearmCalls(await undo()))
    })
  }

  /**
   * Log a dose of an as-needed med, at the time of the tap (R88, R121). A second tap while the first
   * is being written is left out (C), and so is one within 2 s of this screen's last log of that med
   * (R121): by then the first may already show, and its guard have let go.
   */
  async function asNeeded(med: Med): Promise<void> {
    const now = nowForEvent()
    const last = lastAsNeeded.current.get(med.id)
    if (last !== undefined && Math.abs(now - last) < AS_NEEDED_REPEAT_MS) return
    await guarded('asNeeded', [med], asNeededKey, async () => {
      const undo = await logAsNeeded(med.id, now)
      // Already logged at this very moment: nothing was written, and the first log's toast stays.
      if (undo === nothingToUndo) return new Map()
      lastAsNeeded.current.set(med.id, now)
      const key = asNeededKey(med)
      toastThenNotify(copy.today.logged(time(now)), [], async (after) => {
        forget([key])
        if (lastAsNeeded.current.get(med.id) === now) lastAsNeeded.current.delete(med.id)
        after.push(...rearmCalls(await undo()))
      })
      const shows: Shows = ({ logs }) => logs.some((log) => log.medId === med.id && log.at === now && log.action === 'taken')
      return new Map([[key, { shows, slotAt: now }]]) // an as-needed log's slot is the time taken
    })
  }

  return {
    take,
    snooze,
    log,
    clear,
    asNeeded,
    /** Whether a log of this dose is still being written: its Take is off meanwhile. */
    isTaking: (dose: Dose): boolean => isWriting(logKey(dose)),
    /** Whether a snooze of this dose is still being written: its Snooze is off meanwhile. */
    isSnoozing: (dose: Dose): boolean => isWriting(snoozeKey(dose)),
    /** Whether an as-needed log of this med is still being written: its Log a dose is off meanwhile. */
    isLoggingAsNeeded: (med: Med): boolean => isWriting(asNeededKey(med)),
  }
}

export type DoseActions = ReturnType<typeof useDoseActions>
