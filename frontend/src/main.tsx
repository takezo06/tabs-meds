import './index.css'
import { db } from './db/db'
import { activeNotifier } from './notify/notifier'
import { startReminderSync, webPushNotifier } from './notify/webPush'
import { start } from './start'

// Opens the database, applies the stored theme, then renders the app (start.tsx).
start(document.getElementById('root')!)

// With web push, keep the server in step: the outbox triggers, and the rules again when the
// phone's time zone changes (on start and whenever the page is visible again). Only once the
// database is open (the normal start path; an open that fails shows the storage screen, and
// start.tsx logs it). Never in the way of the first render: nothing here is awaited.
if (activeNotifier() === webPushNotifier) {
  db.open().then(
    () => {
      startReminderSync()
    },
    () => {}, // already logged by start.tsx
  )
}
