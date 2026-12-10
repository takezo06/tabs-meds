import type { LocalDate, LocalTime } from './rules'

/**
 * How a med is taken, as the phone stores it (DESIGN.md §4). Every kind except
 * `asNeeded` corresponds to one `TimeRule` kind; as-needed meds send the server nothing.
 */
export type Schedule =
  | { kind: 'daily'; times: LocalTime[] }
  | { kind: 'weekdays'; days: number[]; times: LocalTime[] } // 0 = Sunday
  | { kind: 'interval'; everyHours: number; startTime: LocalTime } // integer 1–24, fixed daily slots
  | { kind: 'asNeeded' }

export interface MedSchedule {
  schedule: Schedule
  startDate: LocalDate
  endDate?: LocalDate // inclusive
}
