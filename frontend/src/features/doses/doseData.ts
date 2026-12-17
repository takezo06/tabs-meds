import type { Dose, DoseLog, LocalDate, Settings, Snooze } from '../../domain/types'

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
