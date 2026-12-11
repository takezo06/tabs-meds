import { addDays, localToUtc, zonedParts } from '@tabs-meds/shared'
import { useLiveQuery } from 'dexie-react-hooks'
import { useMemo } from 'react'
import { deviceTimeZone, useNow } from '../../clock'
import { useLogsBetween } from '../../data/logs'
import { useMeds } from '../../data/meds'
import { getSetting, useSetting } from '../../data/settings'
import { useSnoozes } from '../../data/snoozes'
import { dosesOnDate, missedToReview, todayDate } from '../../domain/doses'
import type { Dose, LocalDate, Med } from '../../domain/types'
import type { DoseData } from './actions'

/** What the missed-dose screen and the redirect to it read. */
export interface MissedData extends DoseData {
  /** The missed doses to ask about, oldest first: of active meds (R54), within 24 hours, after the last review. */
  missed: Dose[]
}

const NONE: never[] = []

/**
 * Whether the med's course ended before `today`: finishEndedCourses's own rule (data/meds.ts: the
 * current period, the last one, has an endDate before today). That file keeps the rule private
 * (`currentPeriod`), and no exported helper gives it, so it is restated here word for word.
 */
const endedBefore = (med: Med, today: LocalDate): boolean => {
  const endDate = med.periods.at(-1)?.endDate
  return endDate !== undefined && endDate < today
}

const DAY_MS = 24 * 60 * 60_000

/**
 * The missed doses of the last 24 hours, kept up to date. The logs load for whole days, from the
 * start of the day 24 hours ago to the start of tomorrow in the device's zone, so the query changes
 * once a day, not on every tick of the clock.
 */
export function useMissedDoses(): MissedData {
  const now = useNow()
  const tz = deviceTimeZone()
  const today = todayDate(now, tz)
  const since = zonedParts(now - DAY_MS, tz).date
  const meds = useMeds()
  const snoozes = useSnoozes()
  const logsFrom = localToUtc(since, '00:00', tz)
  const logsTo = localToUtc(addDays(today, 1), '00:00', tz)
  const logs = useLogsBetween(logsFrom, logsTo)
  const timeFormat = useSetting('timeFormat')
  // useSetting gives the default (0) while it loads, which would bring back every miss already
  // reviewed: the redirect must know the stored value before it decides, so this waits for it.
  const reviewedUntil = useLiveQuery(() => getSetting('missedReviewedUntil'))

  return useMemo(() => {
    const base = { now, tz, today, timeFormat, logsFrom, logsTo }
    if (meds === undefined || snoozes === undefined || logs === undefined || reviewedUntil === undefined) {
      return { ...base, loading: true, logs: NONE, snoozes: NONE, todayDoses: NONE, missed: NONE }
    }
    // R54: active meds only. A course that ended before today counts as finished already: the
    // ended-course check finishes it on start, but its write can reach `meds` a moment after the
    // check reports done, and the redirect must not open the screen for it in between.
    const active = meds.filter((med) => med.status === 'active' && !endedBefore(med, today))
    return {
      ...base,
      loading: false,
      logs,
      snoozes,
      todayDoses: dosesOnDate(meds, logs, snoozes, today, tz, now),
      missed: missedToReview(active, logs, snoozes, tz, now, reviewedUntil),
    }
  }, [meds, snoozes, logs, reviewedUntil, now, tz, today, timeFormat, logsFrom, logsTo])
}
