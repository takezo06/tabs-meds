import { addDays, localToUtc, zonedParts } from '@tabs-meds/shared'
import { useLiveQuery } from 'dexie-react-hooks'
import { useMemo } from 'react'
import { deviceTimeZone, useNow } from '../../clock'
import { useLogsBetween } from '../../data/logs'
import { useMeds } from '../../data/meds'
import { getSetting, useSetting } from '../../data/settings'
import { useSnoozes } from '../../data/snoozes'
import { dosesOnDate, missedToReview, todayDate } from '../../domain/doses'
import type { Dose, DoseLog, LocalDate, Med, Settings, Snooze } from '../../domain/types'
import type { DoseData } from './actions'

/** What the missed-dose screen reads. */
export interface MissedData extends DoseData {
  /** The missed doses to ask about, oldest first: of active meds (R54), within 24 hours, after the last review. */
  missed: Dose[]
  /**
   * R90: the earliest slot among the same meds' doses of the last 24 hours that are still Due now
   * (in their hour, or snoozed), or null. Leaving the screen never marks it or anything after it reviewed.
   */
  earliestOpen: number | null
}

/** The raw inputs, loaded or not: what the redirect reads, working the doses out only when it looks (H). */
export interface MissedInputs {
  now: number
  tz: string
  today: LocalDate
  timeFormat: Settings['timeFormat']
  logsFrom: number
  logsTo: number
  /** Each undefined while it loads. */
  meds: Med[] | undefined
  logs: DoseLog[] | undefined
  snoozes: Snooze[] | undefined
  reviewedUntil: number | undefined
}

type Loaded = MissedInputs & { meds: Med[]; logs: DoseLog[]; snoozes: Snooze[]; reviewedUntil: number }

const NONE: never[] = []
const DAY_MS = 24 * 60 * 60_000

/**
 * Whether the med's course ended before `today`: finishEndedCourses's own rule (data/meds.ts: the
 * current period, the last one, has an endDate before today). That file keeps the rule private
 * (`currentPeriod`), and no exported helper gives it, so it is restated here word for word.
 */
const endedBefore = (med: Med, today: LocalDate): boolean => {
  const endDate = med.periods.at(-1)?.endDate
  return endDate !== undefined && endDate < today
}

/** Whether every input has loaded. */
export const loaded = (inputs: MissedInputs): inputs is Loaded =>
  inputs.meds !== undefined && inputs.logs !== undefined && inputs.snoozes !== undefined && inputs.reviewedUntil !== undefined

/**
 * R54: the meds the screen asks about, active ones only. A course that ended before today counts as
 * finished already: the ended-course check finishes it on start, but its write can reach `meds` a
 * moment after the check reports done, and the redirect must not open the screen for it in between.
 */
const asked = ({ meds, today }: Loaded): Med[] => meds.filter((med) => med.status === 'active' && !endedBefore(med, today))

/** The missed doses to ask about now. */
export function missedNow(inputs: Loaded): Dose[] {
  return missedToReview(asked(inputs), inputs.logs, inputs.snoozes, inputs.tz, inputs.now, inputs.reviewedUntil)
}

/** R90: the earliest slot of the last 24 hours whose dose is still Due now, or null. */
function earliestOpen(inputs: Loaded): number | null {
  const { logs, snoozes, tz, now, today } = inputs
  const since = now - DAY_MS
  const meds = asked(inputs)
  for (let date = zonedParts(since, tz).date; date <= today; date = addDays(date, 1)) {
    const open = dosesOnDate(meds, logs, snoozes, date, tz, now).find((dose) => dose.status === 'due' && dose.slotAt >= since)
    if (open) return open.slotAt // oldest first, and the dates go in order
  }
  return null
}

/**
 * The inputs of the missed doses, kept up to date. The logs load for whole days, from the start of
 * the day 24 hours ago to the start of tomorrow in the device's zone, so the query changes once a
 * day, not on every tick of the clock.
 */
export function useMissedInputs(): MissedInputs {
  const now = useNow()
  const tz = deviceTimeZone()
  const today = todayDate(now, tz)
  const since = zonedParts(now - DAY_MS, tz).date
  const logsFrom = localToUtc(since, '00:00', tz)
  const logsTo = localToUtc(addDays(today, 1), '00:00', tz)
  const meds = useMeds()
  const snoozes = useSnoozes()
  const logs = useLogsBetween(logsFrom, logsTo)
  const timeFormat = useSetting('timeFormat')
  // useSetting gives the default (0) while it loads, which would bring back every miss already
  // reviewed: the redirect must know the stored value before it decides, so this waits for it.
  const reviewedUntil = useLiveQuery(() => getSetting('missedReviewedUntil'))
  return { now, tz, today, timeFormat, logsFrom, logsTo, meds, logs, snoozes, reviewedUntil }
}

/** The missed doses of the last 24 hours, and what the dose actions need, kept up to date. */
export function useMissedDoses(): MissedData {
  const inputs = useMissedInputs()
  const { now, tz, today, timeFormat, logsFrom, logsTo, meds, logs, snoozes, reviewedUntil } = inputs

  return useMemo(() => {
    const base = { now, tz, today, timeFormat, logsFrom, logsTo }
    const all = { ...base, meds, logs, snoozes, reviewedUntil }
    if (!loaded(all)) {
      return { ...base, loading: true, logs: NONE, snoozes: NONE, todayDoses: NONE, missed: NONE, earliestOpen: null }
    }
    return {
      ...base,
      loading: false,
      logs: all.logs,
      snoozes: all.snoozes,
      todayDoses: dosesOnDate(all.meds, all.logs, all.snoozes, today, tz, now),
      missed: missedNow(all),
      earliestOpen: earliestOpen(all),
    }
    // `inputs` itself is a new object each render: its parts are the dependencies.
  }, [meds, snoozes, logs, reviewedUntil, now, tz, today, timeFormat, logsFrom, logsTo])
}
