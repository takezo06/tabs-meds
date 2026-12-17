import { useEffect, useRef, useSyncExternalStore } from 'react'
import { nowForEvent } from '../../clock'
import { copy } from '../../copy'
import { clearLog, hasTakenLog, logAsNeeded, logDose } from '../../data/logs'
import { finishMed } from '../../data/meds'
import { deleteSnooze, nothingToUndo, snoozeDose, type Undo } from '../../data/snoozes'
import { lastDayOfCourse, todayDate } from '../../domain/doses'
import { formatTime } from '../../domain/format'
import type { Dose, DoseLog, LocalDate, Med, Settings, Snooze } from '../../domain/types'
import { useNotifier, type Notifier } from '../../notify/notifier'
import { haptic } from '../../ui/haptics'
import { useToast } from '../../ui/Toast'

/**
 * What the dose actions read: the data of the screen they act from (Today's `useTodayDoses`, the
 * missed-dose screen's `useMissedDoses`). Both give the logs of a range of whole days.
 */
export interface DoseData {
  /** True until the data has loaded; the lists are empty until then. */
  loading: boolean
  now: number
  tz: string
  today: LocalDate
  timeFormat: Settings['timeFormat']
  /** The logs whose slot lies in [logsFrom, logsTo). */
  logs: DoseLog[]
  logsFrom: number
  logsTo: number
  snoozes: Snooze[]
  /** Today's doses: a course ends with the last of them (finishIfLast). */
  todayDoses: Dose[]
}

/** What a guard key waits for: true once the write it guarded shows in the data on screen. */
type Shows = (day: DoseData) => boolean

/** What a write leaves to wait for: `shows` once it is in the data, for the dose at `slotAt`. */
type Pending = { shows: Shows; slotAt: number }

/**
 * A write that is over: its key stays guarded until `shows`, in any screen's data, or at once when
 * `slotAt` lies outside the range of logs the writing screen had (R87): a write there can never show
 * in that screen, and the dose would stay locked for good. Only the writer's range counts (B): a screen
 * with a narrower range must not free a key whose write can still show where it was made.
 */
type Written = Pending & { logsFrom: number; logsTo: number }

/** Whether a written key may be written again: what it wrote shows, or never can where it was written. */
const settled = ({ shows, slotAt, logsFrom, logsTo }: Written, day: DoseData): boolean =>
  shows(day) || slotAt < logsFrom || slotAt >= logsTo

/** A dose's log and its snooze (one med at one slot), and a med's as-needed log: what the guard keys on. */
const logKey = (dose: Dose): string => `log|${dose.med.id}|${dose.slotAt}`
const snoozeKey = (dose: Dose): string => `snooze|${dose.med.id}|${dose.slotAt}`
const asNeededKey = (med: Med): string => `asNeeded|${med.id}`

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

function guardChanged(): void {
  guardVersion += 1
  for (const listener of guardListeners) listener()
}

function subscribeGuard(listener: () => void): () => void {
  guardListeners.add(listener)
  return () => guardListeners.delete(listener)
}

/** Marks the items being written and returns them, leaving out any already being written or just written. */
function claim<T>(items: T[], keyOf: (item: T) => string): T[] {
  const fresh = items.filter((item) => !writing.has(keyOf(item)) && !written.has(keyOf(item)))
  for (const item of fresh) writing.add(keyOf(item))
  if (fresh.length > 0) guardChanged()
  return fresh
}

/** The write is over: once it succeeded, each key stays guarded until what it wrote shows. */
function release(keys: string[], shows: Map<string, Written> | null): void {
  for (const key of keys) {
    writing.delete(key)
    const showing = shows?.get(key)
    if (showing) written.set(key, showing)
  }
  guardChanged()
}

/** An Undo was pressed: the keys may be written again at once. */
function forget(keys: string[]): void {
  for (const key of keys) written.delete(key)
  guardChanged()
}

/** For tests: forgets every guarded dose. */
export function resetTakeGuard(): void {
  writing.clear()
  written.clear()
  guardChanged()
}

/** An error's kind for the log: its name ("QuotaExceededError"), never its message, which could name a med. */
export function errorKind(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'name' in error && typeof error.name === 'string') return error.name
  return typeof error
}

/** One call to the notifier, named by its kind for the log (never with a med name). */
export type NotifierCall = { kind: keyof Notifier; run: () => Promise<void> }

/**
 * R81: runs notifier calls one after the other, after `after`, without anyone awaiting them. A
 * call that fails is logged by its kind only and the next one still runs; one that never answers
 * holds up only the calls behind it, never the UI. Returns the chain, for calls that must follow.
 */
export function notifyInOrder(calls: NotifierCall[], after: Promise<void> = Promise.resolve()): Promise<void> {
  return calls.reduce(
    (chain, call) =>
      // run() inside a promise: one that throws at once is caught and logged like one that rejects (R87).
      chain.then(() =>
        Promise.resolve()
          .then(() => call.run())
          .catch((error: unknown) => {
            console.warn('Notifier call failed:', call.kind, errorKind(error))
          }),
      ),
    after,
  )
}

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
  useSyncExternalStore(subscribeGuard, () => guardVersion) // redraw as doses start and stop being written

  useEffect(() => {
    latest.current = day
  })
  // Fresh data: a guarded write that shows in it may be written again (E: only those, never all).
  useEffect(() => {
    let dropped = false
    for (const [key, entry] of written) {
      if (settled(entry, day)) {
        written.delete(key)
        dropped = true
      }
    }
    if (dropped) guardChanged()
  }, [day])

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
   * releases them at once and says so (R85); it never rejects.
   */
  async function guarded<T>(
    action: string,
    items: T[],
    keyOf: (item: T) => string,
    write: (fresh: T[]) => Promise<Map<string, Pending>>,
  ): Promise<void> {
    const fresh = claim(items, keyOf)
    if (fresh.length === 0) return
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
    if (shows) {
      for (const [key, entry] of shows) if (settled(entry, latest.current)) written.delete(key)
      guardChanged()
    }
  }

  /** Take on the card or the reminder: logs the doses at now. A dose already being written is left out. */
  async function take(doses: Dose[]): Promise<void> {
    const now = latest.current.now
    await guarded('take', doses, logKey, (fresh) => logAll(fresh, 'taken', now, copy.today.logged(time(now))))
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
    isTaking: (dose: Dose): boolean => writing.has(logKey(dose)),
    /** Whether a snooze of this dose is still being written: its Snooze is off meanwhile. */
    isSnoozing: (dose: Dose): boolean => writing.has(snoozeKey(dose)),
    /** Whether an as-needed log of this med is still being written: its Log a dose is off meanwhile. */
    isLoggingAsNeeded: (med: Med): boolean => writing.has(asNeededKey(med)),
  }
}

export type DoseActions = ReturnType<typeof useDoseActions>
