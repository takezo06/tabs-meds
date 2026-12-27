import type { LocalDate, MedSchedule } from '@tabs-meds/shared'

export type { LocalDate, LocalTime, Schedule, MedSchedule } from '@tabs-meds/shared'

export const UNITS = ['tablet', 'capsule', 'ml', 'drop', 'puff', 'injection', 'sachet', 'patch'] as const
export const SHAPES = ['round', 'oval', 'capsule', 'liquid', 'injection', 'inhaler', 'other'] as const
export const COLORS = ['white', 'yellow', 'orange', 'pink', 'red', 'blue', 'green', 'brown'] as const
export type Unit = (typeof UNITS)[number]
export type Shape = (typeof SHAPES)[number]
export type MedColor = (typeof COLORS)[number]

/** A stretch of time during which one schedule applied. Slots count only when from <= slotAt < (to ?? ∞). */
export interface SchedulePeriod extends MedSchedule {
  from: number
  to?: number
}

export interface Med {
  id: string
  name: string
  amount: number // halves allowed
  unit: Unit
  note?: string // "after breakfast"
  look?: { shape: Shape; color: MedColor }
  periods: SchedulePeriod[] // last one is current; never empty
  status: 'active' | 'finished'
  createdAt: number
}

export interface DoseLog {
  id: string
  medId: string
  slotAt: number // scheduled instant; for as-needed, equals `at`
  action: 'taken' | 'skipped'
  at: number // when it was taken / logged
}

export interface Snooze {
  id: string // also the server snoozeId
  medId: string
  slotAt: number
  fireAt: number
}

export type DoseStatus = 'later' | 'due' | 'missed' | 'taken' | 'skipped'

export interface Dose {
  med: Med
  slotAt: number
  status: DoseStatus
  log?: DoseLog
  snoozedUntil?: number
}

export const THEMES = ['system', 'light', 'dark'] as const
export const TIME_FORMATS = ['device', '12h', '24h'] as const

export interface Settings {
  theme: (typeof THEMES)[number]
  timeFormat: (typeof TIME_FORMATS)[number]
  missedReviewedUntil: number // unix ms; missed doses at or before this are not shown on the missed screen
  remindersHiddenUntil: number // "Reminders are off" line dismissed until
  device: { deviceId: string; token: string; vapidKey: string } | null // phase 2
  rulesRevision: number // phase 2
  lastTimeZone: string | null // phase 2
  accountOffered: boolean // the account offer has been shown on this device: never again
  sessionToEnd: string | null // a signed-out session the server has not heard about yet (account/tick.ts)
  celebratedOn: LocalDate | null // the last day Today played its "All done" seal on this device (PLAN-delight.md)
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  timeFormat: 'device',
  missedReviewedUntil: 0,
  remindersHiddenUntil: 0,
  device: null,
  rulesRevision: 0,
  lastTimeZone: null,
  accountOffered: false,
  sessionToEnd: null,
  celebratedOn: null,
}

// phase 2
export type OutboxItem =
  | { id?: number; kind: 'putRules'; createdAt: number; attempts: number; nextAttemptAt: number }
  | { id?: number; kind: 'createSnooze'; snoozeId: string; fireAt: number; createdAt: number; attempts: number; nextAttemptAt: number }
  | { id?: number; kind: 'deleteSnooze'; snoozeId: string; createdAt: number; attempts: number; nextAttemptAt: number }
  | { id?: number; kind: 'putSubscription'; createdAt: number; attempts: number; nextAttemptAt: number }
