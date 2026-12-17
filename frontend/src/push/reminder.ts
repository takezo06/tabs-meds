import { addDays, DAY_MS, zonedParts } from '@tabs-meds/shared'
import { copy } from '../copy'
import { getSetting } from '../data/settings'
import { db } from '../db/db'
import { dosesOnDate, missedToReview, todayDate } from '../domain/doses'
import { formatAmount, formatTime } from '../text/format'
import type { Dose, Settings } from '../domain/types'

// The notification a push turns into. The server's push is a content-free ping at the minute a
// dose is due (backend/src/push/send.ts): which meds, and what to say, is worked out here, on the
// phone, from its own data, so med names never leave it. Pure but for the database reads: the
// service worker gives the time, zone and time format. No DOM APIs: the service worker runs it.

export interface ReminderNote {
  title: string
  body: string
  tag: 'tabs-dose'
  doses: { medId: string; slotAt: number }[]
  url: '/today' | '/missed'
  actions: boolean
}

/** The reminder when no dose can be named: no doses known, or building the reminder failed. */
export const plainReminder = (): ReminderNote => ({ title: copy.push.checkMeds, body: '', tag: 'tabs-dose', doses: [], url: '/today', actions: false })

/** How far a dose's time may be from the ping and still be what it is for: pings come at the minute, give or take. */
const MATCH_MS = 2 * 60_000

/**
 * The reminder for a ping at `now`: the doses not yet logged (Due now or Later) whose slot, or whose
 * latest snooze, is within 2 minutes of `now`. A dose snoozed past that window waits for its snooze,
 * whatever its slot. One dose: "Time for Metformin, 1 tablet." with its note as the body. Several (meds
 * at the same minute, Review Focus 3): "Time for your 8:00 AM meds", each named in the body. None (the
 * app logged them already, or the rules on the server are out of date): "Time to check your meds."
 * with no doses and no buttons. A tap opens the missed-dose screen while a miss waits for review.
 */
export async function buildReminder(now: number, tz: string, pref: Settings['timeFormat']): Promise<ReminderNote> {
  const [meds, logs, snoozes, reviewedUntil] = await Promise.all([
    db.meds.toArray(),
    // Wide enough for every date looked at below, in any zone (dosesOnDate reads logs near each date).
    db.doseLogs.where('slotAt').between(now - 4 * DAY_MS, now + 4 * DAY_MS).toArray(),
    db.snoozes.toArray(),
    getSetting('missedReviewedUntil'),
  ])

  // From the date a day ago (a dose snoozed again and again since yesterday) to tomorrow (a ping just
  // before midnight for a dose just after it).
  const doses: Dose[] = []
  const last = addDays(todayDate(now, tz), 1)
  for (let date = zonedParts(now - DAY_MS, tz).date; date <= last; date = addDays(date, 1)) {
    doses.push(...dosesOnDate(meds, logs, snoozes, date, tz, now).filter((dose) => isFor(dose, now)))
  }

  const url: ReminderNote['url'] = missedToReview(meds, logs, snoozes, tz, now, reviewedUntil).length > 0 ? '/missed' : '/today'
  const base = { tag: 'tabs-dose' as const, doses: doses.map(({ med, slotAt }) => ({ medId: med.id, slotAt })), url }
  if (doses.length === 0) return { ...plainReminder(), url }
  if (doses.length === 1) {
    const [{ med }] = doses
    return { title: copy.push.timeFor(med.name, formatAmount(med.amount, med.unit)), body: med.note ?? '', ...base, actions: true }
  }
  return {
    title: copy.push.timeForGroup(formatTime(Math.min(...doses.map((dose) => remindAt(dose, now))), tz, pref)),
    body: copy.push.groupBody(doses.map(({ med }) => ({ name: med.name, amount: formatAmount(med.amount, med.unit) }))),
    ...base,
    actions: true,
  }
}

/** Whether the ping at `now` is for this dose: not logged, and its snooze or (unless snoozed past now) its slot is near. */
function isFor(dose: Dose, now: number): boolean {
  if (dose.status !== 'due' && dose.status !== 'later') return false
  if (dose.snoozedUntil !== undefined && near(dose.snoozedUntil, now)) return true
  const snoozedPast = dose.snoozedUntil !== undefined && dose.snoozedUntil > now + MATCH_MS
  return !snoozedPast && near(dose.slotAt, now)
}

/** The time the dose is reminded for: its snooze when that is what the ping is for, else its slot. */
function remindAt(dose: Dose, now: number): number {
  return dose.snoozedUntil !== undefined && near(dose.snoozedUntil, now) ? dose.snoozedUntil : dose.slotAt
}

function near(instant: number, now: number): boolean {
  return Math.abs(instant - now) <= MATCH_MS
}
