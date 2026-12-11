import { cleanupOutdatedCaches, matchPrecache, precacheAndRoute } from 'workbox-precaching'
import { deviceTimeZone } from './clock'
import { copy } from './copy'
import { getSetting } from './data/settings'
import { errorKind, followTimeZone, noteData, renewSubscription, snoozeDoses, takeDoses, type NoteData } from './push/handlers'
import { buildReminder, type ReminderNote } from './push/reminder'

// The service worker (vite-plugin-pwa, injectManifest). It keeps the app working offline, shows
// the reminder a push asks for, and acts on the reminder's buttons. The server's push carries
// nothing (backend/src/push/send.ts): the reminder is built here, from the phone's own data.
//
// Time: this is an entry point, so it reads the clock once per event (Date.now()) and passes it
// down. Logs name the event and the error's kind only, never med names.

declare const self: ServiceWorkerGlobalScope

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
  event.waitUntil(
    showReminder(now)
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

/** Shows the reminder for a push at `now`. Always shows one (userVisibleOnly): if building it fails, the plain one. */
async function showReminder(now: number): Promise<void> {
  let note: ReminderNote
  try {
    note = await buildReminder(now, deviceTimeZone(), await getSetting('timeFormat'))
  } catch (error) {
    logFailure('push (building the reminder)', error)
    note = { title: copy.push.checkMeds, body: '', tag: 'tabs-dose', doses: [], url: '/today', actions: false }
  }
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
    else await openApp(data.url)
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
