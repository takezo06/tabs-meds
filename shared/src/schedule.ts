import type { LocalDate, TimeRule } from './rules'
import { slotsOnDate } from './slots'
import { addDays, localToUtc, zonedParts } from './time'

/**
 * Local dates scanned per rule. A rule fires at least once a week, so from the
 * first date it can use (today or its start) the next slot is at most 7 days on:
 * dates 0 to 7.
 */
const SCAN_DATES = 8

/**
 * The earliest slot instant (unix ms) strictly after `afterMs` across `rules`,
 * or null when there are no rules or every rule has ended (DESIGN.md 6.2, 6.5).
 * The sweep calls this per due phone, so it stops early and converts as few
 * slots as it safely can.
 *
 * `tz` should be a name from `canonicalTimeZone`; `rules` must be valid
 * (validateRules). Daylight saving follows `localToUtc`: a slot in a spring-forward
 * gap fires at the first valid minute after it, a repeated fall-back slot fires
 * once, at its first occurrence.
 *
 * Each rule is scanned on its own, from the later of today (the local date of
 * `afterMs`) and its start date, so a rule that begins weeks ahead is still found
 * after the rules before it have ended.
 */
export function nextFireAfter(rules: readonly TimeRule[], tz: string, afterMs: number): number | null {
  if (rules.length === 0) return null
  const now = zonedParts(afterMs, tz)

  let best: number | null = null
  // Local date `best` was found on. Slots on later dates are never earlier than a
  // slot on this one (localToUtc never goes backwards), so no rule needs to look
  // past it once something is found.
  let bestDate: LocalDate = ''

  for (const rule of rules) {
    const endDate = rule.endDate
    if (endDate !== undefined && endDate < now.date) continue

    let date = rule.startDate > now.date ? rule.startDate : now.date
    for (let scanned = 0; scanned < SCAN_DATES; scanned++) {
      if (endDate !== undefined && date > endDate) break
      if (best !== null && date > bestDate) break

      // A slot whose local time is not after the local time of `afterMs` has
      // already happened: localToUtc gives the first instant at which the wall
      // clock reads at least the slot, and the wall clock now reads at least that.
      // (This holds across gaps and repeated hours; the converse does not, which is
      // why the slots that pass this test are still compared as instants.)
      const today = date === now.date
      let hit = false
      for (const slot of slotsOnDate(rule, date)) {
        if (today && slot <= now.time) continue
        const instant = localToUtc(date, slot, tz)
        if (instant <= afterMs) continue // inside a repeated hour: its first pass is over
        if (best === null || instant < best) {
          best = instant
          bestDate = date
        }
        hit = true
        break // slots are sorted, so the rest of this date and later dates are not earlier
      }
      if (hit) break
      date = addDays(date, 1)
    }
  }
  return best
}
