/** "HH:MM", 24-hour, zero-padded. */
export type LocalTime = string
/** "YYYY-MM-DD". */
export type LocalDate = string

/**
 * A phone's reminder times, with no med identity (DESIGN.md 6.1, 6.2).
 * `endDate` is inclusive. Weekday 0 is Sunday.
 */
export type TimeRule =
  | { kind: 'daily'; times: LocalTime[]; startDate: LocalDate; endDate?: LocalDate }
  | { kind: 'weekdays'; days: number[]; times: LocalTime[]; startDate: LocalDate; endDate?: LocalDate }
  | { kind: 'interval'; everyHours: number; startTime: LocalTime; startDate: LocalDate; endDate?: LocalDate }

export const LIMITS = {
  maxRules: 50,
  maxTimesPerRule: 24,
  minEveryHours: 1,
  maxEveryHours: 24,
  maxPendingSnoozes: 20,
  snoozeMinAheadMs: 60_000,
  snoozeMaxAheadMs: 86_400_000,
  maxBodyBytes: 16_384,
} as const
