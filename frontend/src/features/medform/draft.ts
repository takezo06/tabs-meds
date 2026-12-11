import { zonedParts } from '@tabs-meds/shared'
import type { MedInput } from '../../data/meds'
import { todayDate } from '../../domain/doses'
import {
  COLORS,
  SHAPES,
  type LocalDate,
  type LocalTime,
  type Med,
  type MedColor,
  type MedSchedule,
  type Schedule,
  type Settings,
  type Shape,
  type Unit,
} from '../../domain/types'
import type { MedErrors } from './validate'

/** One time in the times list. The id keeps its field in place while the list changes. */
export interface TimeEntry {
  id: string
  value: LocalTime | null // null while any part of the field is empty (ruling R65)
}

/**
 * The med as the form holds it while it is being filled in. Every kind keeps its own
 * fields, so switching "How often?" back and forth loses nothing.
 */
export interface MedDraft {
  name: string
  amount: number
  unit: Unit
  note: string
  kind: Schedule['kind']
  times: TimeEntry[] // every day and some days
  days: number[] // some days; 0 = Sunday
  everyHours: number // every few hours
  startTime: LocalTime | null // every few hours: the first dose of the day
  startDate: LocalDate | null
  startShown: boolean // false: "Starts today · Change"
  stopOnDate: boolean
  endDate: LocalDate | null
  shape: Shape | null
  color: MedColor | null
}

/** The fields each step shows, in screen order: an error moves focus to the first of them. */
export const STEP_FIELDS: readonly (readonly (keyof MedErrors)[])[] = [
  ['name', 'amount', 'unit'],
  ['schedule', 'times', 'note', 'startDate', 'endDate'],
  ['look'],
]

export const MIN_AMOUNT = 0.5
export { MAX_AMOUNT } from './validate'
export const AMOUNT_STEP = 0.5
export const DEFAULT_EVERY_HOURS = 8

/** A new med: 1 tablet every day, one time at the next round hour, starting today. */
export function newDraft(now: number, tz: string): MedDraft {
  const time = nextRoundHour(now, tz, [])
  return {
    name: '',
    amount: 1,
    unit: 'tablet',
    note: '',
    kind: 'daily',
    times: [newTimeEntry(time)],
    days: [],
    everyHours: DEFAULT_EVERY_HOURS,
    startTime: time,
    startDate: todayDate(now, tz),
    startShown: false,
    stopOnDate: false,
    endDate: null,
    shape: null,
    color: null,
  }
}

/**
 * A med as the edit page's draft: its own fields, and its current period's schedule
 * and dates. Fields its schedule kind doesn't use keep the new-med defaults, so
 * switching "How often?" on the edit page starts from them. A start date other than
 * today shows as a date field; today's stays behind "Starts today · Change".
 */
export function medDraft(med: Med, now: number, tz: string): MedDraft {
  return {
    ...newDraft(now, tz),
    name: med.name,
    amount: med.amount,
    unit: med.unit,
    note: med.note ?? '',
    ...scheduleDraft(med.periods[med.periods.length - 1], now, tz),
    shape: med.look?.shape ?? null,
    color: med.look?.color ?? null,
  }
}

/** The draft's schedule fields for a stored schedule and its dates (see medDraft). */
export function scheduleDraft(
  { schedule, startDate, endDate }: MedSchedule,
  now: number,
  tz: string,
): Pick<MedDraft, 'kind' | 'times' | 'days' | 'everyHours' | 'startTime' | 'startDate' | 'startShown' | 'stopOnDate' | 'endDate'> {
  const fresh = newDraft(now, tz)
  return {
    kind: schedule.kind,
    times: schedule.kind === 'daily' || schedule.kind === 'weekdays' ? schedule.times.map(newTimeEntry) : fresh.times,
    days: schedule.kind === 'weekdays' ? [...schedule.days] : fresh.days,
    everyHours: schedule.kind === 'interval' ? schedule.everyHours : fresh.everyHours,
    startTime: schedule.kind === 'interval' ? schedule.startTime : fresh.startTime,
    startDate,
    startShown: startDate !== todayDate(now, tz),
    stopOnDate: endDate !== undefined,
    endDate: endDate ?? null,
  }
}

export function newTimeEntry(value: LocalTime | null): TimeEntry {
  return { id: crypto.randomUUID(), value }
}

/**
 * The first round hour after `now` on the wall clock of `tz` that is not in `taken`
 * (9:20 -> 10:00, 9:00 -> 10:00, 23:20 -> 00:00), so a new time never repeats one
 * already in the list. Every hour taken: the next round hour anyway.
 */
export function nextRoundHour(now: number, tz: string, taken: readonly (LocalTime | null)[]): LocalTime {
  const hour = Number(zonedParts(now, tz).time.slice(0, 2))
  for (let step = 1; step <= 24; step++) {
    const time = `${String((hour + step) % 24).padStart(2, '0')}:00`
    if (!taken.includes(time)) return time
  }
  return `${String((hour + 1) % 24).padStart(2, '0')}:00`
}

/** The filled-in times sorted without repeats (the first of each keeps its field), then the empty ones. */
export function tidyTimes(times: readonly TimeEntry[]): TimeEntry[] {
  const seen = new Set<LocalTime>()
  const filled: TimeEntry[] = []
  for (const entry of times) {
    if (entry.value === null || seen.has(entry.value)) continue
    seen.add(entry.value)
    filled.push(entry)
  }
  filled.sort((a, b) => ((a.value as LocalTime) < (b.value as LocalTime) ? -1 : 1))
  return [...filled, ...times.filter((entry) => entry.value === null)]
}

/** Whether two lists hold the same entries in the same order. */
export function sameEntries(a: readonly TimeEntry[], b: readonly TimeEntry[]): boolean {
  return a.length === b.length && a.every((entry, index) => entry === b[index])
}

/**
 * What the draft says, for validateMedInput. An empty field becomes '' so that it
 * fails there, in words; "Stop on a date" with no date is endDate ''. With
 * `withLook` false (Skip), or with no shape and no color, there is no look; half a
 * look is completed by lookOf.
 */
export function draftToInput(draft: MedDraft, withLook = true): Partial<MedInput> {
  const look = withLook ? lookOf(draft) : undefined
  return {
    name: draft.name,
    amount: draft.amount,
    unit: draft.unit,
    note: draft.note,
    ...(look === undefined ? {} : { look }),
    schedule: scheduleOf(draft),
    startDate: draft.startDate ?? '',
    ...(draft.stopOnDate ? { endDate: draft.endDate ?? '' } : {}),
  }
}

function scheduleOf(draft: MedDraft): Schedule {
  const times = draft.times.map((entry) => entry.value ?? '')
  switch (draft.kind) {
    case 'daily':
      return { kind: 'daily', times }
    case 'weekdays':
      return { kind: 'weekdays', days: draft.days, times }
    case 'interval':
      return { kind: 'interval', everyHours: draft.everyHours, startTime: draft.startTime ?? '' }
    case 'asNeeded':
      return { kind: 'asNeeded' }
  }
}

/** The half of a look that is not picked yet: the first of each list (round, white). */
export const DEFAULT_SHAPE: Shape = SHAPES[0]
export const DEFAULT_COLOR: MedColor = COLORS[0]

/**
 * The look the draft stands for: with only a shape or only a color picked, the other
 * half is its default, as the step 3 preview shows it. None when neither is picked.
 */
export function lookOf(draft: MedDraft): MedInput['look'] {
  if (draft.shape === null && draft.color === null) return undefined
  return { shape: draft.shape ?? DEFAULT_SHAPE, color: draft.color ?? DEFAULT_COLOR }
}

/** The Time format setting as a time field's hour cycle: the phone's own for 'device'. */
export function hourCycleOf(pref: Settings['timeFormat']): 12 | 24 | undefined {
  return pref === '12h' ? 12 : pref === '24h' ? 24 : undefined
}
