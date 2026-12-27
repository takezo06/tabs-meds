import { ACCOUNT_LIMITS, DAY_MS, addDays, nextFireAfter, rulesFor, zonedParts, type AlertSlot, type PutAlertsRequest, type TimeRule } from '@tabs-meds/shared'
import { getSetting } from '../data/settings'
import { db } from '../db/db'
import { currentPeriod, dosesOnDate } from '../domain/doses'
import type { Dose, Med } from '../domain/types'
import { decodeMeds, MEDS_PIECE } from '../sync/pieces'
import { putAlerts, putSessionDevice } from './api'
import { getAccount, patchSession } from './store'

// What a watched person's phone tells the server so that it can alert caretakers: times, and which
// of them are logged. Never a med, a name or a count. No DOM APIs: the service worker runs it.

/** Tells the server which push device this session is on, so a caretaker's alerts reach it. */
export async function linkDevice(): Promise<void> {
  const account = await getAccount()
  const device = await getSetting('device')
  if (!account || device === null || device.deviceId === account.deviceLinked) return
  const result = await putSessionDevice(account.token, { deviceId: device.deviceId, deviceToken: device.token })
  if (result.ok) await patchSession(account.token, { deviceLinked: device.deviceId })
}

/** Sends the report when it differs from the last one. Only for a device that has just synced. */
export async function reportAlerts(now: number): Promise<void> {
  const account = await getAccount()
  if (!account) return
  const watched = (await db.links.toArray()).some((l) => l.role === 'caretaker' && l.status === 'active' && l.alerts)
  if (!watched) {
    if (account.alertsSent !== null) await patchSession(account.token, { alertsSent: null })
    return
  }
  // Read before the tables, so they hold at least that much. The server refuses a report from a
  // device that is behind: it would call a dose logged elsewhere not logged.
  const { seen } = account
  if (seen === undefined) return
  const report = await buildReport(now)
  if (!report) return
  // The day is part of what was sent, so it goes again at least daily: the server forgets an account
  // whose alerts were off for a moment, which this phone may never have seen.
  const sent = JSON.stringify([new Date(now).toISOString().slice(0, 10), report])
  if (sent === account.alertsSent) return
  if ((await putAlerts(account.token, { ...report, seq: seen })).ok) await patchSession(account.token, { alertsSent: sent })
}

async function buildReport(now: number): Promise<Omit<PutAlertsRequest, 'seq'> | null> {
  // The synced zone, not this device's: a laptop elsewhere must report the same slots as the phone.
  const base = (await db.syncPieces.get(MEDS_PIECE))?.base
  const timeZone = base ? decodeMeds(base)?.timeZone : undefined
  if (!timeZone) return null
  const [meds, logs, snoozes] = await Promise.all([
    db.meds.toArray(),
    db.doseLogs.where('slotAt').between(now - 4 * DAY_MS, now + 4 * DAY_MS).toArray(),
    db.snoozes.toArray(),
  ])
  const rules = activeRules(meds)
  const from = now - DAY_MS
  const to = now + DAY_MS

  const doses = new Map<number, Dose[]>()
  const last = zonedParts(to, timeZone).date
  for (let date = zonedParts(from, timeZone).date; date <= last; date = addDays(date, 1)) {
    for (const dose of dosesOnDate(meds, logs, snoozes, date, timeZone, now)) {
      if (dose.slotAt < from || dose.slotAt > to) continue
      const at = doses.get(dose.slotAt)
      if (at) at.push(dose)
      else doses.set(dose.slotAt, [dose])
    }
  }

  const times = new Set(doses.keys())
  for (let slot = nextFireAfter(rules, timeZone, from - 1); slot !== null && slot <= to; slot = nextFireAfter(rules, timeZone, slot)) {
    times.add(slot)
  }
  const slots = [...times]
    .flatMap((slotAt) => slotState(slotAt, doses.get(slotAt) ?? []))
    .sort((a, b) => Math.abs(a.slotAt - now) - Math.abs(b.slotAt - now))
    .slice(0, ACCOUNT_LIMITS.maxAlertSlots)
    .sort((a, b) => a.slotAt - b.slotAt)
  return { timeZone, rules, slots }
}

/** Nothing for a slot the server should watch as it is: doses there, none logged or snoozed. */
function slotState(slotAt: number, doses: Dose[]): AlertSlot[] {
  // The rules have the time but no dose is due then (added after it, say): nothing to tell anyone.
  if (doses.length === 0) return [{ slotAt, done: true }]
  if (doses.every((dose) => dose.log)) return [{ slotAt, done: true }]
  const snoozed = doses.flatMap((dose) => (!dose.log && dose.snoozedUntil !== undefined ? [dose.snoozedUntil] : []))
  if (snoozed.length > 0) return [{ slotAt, done: false, holdUntil: Math.max(...snoozed) + ACCOUNT_LIMITS.alertDelayMs }]
  return doses.some((dose) => dose.log) ? [{ slotAt, done: false }] : []
}

function activeRules(meds: Med[]): TimeRule[] {
  return rulesFor(
    meds
      .filter((med) => med.status === 'active')
      .map((med) => {
        const { schedule, startDate, endDate } = currentPeriod(med)
        return endDate === undefined ? { schedule, startDate } : { schedule, startDate, endDate }
      }),
  )
}
