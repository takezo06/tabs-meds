import { addDays, DAY_MS, localToUtc, scheduleToRule, slotsOnDate, zonedParts } from '@tabs-meds/shared'
import type { Dose, DoseLog, DoseStatus, LocalDate, Med, Schedule, SchedulePeriod, Snooze } from './types'

/**
 * The dose engine (DESIGN.md §4): which doses a day holds and the state of each, Taken, Due now,
 * Later, Missed or Skipped. Today, the missed-dose screen, History and the reminders all decide
 * through these functions, so they agree.
 *
 * Pure: every function is given the time (`now`, unix ms) and the zone whose wall clock to read
 * (`tz`, an IANA name). Dates and times must be well formed, as in the shared package.
 */

/** How long a dose stays Due now after its slot, or after its latest snooze. */
export const DUE_WINDOW_MS = 60 * 60_000

/**
 * The state of a dose at `now`. A log decides it outright. Otherwise the dose is Later before its
 * slot, then Due now until 60 minutes after the slot or after `snoozedUntil`, whichever is later
 * (exactly 60 minutes is still Due now), and Missed after that. So a snoozed dose never turns
 * Missed while it is snoozed.
 */
export function statusOf(
  slotAt: number,
  log: DoseLog | undefined,
  snoozedUntil: number | undefined,
  now: number,
): DoseStatus {
  if (log !== undefined) return log.action
  if (now < slotAt) return 'later'
  return now <= Math.max(slotAt, snoozedUntil ?? slotAt) + DUE_WINDOW_MS ? 'due' : 'missed'
}

/**
 * The scheduled doses whose slot falls on `date` in `tz`, for active and finished meds alike,
 * oldest first, then by med name, then by med id. Each med gives one dose per slot instant.
 *
 * A period gives the slots of its schedule on `date` that fall in its own span, from `from` up to
 * (not including) `to`: an edit or a finish takes effect at that instant, and a med added mid-day
 * is never born Missed. A slot belongs to the day it was scheduled on, so a 23:30 dose logged at
 * 00:10 stays on the day before.
 *
 * A schedule edit applies from now, and the old schedule's past unlogged slots that day drop out,
 * snoozed ones too (the spec, R53). An edit is where a period ends and the next one starts at that
 * same instant with another schedule. Schedules compare as values: kind, times, days, interval hours
 * and start time, with times and days as sets, as the rules read them (R58). So a period gives no
 * slots on the local date of the edit that ended its schedule, and its usual slots on every earlier
 * date.
 *
 * A change of dates alone (start or end) is no edit: the periods it splits are one schedule, so their
 * slots before it stay, unless a real edit ends that schedule later the same day (R58). A finish is
 * no edit either, even with a restart later: it keeps its slots before `to`.
 *
 * Logged doses never vanish: a log on `date` that no slot matches any more still shows, unless it is
 * an as-needed log, which is History's, not this list's. An as-needed log is one written at its slot
 * (`at === slotAt`, as logAsNeeded writes it) that an as-needed period covers. A scheduled dose
 * logged early or late is not one, even when the med became as needed before its slot (R59). That
 * is also how the logged doses of an edited period stay on the day of the edit. A dose's snooze is
 * the latest `fireAt` among the snoozes for its med and slot.
 */
export function dosesOnDate(
  meds: Med[],
  logs: DoseLog[],
  snoozes: Snooze[],
  date: LocalDate,
  tz: string,
  now: number,
): Dose[] {
  const near = nearDate(date)
  const nearLogs = logs.filter((log) => near.start <= log.slotAt && log.slotAt < near.end)
  const logFor = new Map(nearLogs.map((log) => [doseKey(log.medId, log.slotAt), log]))
  const snoozedUntil = latestFireAt(snoozes)

  const doses: Dose[] = []
  for (const med of meds) {
    const slots = new Set<number>()
    for (const [index, period] of med.periods.entries()) {
      if (period.from >= near.end || (period.to ?? Infinity) <= near.start) continue
      if (editedOn(med.periods, index, date, tz)) continue
      for (const slotAt of periodSlots(period, date, tz)) slots.add(slotAt)
    }
    for (const log of nearLogs) {
      if (log.medId !== med.id || slots.has(log.slotAt)) continue
      if (zonedParts(log.slotAt, tz).date === date && !isAsNeededLog(med, log)) slots.add(log.slotAt)
    }
    for (const slotAt of slots) {
      const key = doseKey(med.id, slotAt)
      doses.push(makeDose(med, slotAt, logFor.get(key), snoozedUntil.get(key), now))
    }
  }
  return doses.sort(bySlotThenMed)
}

/** The date on the wall clock of `tz` at `now`: what "today" means for the doses. */
export function todayDate(now: number, tz: string): LocalDate {
  return zonedParts(now, tz).date
}

/**
 * Whether a dose's row says when the dose was due. A Taken dose already says when it was taken, and two
 * nearly equal times only crowd the row: it says both when they are more than an hour apart, early or
 * late, or fall on different dates. A dose in any other state always says when it was due.
 */
export function showsSlotTime(dose: Dose, tz: string): boolean {
  if (dose.status !== 'taken' || dose.log === undefined) return true
  const { at } = dose.log
  return Math.abs(at - dose.slotAt) > DUE_WINDOW_MS || todayDate(at, tz) !== todayDate(dose.slotAt, tz)
}

/**
 * The doses for the Next card: the earliest slot with a dose Due now, or else the earliest slot
 * with a dose for Later, and every dose at that slot that is Due now or Later (meds taken at the
 * same minute share one card). Null when no dose is either.
 */
export function nextGroup(doses: Dose[]): { slotAt: number; doses: Dose[] } | null {
  const slotAt = earliestSlot(doses, 'due') ?? earliestSlot(doses, 'later')
  if (slotAt === undefined) return null
  return { slotAt, doses: doses.filter((dose) => dose.slotAt === slotAt && isAhead(dose.status)) }
}

/** "2 of 4 taken". The day is all done when it has doses and each one is taken or skipped. */
export function dayProgress(doses: Dose[]): { taken: number; total: number; allDone: boolean } {
  const taken = doses.filter((dose) => dose.status === 'taken').length
  const total = doses.length
  const allDone = total > 0 && doses.every((dose) => dose.status === 'taken' || dose.status === 'skipped')
  return { taken, total, allDone }
}

/**
 * The missed doses for the missed-dose screen, oldest first (then by med name, then by med id): those
 * Missed at `now` whose slot is at most 24 hours ago and after `reviewedUntil`. It looks at every local
 * date from the one 24 hours ago through today, so a dose from late yesterday shows after midnight.
 */
export function missedToReview(
  meds: Med[],
  logs: DoseLog[],
  snoozes: Snooze[],
  tz: string,
  now: number,
  reviewedUntil: number,
): Dose[] {
  return dosesOfLastDay(meds, logs, snoozes, tz, now)
    .filter((dose) => dose.status === 'missed' && dose.slotAt > reviewedUntil)
    .sort(bySlotThenMed)
}

/** Whether `date` is the end date of the med's current (last) period: "Last day of Amoxicillin." */
export function lastDayOfCourse(med: Med, date: LocalDate): boolean {
  return med.periods.at(-1)?.endDate === date
}

/**
 * R58: whether two schedules are the same: same kind and values, with times and days as sets.
 * D2's med form tells an edit from a change of dates by it (R56): one rule, so form and engine agree.
 */
export function sameSchedule(a: Schedule, b: Schedule): boolean {
  switch (a.kind) {
    case 'daily':
      return b.kind === 'daily' && sameSet(a.times, b.times)
    case 'weekdays':
      return b.kind === 'weekdays' && sameSet(a.days, b.days) && sameSet(a.times, b.times)
    case 'interval':
      return b.kind === 'interval' && a.everyHours === b.everyHours && a.startTime === b.startTime
    case 'asNeeded':
      return b.kind === 'asNeeded'
  }
}

/**
 * R9, R59: whether `log` is an as-needed log: written at its slot, as logAsNeeded does, under an
 * as-needed period. A log no period covers is not one.
 * History (F2) lists as-needed logs by it and dosesOnDate leaves the same ones out: each shows once.
 */
export function isAsNeededLog(med: Med, log: DoseLog): boolean {
  if (log.at !== log.slotAt) return false // logged early or late: a scheduled dose
  return med.periods.find((period) => covers(period, log.slotAt))?.schedule.kind === 'asNeeded'
}

/**
 * Bounds on the instants whose wall clock can read `date` in any zone: from a day before its
 * midnight in UTC to two days after, since no zone is a day or more away from UTC. Logs and
 * periods outside them are skipped without a call into Intl, which matters when History builds
 * many days from many logs.
 */
function nearDate(date: LocalDate): { start: number; end: number } {
  const midnightUtc = Date.parse(`${date}T00:00:00Z`)
  return { start: midnightUtc - DAY_MS, end: midnightUtc + 2 * DAY_MS }
}

/** The current period: the last one (a med always has one). */
export function currentPeriod(med: Med): SchedulePeriod {
  return med.periods[med.periods.length - 1]
}

/** Whether the med's course ended before `today`: its current period has an end date earlier than today. */
export function courseEndedBefore(med: Med, today: LocalDate): boolean {
  const { endDate } = currentPeriod(med)
  return endDate !== undefined && endDate < today
}

/**
 * The doses whose slot is at most 24 hours before `now`, oldest date first. It looks at every local date
 * from the one 24 hours ago through today, so a dose from late yesterday counts after midnight.
 */
export function dosesOfLastDay(meds: Med[], logs: DoseLog[], snoozes: Snooze[], tz: string, now: number): Dose[] {
  const since = now - DAY_MS
  const today = todayDate(now, tz)
  const doses: Dose[] = []
  for (let date = zonedParts(since, tz).date; date <= today; date = addDays(date, 1)) {
    for (const dose of dosesOnDate(meds, logs, snoozes, date, tz, now)) if (dose.slotAt >= since) doses.push(dose)
  }
  return doses
}

/** One med's dose at one slot. Logs and snoozes are matched by this. */
export function doseKey(medId: string, slotAt: number): string {
  return `${medId}|${slotAt}`
}

/** Each tap on Snooze adds a row, so a dose waits for the latest one. */
function latestFireAt(snoozes: Snooze[]): Map<string, number> {
  const latest = new Map<string, number>()
  for (const snooze of snoozes) {
    const key = doseKey(snooze.medId, snooze.slotAt)
    const fireAt = latest.get(key)
    if (fireAt === undefined || snooze.fireAt > fireAt) latest.set(key, snooze.fireAt)
  }
  return latest
}

/** The slot instants `period` gives on `date`: its schedule's times there that fall in its span. */
function periodSlots(period: SchedulePeriod, date: LocalDate, tz: string): number[] {
  const rule = scheduleToRule(period)
  if (rule === null) return [] // as needed: no slots
  return slotsOnDate(rule, date)
    .map((time) => localToUtc(date, time, tz))
    .filter((slotAt) => covers(period, slotAt))
}

/**
 * R53, R58: whether an edit ended the schedule of `periods[index]` on `date`. It follows the schedule
 * through the periods after it that start exactly where the one before ends with the same schedule
 * (changes of dates alone), to the first that brings another schedule. That edit's instant must fall
 * on `date` in `tz`. A finish has no period after it, and a restart starts later: neither is an edit.
 */
function editedOn(periods: readonly SchedulePeriod[], index: number, date: LocalDate, tz: string): boolean {
  let last = periods[index]
  for (const next of periods.slice(index + 1)) {
    if (last.to === undefined || next.from !== last.to) return false // not back to back: a finish, then a restart
    if (!sameSchedule(last.schedule, next.schedule)) return zonedParts(last.to, tz).date === date
    last = next // the same schedule with other dates: it carries on
  }
  return false // still current, or finished
}

/** Whether two lists hold the same values in any order, repeats aside, as slotsOnDate reads them. */
function sameSet<T>(a: readonly T[], b: readonly T[]): boolean {
  const inA = new Set(a)
  const inB = new Set(b)
  return inA.size === inB.size && [...inA].every((value) => inB.has(value))
}

function covers(period: SchedulePeriod, instant: number): boolean {
  return period.from <= instant && instant < (period.to ?? Infinity)
}

function makeDose(
  med: Med,
  slotAt: number,
  log: DoseLog | undefined,
  snoozedUntil: number | undefined,
  now: number,
): Dose {
  const dose: Dose = { med, slotAt, status: statusOf(slotAt, log, snoozedUntil, now) }
  if (log !== undefined) dose.log = log
  if (snoozedUntil !== undefined) dose.snoozedUntil = snoozedUntil
  return dose
}

function isAhead(status: DoseStatus): boolean {
  return status === 'due' || status === 'later'
}

function earliestSlot(doses: Dose[], status: DoseStatus): number | undefined {
  let earliest: number | undefined
  for (const dose of doses) {
    if (dose.status === status && (earliest === undefined || dose.slotAt < earliest)) earliest = dose.slotAt
  }
  return earliest
}

/** Oldest slot first; at the same instant by med name, then by med id, so the order never wavers. */
function bySlotThenMed(a: Dose, b: Dose): number {
  return a.slotAt - b.slotAt || a.med.name.localeCompare(b.med.name) || compareIds(a.med.id, b.med.id)
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}
