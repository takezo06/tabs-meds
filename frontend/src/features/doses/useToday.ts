import { addDays, localToUtc } from '@tabs-meds/shared'
import { useMemo } from 'react'
import { deviceTimeZone, useNow } from '../../clock'
import { useLogsBetween } from '../../data/logs'
import { useMeds } from '../../data/meds'
import { useSetting } from '../../data/settings'
import { useSnoozes } from '../../data/snoozes'
import { dosesOnDate, todayDate } from '../../domain/doses'
import type { Dose, DoseLog, LocalDate, Med, Settings, Snooze } from '../../domain/types'

/** What Today, its log sheet and the in-app reminder read: the doses of today, at `now`. */
export interface TodayData {
  /** True until meds, logs and snoozes have loaded; the lists below are empty until then. */
  loading: boolean
  now: number
  tz: string
  today: LocalDate
  timeFormat: Settings['timeFormat']
  meds: Med[]
  /** Logs whose slot is yesterday or today: scheduled doses, and as-needed logs (slot = time taken). */
  logs: DoseLog[]
  /** The range `logs` covers, [logsFrom, logsTo): the start of yesterday to the start of tomorrow. */
  logsFrom: number
  logsTo: number
  snoozes: Snooze[]
  /** Today's doses, for the list and the progress (Review Focus 2). */
  todayDoses: Dose[]
  /** R55: yesterday's doses still Due now (a 23:30 dose snoozed past midnight), then today's. For the Next card and the reminder. */
  ahead: Dose[]
}

const NONE: never[] = []

/**
 * Today's doses, kept up to date. The logs load for a range of whole days (yesterday and today
 * in the device's zone), so the query changes once a day, not on every tick of the clock.
 */
export function useTodayDoses(): TodayData {
  const now = useNow()
  const tz = deviceTimeZone()
  const today = todayDate(now, tz)
  const yesterday = addDays(today, -1)
  const meds = useMeds()
  const snoozes = useSnoozes()
  const logsFrom = localToUtc(yesterday, '00:00', tz)
  const logsTo = localToUtc(addDays(today, 1), '00:00', tz)
  const logs = useLogsBetween(logsFrom, logsTo)
  const timeFormat = useSetting('timeFormat')

  return useMemo(() => {
    if (meds === undefined || snoozes === undefined || logs === undefined) {
      return {
        loading: true,
        now,
        tz,
        today,
        timeFormat,
        meds: NONE,
        logs: NONE,
        logsFrom,
        logsTo,
        snoozes: NONE,
        todayDoses: NONE,
        ahead: NONE,
      }
    }
    const todayDoses = dosesOnDate(meds, logs, snoozes, today, tz, now)
    const stillDue = dosesOnDate(meds, logs, snoozes, yesterday, tz, now).filter((dose) => dose.status === 'due')
    return {
      loading: false,
      now,
      tz,
      today,
      timeFormat,
      meds,
      logs,
      logsFrom,
      logsTo,
      snoozes,
      todayDoses,
      ahead: [...stillDue, ...todayDoses],
    }
  }, [meds, snoozes, logs, logsFrom, logsTo, now, tz, today, yesterday, timeFormat])
}
