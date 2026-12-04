# Tabs Meds: build spec (from the grilling session, 2026-12-05)

The brand, voice and vision live in [BRAND.md](./BRAND.md). This file records **how we build it**.
The mockups in `Tabs Meds Brand Kit.html` (outside the repo, not final) are the visual reference for mobile UI.

Guiding rule from the owner: **as straightforward as possible. Simplest dashboard, mobile first, easy to navigate.**

## Milestones

| | Scope |
|---|---|
| **M1** Core loop (local only) | Add a med in 3 steps, Today, Meds, History (with export), Settings. Taken / Skip / Snooze with Undo, missed-dose handling, offline, installable PWA, brand applied. In-app reminders while the app is open. |
| **M2** Reminders | Web push via Cloudflare (all platforms) **plus** an Android Capacitor build with true offline local alarms (APK sideload at $0, Play Store at $25 when ready). iPhone stays a PWA. |
| **M3** Account and sync | Optional, end-to-end encrypted backup and multi-device sync through the same outbox. |

## Stack

- **App:** React + Vite + TypeScript, `vite-plugin-pwa` (Workbox), React Aria Components for accessible controls.
- **Styling:** plain CSS with design tokens (`src/styles/tokens.css`). No Tailwind.
- **Font:** Atkinson Hyperlegible Next, self-hosted via `@fontsource` (works offline).
- **Local data:** IndexedDB via Dexie. The device is the source of truth.
- **Server (M2+):** Cloudflare only: Pages (app hosting), Workers (API), Cron Triggers (per-minute reminder sweep), D1 (SQLite). No Vercel, Railway or Supabase.
- **Native (M2):** Capacitor wraps the same web build for Android.
- **License:** AGPL-3.0.
- **Tests:** Vitest for domain logic (test-first), Playwright + axe for flows and accessibility. Claude in Chrome added for hands-on checks once the owner's sign-in works (Google Chrome preferred; Helium is not documented).

## Offline and reminders

- Everything except push delivery works with no signal: meds, Today, logging, History, export.
- **Outbox queue:** every change the server must know about (reminder times, snoozes, time-zone changes, later E2EE sync blobs) is written to a local queue and flushed when online.
- **Notifier interface:** one abstraction with three implementations:
  1. `InAppNotifier`: fires while the app is open (M1).
  2. `WebPushNotifier`: server stores only *subscription + times + time zone*. Pings carry **no content**; the service worker builds "Time for Metformin, 1 tablet." from local data. Push TTL 60 min so stale reminders never fire hours late (M2).
  3. `NativeNotifier`: Capacitor local notifications, fully offline (M2, Android).
- Snooze 10 min goes through the active notifier (outbox for web push).
- Push signing (VAPID) private key lives in a Cloudflare Worker secret, never in the repo.

## Navigation

Four labeled bottom tabs, icon + word, large targets: **Today · Meds · History · Settings**. Donations appear only in Settings / About.

## Today screen (match the mockup)

1. Date and the heading "Today", then the summary: "2 of 4 taken".
2. **Next-dose card:** "Next · 1:00 PM, after lunch", med icon, name, amount, big **Take**, secondary **Snooze 10 min**. No Skip on the card.
3. "All doses today": rows in time order with the med icon, name, amount · time, and a status pill (icon + word).
4. **As needed** section at the bottom: **Log a dose** button, "Last taken 2:15 PM". Never counted, never missed.
5. When all are done: "All done for today. Ingat!"
6. Course ending today: a quiet line, "Last day of Amoxicillin." When finished, a small, light acknowledgement (not a celebration), then the med moves to **Finished** in Meds.
7. After an action: a toast "Got it. Logged at 9:01 PM." with **Undo**.

Tapping a row lets you fix the log (taken at a different time, skipped, undo).

## Dose statuses

| Status | When | Visual |
|---|---|---|
| **Later** | Before the scheduled time | Neutral or amber, clock icon |
| **Due now** | From the scheduled time until 60 min after | Amber, clock icon |
| **Missed** | More than 60 min after, not logged | Red, alert icon |
| **Taken** | Logged; shows the actual time ("Taken 8:02") | Green, check icon |
| **Skipped** | Explicitly skipped | Grey, skip icon |

A missed dose can still be logged late, with the real time recorded. The 60 min window becomes a setting later.

**Missed-dose screen:** full screen (as in the mockup) when the app is opened or a missed-dose notification is tapped. Several missed doses are shown one after another. Buttons: "Take it now" / "Skip this dose", plus "Not sure what to do? Ask your pharmacist or doctor." It never interrupts mid-task.

## Schedules (phase 1)

1. Every day at one or more fixed times
2. Specific weekdays
3. A course with an end date or a number of days
4. As needed
5. Every N hours: **fixed slots** from a start time (every 8 h from 6 AM gives 6 AM, 2 PM, 10 PM)

Not in phase 1: tapering or changing doses.

**Time zones:** doses follow local wall-clock time on the device ("8 AM wherever you are"). Time-zone changes go to the server through the outbox.

## Onboarding (no account, no tutorial)

1. **What's the med?** Name + amount + unit.
2. **When do you take it?** Pick a schedule type and the times.
3. **How does it look?** Shape + color presets, with **Skip** (neutral default icon) → **Done** → Today.

Then: the reminder permission screen ("Want a reminder at 8:00 AM for Metformin?" **Turn on reminders** / **Not now**). On iPhone, if not installed, the Add to Home Screen guide comes first. The account offer comes later, separately (M3).

## Meds data

- **Units (fixed list):** tablet, capsule, ml, drop, puff, injection, sachet, patch. Automatic plurals. Halves allowed (½ tablet).
- **Look:** shape (round, oval, capsule, liquid, injection, inhaler, other) + about 8 named colors. The name always appears with the color ("White oval"), so color is never the only cue. The icon `aria-label` describes it ("White oval tablet").
- Meds tab groups: active meds, then **Finished** (history kept, restart in one tap).

## History

- A read-only list of past days, using the same rows as Today.
- **Export:** the user chooses **Printable report** (share or save as PDF through the phone's print/share sheet) or **CSV**. Both are generated on the device and work offline.

## Accessibility (overrides the mockups when they conflict)

- Text in `rem`, respects the system font size, base about 17–18px. The mockups use 15px secondary text; the build uses at least 1rem.
- AA contrast in light and dark, 48×48px targets, labeled icons, no gesture-only actions, Undo over confirm dialogs.
- axe runs in the e2e tests.

## Still open

- Logo mark (placeholder icon until then); final hex values for the primary and status colors.
- Final copy for onboarding, the reminder permission screen, the account offer and the recovery code screen.
- Git host and CI (GitHub or GitLab).
- E2EE design (key derivation, recovery code), decided before M3.
