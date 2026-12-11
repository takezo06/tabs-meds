import { addDays, localToUtc, scheduleToRule, slotsOnDate, zonedParts } from '@tabs-meds/shared'
import type { Dose, DoseLog, DoseStatus, LocalDate, Med, SchedulePeriod, Snooze } from './types'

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

const DAY_MS = 24 * 60 * 60_000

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
 * A schedule edit applies from now, and the old schedule's past unlogged slots that day drop out
 * (the spec, R53). So a period an edit closed, one whose next period starts exactly at its `to`,
 * gives no slots on the local date of its `to`, and its usual slots on every earlier date. A finish
 * is no edit, even with a restart later: it keeps its slots before `to`.
 *
 * Logged doses never vanish: a log on `date` that no slot matches any more still shows, unless the
 * period covering its slot is as needed (those logs are History's, not this list's). That is also
 * how the logged doses of an edited period stay on the day of the edit. A dose's snooze is the
 * latest `fireAt` among the snoozes for its med and slot.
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
      if (editedOn(period, med.periods[index + 1], date, tz)) continue
      for (const slotAt of periodSlots(period, date, tz)) slots.add(slotAt)
    }
    for (const log of nearLogs) {
      if (log.medId !== med.id || slots.has(log.slotAt)) continue
      if (zonedParts(log.slotAt, tz).date === date && !isAsNeeded(med, log.slotAt)) slots.add(log.slotAt)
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
  const since = now - DAY_MS
  const today = todayDate(now, tz)
  const missed: Dose[] = []
  for (let date = zonedParts(since, tz).date; date <= today; date = addDays(date, 1)) {
    for (const dose of dosesOnDate(meds, logs, snoozes, date, tz, now)) {
      if (dose.status === 'missed' && dose.slotAt >= since && dose.slotAt > reviewedUntil) missed.push(dose)
    }
  }
  return missed.sort(bySlotThenMed)
}

/** Whether `date` is the end date of the med's current (last) period: "Last day of Amoxicillin." */
export function lastDayOfCourse(med: Med, date: LocalDate): boolean {
  return med.periods.at(-1)?.endDate === date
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

/** One med's dose at one slot. Logs and snoozes are matched by this. */
function doseKey(medId: string, slotAt: number): string {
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
 * R53: whether an edit closed `period` on `date`. The next period starts exactly at its `to` (a finish
 * has no next period, and a restart starts later), and that `to` falls on `date` in `tz`.
 */
function editedOn(period: SchedulePeriod, next: SchedulePeriod | undefined, date: LocalDate, tz: string): boolean {
  return period.to !== undefined && next?.from === period.to && zonedParts(period.to, tz).date === date
}

function covers(period: SchedulePeriod, instant: number): boolean {
  return period.from <= instant && instant < (period.to ?? Infinity)
}

/** R9: a log is as needed when the period covering its slot is. A slot no period covers is not. */
function isAsNeeded(med: Med, slotAt: number): boolean {
  return med.periods.find((period) => covers(period, slotAt))?.schedule.kind === 'asNeeded'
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
