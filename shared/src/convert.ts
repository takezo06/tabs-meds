import type { MedSchedule } from './meds'
import { LIMITS } from './rules'
import type { LocalDate, LocalTime, TimeRule } from './rules'
import { slotsOnDate } from './slots'
import { validateRules } from './validate'

/**
 * The time rule that stands for one med's schedule, or null for an as-needed
 * med: it has no times, so the server gets nothing (DESIGN.md 6.1, 6.2).
 *
 * One to one, and a copy: the rule shares no arrays with `s`, `endDate` is left
 * out when `s` has none, and fields a rule does not have (a schedule period's
 * `from` and `to`) stay out, since the server rejects unknown fields.
 */
export function scheduleToRule(s: MedSchedule): TimeRule | null {
  const { schedule } = s
  const dates = dateRange(s.startDate, s.endDate)
  switch (schedule.kind) {
    case 'daily':
      return { kind: 'daily', times: schedule.times.slice(), ...dates }
    case 'weekdays':
      return { kind: 'weekdays', days: schedule.days.slice(), times: schedule.times.slice(), ...dates }
    case 'interval':
      return { kind: 'interval', everyHours: schedule.everyHours, startTime: schedule.startTime, ...dates }
    case 'asNeeded':
      return null
  }
}

/**
 * How `rulesFor` merges. Rules merge when they match on their kind, their days
 * (weekdays) or their interval, and the dates the stage keeps apart.
 */
interface Stage {
  /** Only rules that start on the same date merge. */
  sameStart: boolean
  /** Only rules that end on the same date, or never end, merge. */
  sameEnd: boolean
  /** Weekdays and interval rules become daily rules first, so every rule can merge with every other. */
  allDaily: boolean
}

const STAGES: readonly Stage[] = [
  { sameStart: true, sameEnd: true, allDaily: false }, // 1: exact merge
  { sameStart: true, sameEnd: false, allDaily: false }, // 2: ignore the end date
  { sameStart: false, sameEnd: false, allDaily: false }, // 3: ignore the start date too
  { sameStart: false, sameEnd: false, allDaily: true }, // 4: everything daily
]

/**
 * The rules to send the server for these schedules (DESIGN.md 6.2, 6.3): never
 * more than LIMITS.maxRules, none with more than LIMITS.maxTimesPerRule times,
 * so `validateRules` always accepts them. A list it rejected would stop every
 * reminder at once, so when the meds do not fit, rules are widened instead.
 * A widened rule fires at least wherever the rules it replaced did: an extra
 * ping is better than none (the service worker says "Time to check your meds."
 * when nothing matches).
 *
 * As-needed schedules, and schedules that cannot make a valid rule on their own
 * (no times, a bad time, date, day or interval, an end before the start),
 * contribute nothing.
 *
 * Stages, each run only while more than LIMITS.maxRules rules remain:
 *  1. Exact merge: rules with the same kind, dates and days (or interval) become
 *     one rule with their times, sorted and without repeats.
 *  2. Rules that differ only in end date merge. The end is the latest, or none
 *     if any of them never ends.
 *  3. Start dates are ignored as well. The start is the earliest.
 *  4. Weekdays and interval rules become daily rules (an interval rule's slots
 *     restart every day, so that changes nothing; a weekdays rule also fires on
 *     the days it skipped) and everything merges as in stage 3.
 *  5. With more than LIMITS.maxRules x LIMITS.maxTimesPerRule (1,200) distinct
 *     times, which no real phone has, the first LIMITS.maxRules rules are kept:
 *     the earliest times of the day.
 * At every stage a rule with more than LIMITS.maxTimesPerRule times is cut into
 * rules of at most that many, in time order.
 *
 * The result is in a fixed order (see `compareRules`), so the same schedules, in
 * any order, give the same rules.
 */
export function rulesFor(schedules: MedSchedule[]): TimeRule[] {
  const rules: TimeRule[] = []
  for (const schedule of schedules) {
    const rule = scheduleToRule(schedule)
    if (rule === null) continue
    const tidied = tidy(rule)
    if (canSend(tidied)) rules.push(tidied)
  }

  let merged: TimeRule[] = []
  for (const stage of STAGES) {
    merged = mergeRules(rules, stage).flatMap(cutToLimit)
    if (merged.length <= LIMITS.maxRules) break
  }
  // Stage 5. Only stage 4 can leave more than LIMITS.maxRules: the pieces of one daily rule,
  // in time order, so what is cut off is the latest times.
  return merged.sort(compareRules).slice(0, LIMITS.maxRules)
}

/** `rule` with its times and days sorted and without repeats. */
function tidy(rule: TimeRule): TimeRule {
  switch (rule.kind) {
    case 'daily':
      return { ...rule, times: sortedUnique(rule.times) }
    case 'weekdays':
      return { ...rule, days: sortedUnique(rule.days), times: sortedUnique(rule.times) }
    case 'interval':
      return rule
  }
}

/**
 * Whether the server would accept `rule`, once it is cut to the times limit. A
 * rule without times, or with a bad time, date, day or interval, cannot be
 * sent. The pieces are checked one at a time: a rule with more than 1,200 times
 * has more than LIMITS.maxRules pieces, and stage 5 deals with those.
 */
function canSend(rule: TimeRule): boolean {
  const pieces = cutToLimit(rule)
  return pieces.length > 0 && pieces.every((piece) => validateRules([piece]).ok)
}

/** `rule` as rules of at most LIMITS.maxTimesPerRule times each: none at all for a rule without times. */
function cutToLimit(rule: TimeRule): TimeRule[] {
  if (rule.kind === 'interval') return [rule]
  const pieces: TimeRule[] = []
  for (let from = 0; from < rule.times.length; from += LIMITS.maxTimesPerRule) {
    const times = rule.times.slice(from, from + LIMITS.maxTimesPerRule)
    pieces.push(rule.kind === 'daily' ? { ...rule, times } : { ...rule, days: rule.days.slice(), times })
  }
  return pieces
}

/** `rules` grouped by what `stage` keeps apart, each group merged into one rule. */
function mergeRules(rules: readonly TimeRule[], stage: Stage): TimeRule[] {
  const groups = new Map<string, TimeRule[]>()
  for (const original of rules) {
    const rule = stage.allDaily ? asDaily(original) : original
    const key = JSON.stringify([
      rule.kind,
      stage.sameStart ? rule.startDate : null,
      stage.sameEnd ? (rule.endDate ?? null) : null,
      rule.kind === 'weekdays' ? rule.days : null,
      rule.kind === 'interval' ? [rule.everyHours, rule.startTime] : null,
    ])
    const group = groups.get(key)
    if (group === undefined) groups.set(key, [rule])
    else group.push(rule)
  }
  return Array.from(groups.values(), combine)
}

/**
 * The one rule for a group of rules that match: all of their times, from the
 * earliest start to the latest end, or with no end if any of them has none. The
 * group is never empty.
 */
function combine(group: TimeRule[]): TimeRule {
  const first = group[0]
  let startDate = first.startDate
  let endDate = first.endDate
  for (const rule of group) {
    if (rule.startDate < startDate) startDate = rule.startDate
    if (endDate !== undefined && (rule.endDate === undefined || rule.endDate > endDate)) endDate = rule.endDate
  }
  const dates = dateRange(startDate, endDate)
  const times = sortedUnique(group.flatMap(timesOf))
  switch (first.kind) {
    case 'daily':
      return { kind: 'daily', times, ...dates }
    case 'weekdays':
      return { kind: 'weekdays', days: first.days, times, ...dates }
    case 'interval':
      return { kind: 'interval', everyHours: first.everyHours, startTime: first.startTime, ...dates }
  }
}

/**
 * `rule` as a daily rule. An interval rule's slots restart every day, so it
 * fires at the same times; a weekdays rule also fires on the days it skipped.
 */
function asDaily(rule: TimeRule): TimeRule {
  switch (rule.kind) {
    case 'daily':
      return rule
    case 'weekdays':
      return { kind: 'daily', times: rule.times, ...dateRange(rule.startDate, rule.endDate) }
    case 'interval':
      return { kind: 'daily', times: slotsOnDate(rule, rule.startDate), ...dateRange(rule.startDate, rule.endDate) }
  }
}

const KIND_ORDER: Record<TimeRule['kind'], number> = { daily: 0, weekdays: 1, interval: 2 }

/**
 * The order of the result: start date, then kind (daily, weekdays, interval),
 * then end date with no end last, then days, then times, then interval. The
 * pieces of one cut rule differ in their times, so the earlier times come first.
 */
function compareRules(a: TimeRule, b: TimeRule): number {
  const order =
    compareValues(a.startDate, b.startDate) ||
    KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
    compareEndDates(a.endDate, b.endDate) ||
    compareLists(daysOf(a), daysOf(b)) ||
    compareLists(timesOf(a), timesOf(b))
  if (order !== 0 || a.kind !== 'interval' || b.kind !== 'interval') return order
  return a.everyHours - b.everyHours || compareValues(a.startTime, b.startTime)
}

function daysOf(rule: TimeRule): number[] {
  return rule.kind === 'weekdays' ? rule.days : []
}

function timesOf(rule: TimeRule): LocalTime[] {
  return rule.kind === 'interval' ? [] : rule.times
}

function compareValues<T extends string | number>(a: T, b: T): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/** Element by element; a list that is the start of another comes first. */
function compareLists<T extends string | number>(a: readonly T[], b: readonly T[]): number {
  const common = Math.min(a.length, b.length)
  for (let i = 0; i < common; i++) {
    const order = compareValues(a[i], b[i])
    if (order !== 0) return order
  }
  return a.length - b.length
}

/** End dates in order, then no end. */
function compareEndDates(a: LocalDate | undefined, b: LocalDate | undefined): number {
  if (a === undefined || b === undefined) return Number(a === undefined) - Number(b === undefined)
  return compareValues(a, b)
}

function sortedUnique<T extends string | number>(values: readonly T[]): T[] {
  return Array.from(new Set(values)).sort(compareValues)
}

/** The date fields of a rule, with no `endDate` key when there is no end. */
function dateRange(startDate: LocalDate, endDate: LocalDate | undefined): { startDate: LocalDate; endDate?: LocalDate } {
  return endDate === undefined ? { startDate } : { startDate, endDate }
}
