export const UNITS = ['tablet', 'capsule', 'ml', 'drop', 'puff', 'injection', 'sachet', 'patch'] as const
export type Unit = (typeof UNITS)[number]

export const SHAPES = ['round', 'oval', 'capsule', 'liquid', 'injection', 'inhaler', 'other'] as const
export type Shape = (typeof SHAPES)[number]

/** Wall-clock time in the device's local time zone, "HH:MM" (24h). */
export type LocalTime = string

export type Schedule =
  | { kind: 'daily'; times: LocalTime[] }
  | { kind: 'weekdays'; days: number[]; times: LocalTime[] } // 0 = Sunday
  | { kind: 'interval'; everyHours: number; startTime: LocalTime } // fixed slots from startTime
  | { kind: 'asNeeded' }

export interface Med {
  id: string
  name: string
  amount: number // halves allowed, e.g. 0.5
  unit: Unit
  schedule: Schedule
  /** Optional course: local dates "YYYY-MM-DD", inclusive. */
  startDate: string
  endDate?: string
  look?: { shape: Shape; color: string }
  note?: string // e.g. "after breakfast"
  status: 'active' | 'finished'
}

export type DoseStatus = 'later' | 'due' | 'missed' | 'taken' | 'skipped'

export interface DoseLog {
  id: string
  medId: string
  /** ISO timestamp of the scheduled slot. */
  slotAt: string
  action: 'taken' | 'skipped'
  /** ISO timestamp of when it was actually taken. */
  takenAt?: string
}

export interface OutboxItem {
  id?: number
  type: 'schedule.upsert' | 'schedule.delete' | 'snooze' | 'timezone' | 'sync.blob'
  payload: unknown
  createdAt: string
}
