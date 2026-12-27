# Order 7: "hasn't logged" alerts (sonnet)

**Read:** contract sections 1, 4 to 8. `backend/src/cron/sweep.ts`, `backend/src/push/send.ts`, `backend/src/db/devices.ts`, `backend/test/cron/sweep.test.ts`, `shared/src/schedule.ts`, `frontend/src/push/reminder.ts`, `frontend/src/sync/outbox.ts` (how rules are built).
**Owns:** `backend/src/routes/alerts.ts`, `backend/src/db/alerts.ts`, `backend/src/cron/alerts.ts`, `backend/test/api/alerts.test.ts`, `backend/test/cron/alerts.test.ts`, `frontend/src/account/alertState.ts` + test, `frontend/src/push/alerts.ts` + test.

**Phone, the watched person** (`reportAlerts`)
- Runs only after a sync that returned `ok` (the tick sees to it), so a device that is behind never reports.
- When no caretaker link in `db.links` is active with alerts on: sets `alertsSent` to null and stops. Alerts turned off and on again then start with a fresh report.
- Sends a snapshot: the zone in the synced `meds` base (so a laptop elsewhere sends the same as the phone), `rulesFor` of the active meds, and each slot from 24 h ago to 24 h ahead that has a log or a snooze. Also `done: true` for every rule slot in that span where `dosesOnDate` gives no dose: a daily 8:00 med added at 8:30 has no dose today, and nobody should be told it wasn't logged. Over `maxAlertSlots`, keep those nearest to now. `done` only when **every** dose at that slot is taken or skipped. `holdUntil` is the latest open snooze's `fireAt` plus 60 minutes. No med, name or count.
- Skip it when the snapshot equals `account.alertsSent`, which includes the UTC date: the report goes again at least daily, because the server can drop a state without this phone seeing it.
- `linkDevice`: when `settings.device` differs from `account.deviceLinked`, `PUT /v1/session/device`.

**Server**
- `PUT /v1/alerts`: validate with `validateRules` and `canonicalTimeZone`; at most `maxAlertSlots`. The last one to arrive wins and `revision` goes up by one; phone clocks are never compared, a fast one would silence the others. Keep a set `next_slot_at` while the new rules still contain that slot (`nextFireAfter(rules, zone, slot - 1) === slot`), also when it is past and waiting, unless the new rules have an earlier slot still to come: then that one. Otherwise `next_slot_at = nextFireAfter(rules, zone, now - 60 min)`. `next_check_at` is the slot plus 60 minutes, or its `holdUntil` when later.
- `PUT /v1/session/device`: check the device id and token as `requireDevice` does, then in one batch take that device off every other session and delete its inbox rows if it moved, and store it on this session.
- `runAlerts(env, nowMs, fetchFn)` every 5 minutes, its own cron, so it has its own limit of 50 outgoing requests: at most 5 database calls and 40 pings.
  1. Accounts with `next_check_at <= now`, oldest first, at most 100.
  2. For each: slot done, advance. `holdUntil` ahead, move the check there. `next_check_at` more than 3 hours ago (the cron was down), advance without alerting. Measure from the check, not the slot: a long snooze is not a late cron. For the same reason a slot's check is never set earlier than the check of the slot before it (or, when a report replaces a hold, than now): a slot held up behind a snooze alerts late, not never. Otherwise alert.
  3. For the alerting ones: active links with alerts on, joined to the caretaker's sessions that have a device. Add `alert_inbox` rows, then ping each device once with `sendPing`.
  4. Advance to `nextFireAfter(rules, zone, slot)`. All writes in one `db.batch`, inbox rows **before** the pings go out. Accounts that do not fit under 40 pings stay due for the next run, but the first account of a run always goes, cut to 40, so a large one can't block the queue. Every advance has `WHERE revision = <the one read>`, so a report that lands mid-run is not overwritten.
  5. A `gone` result deletes the device as the sweep does. Delete inbox rows older than 24 hours.
  Log one line of counts, nothing else.
- An account with no active link with alerts on is dropped from `alert_state` when it comes up.
- `POST /v1/alerts/inbox/take`: delete and return this session's device's rows in one statement (`DELETE … RETURNING`), only for links that are still active with alerts on **and whose caretaker is me**: the phone may have had someone else signed in before.

**Service worker, the caretaker** (`takeAlertNotes`)
- Signed out: `[]` with no request. Gives up after 5 s with `[]`.
- One note per person: "Mom hasn't logged the 8:00 AM dose yet." Several slots for one person: the latest. The name is the nickname from `db.contacts`, else the username. Time in this device's zone and time format. Tag `tabs-care-<linkId>`, url `/people/<linkId>`, no buttons.

**Tests must prove:** taken in time gives no ping; not logged gives exactly one, at the first run after 60 minutes, and never again for that slot; snoozed waits; a dose logged early counts; two meds at 8:00 with one logged still alerts; alerts off, a pending link and a removed caretaker get nothing, also when the row was already in the inbox; two caretakers with two devices each get four pings and four separate inbox rows; 60 due pings from several accounts go out as 40 then 20, and one account with 50 devices doesn't block the next; a med added at 8:30 for 8:00 alerts nobody that day; a dose snoozed past 3 hours still alerts; editing a med while a slot waits keeps the slot; alerts off then on reports again; a second person signing in on a phone never gets the first one's notes; no ping has a body; the snapshot contains no med name.
