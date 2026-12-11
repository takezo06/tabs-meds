import { addDays } from '@tabs-meds/shared'
import { currentPeriod } from '../../data/meds'
import { dosesOnDate, todayDate } from '../../domain/doses'
import type { Med } from '../../domain/types'

/** How many days ahead to look for a med's first dose: a week holds every weekday. */
const DAYS_AHEAD = 8

/** Whether reminders have anything to say about `med`: it is active and has a schedule (not as needed). */
export function hasSchedule(med: Med): boolean {
  return med.status === 'active' && currentPeriod(med).schedule.kind !== 'asNeeded'
}

/**
 * The first slot of `med` after `now`, by the dose engine (so a schedule that starts later, or a
 * slot already past today, is skipped), within the next week; null when there is none.
 */
export function firstSlotAfter(med: Med, now: number, tz: string): number | null {
  let date = todayDate(now, tz)
  for (let day = 0; day < DAYS_AHEAD; day++) {
    const ahead = dosesOnDate([med], [], [], date, tz, now).filter((dose) => dose.slotAt > now)
    if (ahead.length > 0) return Math.min(...ahead.map((dose) => dose.slotAt))
    date = addDays(date, 1)
  }
  return null
}
