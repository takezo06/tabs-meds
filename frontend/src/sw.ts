import { errorKind } from '@tabs-meds/shared'
import { cleanupOutdatedCaches, matchPrecache, precacheAndRoute } from 'workbox-precaching'
import { runAccountTick } from './account/tick'
import { deviceTimeZone } from './clock'
import { copy } from './copy'
import { getSetting } from './data/settings'
import { showInTurn, takeAlertNotes, type AlertNote } from './push/alerts'
import { followTimeZone, noteData, renewSubscription, snoozeDoses, takeDoses, type NoteData } from './push/handlers'
import { buildReminder, plainReminder, type ReminderNote } from './push/reminder'
import { flushOutbox } from './sync/outbox'

// The service worker (vite-plugin-pwa, injectManifest). It keeps the app working offline, shows
// the reminder a push asks for, and acts on the reminder's buttons. The server's push carries
// nothing (backend/src/push/send.ts): the reminder is built here, from the phone's own data.
//
// Time: this is an entry point, so it reads the clock once per event (Date.now()) and passes it
// down. Logs name the event and the error's kind only, never med names.

declare const self: ServiceWorkerGlobalScope

/** How long a push waits for the account to sync before the reminder shows with what this phone knows. */
const SYNC_FIRST_MS = 4_000

/** NotificationOptions as Chrome and Firefox take them: TypeScript's DOM types leave these two out. */
interface ReminderOptions extends NotificationOptions {
  renotify: boolean
  actions: { action: 'taken' | 'snooze'; title: string }[]
}

// The app updates itself (registerType 'autoUpdate'): a new worker takes over at once.
self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting())
})
self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

// Offline, every app route opens: a GET navigation to a page of the app (a path without a file
// extension) gets the precached index.html, online too, as the app shell. Registered before
// precacheAndRoute, and it stops the event there, so each fetch gets exactly one respondWith.
self.addEventListener('fetch', (event) => {
  if (!isAppNavigation(event.request)) return
  event.stopImmediatePropagation()
  event.respondWith(appShell(event.request))
})

cleanupOutdatedCaches()
precacheAndRoute(self.__WB_MANIFEST)

self.addEventListener('push', (event) => {
  const now = Date.now()
  // Synced first, so a dose already taken on another device is not asked for again. It never
  // rejects, and goes on after the wait when it is slow. Without an account it ends at once.
  const synced = keepInStep(now)
  event.waitUntil(synced)
  event.waitUntil(
    Promise.race([synced, new Promise<void>((resolve) => setTimeout(resolve, SYNC_FIRST_MS))])
      .then(() => showNotes(now))
      .catch((error: unknown) => {
        logFailure('push', error) // e.g. showNotification refused: the permission was taken back
      })
      // Only after the reminder shows: a zone change never holds it up.
      .then(() => followTimeZone(now))
      .catch((error: unknown) => {
        logFailure('push (time zone)', error)
      }),
  )
})

self.addEventListener('notificationclick', (event) => {
  const { action, notification } = event
  notification.close()
  event.waitUntil(onClick(action, noteData(notification.data), Date.now()))
})

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    renewSubscription(self.registration.pushManager, event.newSubscription ?? null, Date.now()).catch((error: unknown) => {
      logFailure('pushsubscriptionchange', error)
    }),
  )
})

function isAppNavigation(request: Request): boolean {
  if (request.mode !== 'navigate' || request.method !== 'GET') return false
  const url = new URL(request.url)
  return url.origin === self.location.origin && !(url.pathname.split('/').pop() ?? '').includes('.')
}

async function appShell(request: Request): Promise<Response> {
  return (await matchPrecache('index.html')) ?? fetch(request)
}

/**
 * One account round, then the outbox: its own triggers live in the page, and a med that arrived
 * while the app is closed needs its reminder. Never rejects.
 */
async function keepInStep(now: number): Promise<void> {
  try {
    await runAccountTick(now)
    await flushOutbox(now)
  } catch (error) {
    logFailure('sync', error)
  }
}

/**
 * Shows what a push at `now` is for: a caretaker's alerts, then the person's own reminder. The push
 * itself says nothing, so both are looked for. With an alert to show and no dose of their own due,
 * the plain "check your meds" is left out; otherwise a reminder always shows (userVisibleOnly).
 */
function showNotes(now: number): Promise<void> {
  return showInTurn(takeAlertNotes(), showAlerts, (alerted) => showReminder(now, alerted))
}

/** Resolves to how many showed: one that fails does not hold up the rest. */
async function showAlerts(alerts: AlertNote[]): Promise<number> {
  let shown = 0
  for (const alert of alerts) {
    try {
      await showAlert(alert)
      shown++
    } catch (error) {
      logFailure('push (showing an alert)', error)
    }
  }
  return shown
}

async function showAlert({ title, body, tag, url }: AlertNote): Promise<void> {
  const data: NoteData = { doses: [], url }
  const options: ReminderOptions = { body, tag, renotify: true, icon: '/icon.svg', data, actions: [] }
  await self.registration.showNotification(title, options)
}

/** Shows the reminder for a push at `now`; if building it fails, the plain one. `onlyIfDue`: nothing when no dose is due. */
async function showReminder(now: number, onlyIfDue: boolean): Promise<void> {
  let note: ReminderNote
  try {
    note = await buildReminder(now, deviceTimeZone(), await getSetting('timeFormat'))
  } catch (error) {
    logFailure('push (building the reminder)', error)
    note = plainReminder()
  }
  if (onlyIfDue && note.doses.length === 0) return
  const data: NoteData = { doses: note.doses, url: note.url }
  const options: ReminderOptions = {
    body: note.body,
    tag: note.tag,
    renotify: true,
    icon: '/icon.svg',
    data,
    actions: note.actions
      ? [
          { action: 'taken', title: copy.push.taken },
          { action: 'snooze', title: copy.push.snooze },
        ]
      : [],
  }
  await self.registration.showNotification(note.title, options)
}

/** Taken and Snooze act on the doses; a tap anywhere else opens the app on the reminder's page. */
async function onClick(action: string, data: NoteData, now: number): Promise<void> {
  try {
    if (action === 'taken') await takeDoses(data.doses, now)
    else if (action === 'snooze') await snoozeDoses(data.doses, now)
    else return await openApp(data.url)
    await keepInStep(now) // a caretaker sees it, and no alert goes out for it
  } catch (error) {
    logFailure(`notificationclick ${action === 'taken' || action === 'snooze' ? action : 'open'}`, error)
  }
}

/**
 * Focuses an open window of the app and takes it to `url` (unless it is there already), or opens a
 * new one when there is none, or when the open one can't be moved (navigate is only for windows
 * this worker controls).
 */
async function openApp(url: NoteData['url']): Promise<void> {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  const [open] = windows // clients are always of this origin
  if (open !== undefined) {
    try {
      const focused = await open.focus()
      if (new URL(focused.url).pathname === url) return
      if ((await focused.navigate(url)) !== null) return
    } catch {
      // not controlled, or gone meanwhile: open a new window below
    }
  }
  await self.clients.openWindow(url)
}

/** Logs a failure by the event and the error's kind (its name), never its message, which could name a med. */
function logFailure(event: string, error: unknown): void {
  console.error('Service worker:', event, 'failed:', errorKind(error))
}
