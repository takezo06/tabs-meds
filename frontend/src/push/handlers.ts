import { errorKind, fromBase64Url } from '@tabs-meds/shared'
import { logDose } from '../data/logs'
import { getSetting } from '../data/settings'
import { snoozeDose } from '../data/snoozes'
import { db } from '../db/db'
import { enqueue, flushOutbox } from '../sync/outbox'
import { queueRulesIfZoneChanged } from '../sync/timeZone'
import type { AlertNote } from './alerts'
import type { ReminderNote } from './reminder'

// What the service worker (sw.ts) does when a reminder's button is pressed, and when the browser
// renews the push subscription. The same data calls as Today (C1), and the server hears of every
// snooze added or removed through the outbox, as the app's notifier tells it. Time comes from
// `now`, which the worker reads once per event. No DOM APIs: the service worker runs this.

type NoteDose = ReminderNote['doses'][number]

/** What a notification carries in its data: the doses a reminder names (a caretaker's alert has none) and the page a tap opens. */
export type NoteData = Pick<ReminderNote, 'doses'> & { url: ReminderNote['url'] | AlertNote['url'] }

/** A person's page, as an alert opens it: /people/ and the link's UUID, nothing else. */
const PERSON_URL = /^\/people\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

/** A notification's data as NoteData. Anything malformed (an old or foreign notification) reads as no doses and Today. */
export function noteData(data: unknown): NoteData {
  if (typeof data !== 'object' || data === null) return { doses: [], url: '/today' }
  const { doses, url } = data as { doses?: unknown; url?: unknown }
  const valid = Array.isArray(doses) && doses.every(isNoteDose)
  return { doses: valid ? doses.map(({ medId, slotAt }: NoteDose) => ({ medId, slotAt })) : [], url: noteUrl(url) }
}

function noteUrl(url: unknown): NoteData['url'] {
  if (url === '/missed') return '/missed'
  return typeof url === 'string' && PERSON_URL.test(url) ? (url as AlertNote['url']) : '/today'
}

function isNoteDose(value: unknown): value is NoteDose {
  if (typeof value !== 'object' || value === null) return false
  const { medId, slotAt } = value as { medId?: unknown; slotAt?: unknown }
  return typeof medId === 'string' && typeof slotAt === 'number' && Number.isFinite(slotAt)
}

/**
 * Taken: logs each dose as taken at `now`, then cancels its snoozes on the server. A dose the app
 * logged meanwhile (taken or skipped) keeps its log, and a med deleted since gets none: a log is
 * never left without its med. Each dose stands alone: one that fails is logged by kind and the
 * others still go ahead. The outbox is flushed whatever happened.
 */
export async function takeDoses(doses: NoteDose[], now: number): Promise<void> {
  await eachDose('taken', doses, now, async ({ medId, slotAt }) => {
    const result = await db.transaction('rw', db.meds, db.doseLogs, db.snoozes, async () =>
      (await openDose(medId, slotAt)) ? logDose(medId, slotAt, 'taken', now) : null,
    )
    for (const snooze of result?.cancelled ?? []) await enqueue({ kind: 'deleteSnooze', snoozeId: snooze.id }, now)
  })
}

/**
 * Snooze 10 min: snoozes each dose, as Today's Snooze does, and sends each snooze to the server. A
 * dose logged meanwhile, or of a med deleted since, is left alone. Each dose stands alone, as for
 * Taken, and the outbox is flushed whatever happened.
 */
export async function snoozeDoses(doses: NoteDose[], now: number): Promise<void> {
  await eachDose('snooze', doses, now, async ({ medId, slotAt }) => {
    const snooze = await db.transaction('rw', db.meds, db.doseLogs, db.snoozes, async () =>
      (await openDose(medId, slotAt)) ? snoozeDose(medId, slotAt, now) : null,
    )
    if (snooze !== null) await enqueue({ kind: 'createSnooze', snoozeId: snooze.id, fireAt: snooze.fireAt }, now)
  })
}

/** Runs `act` for each dose in turn, logging a failure by kind and going on, then flushes the outbox. */
async function eachDose(action: 'taken' | 'snooze', doses: NoteDose[], now: number, act: (dose: NoteDose) => Promise<void>): Promise<void> {
  try {
    for (const dose of doses) {
      try {
        await act(dose)
      } catch (error) {
        console.error('Reminder action failed:', action, errorKind(error))
      }
    }
  } finally {
    await flushOutbox(now)
  }
}

/** Whether the dose's med still exists and the dose has no log yet. */
async function openDose(medId: string, slotAt: number): Promise<boolean> {
  if ((await db.meds.get(medId)) === undefined) return false
  return (await db.doseLogs.where('[medId+slotAt]').equals([medId, slotAt]).count()) === 0
}

/**
 * The browser changed or dropped the push subscription. When it made no new one, subscribe again
 * with the server's key stored with the device; then send the subscription to the server (the
 * outbox reads the current one when it sends). Nothing to do while reminders are off.
 */
export async function renewSubscription(
  pushManager: Pick<PushManager, 'subscribe'>,
  newSubscription: PushSubscription | null,
  now: number,
): Promise<void> {
  const device = await getSetting('device')
  if (device === null) return
  if (newSubscription === null) {
    await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromBase64Url(device.vapidKey) })
  }
  await enqueue({ kind: 'putSubscription' }, now)
  await flushOutbox(now)
}

/**
 * After a push: when the phone's zone is not the one last seen (it travelled while the app stayed
 * closed), the server gets the rules again, as the page does, and the outbox flushes at once.
 */
export async function followTimeZone(now: number): Promise<void> {
  if (await queueRulesIfZoneChanged(now)) await flushOutbox(now)
}
