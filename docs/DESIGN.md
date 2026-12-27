# Tabs Meds: design

Agreed between the owner and Claude, 2026-12-05. Sources: the `/grill-me` session (product and app), the brainstorming session (backend).
Supersedes `SPEC.md`.

- Brand, voice and vision: [BRAND.md](./BRAND.md)
- Visual design (final): [design/brand-kit.html](./design/brand-kit.html), written up in [design/GUIDELINES.md](./design/GUIDELINES.md)
- Implementation checklist: [PLAN.md](./PLAN.md)

Owner's guiding rules:
- **As straightforward as possible.** Simplest dashboard, mobile first, easy to navigate.
- **Building phase 1 is free.** Every tool and service used to build and test it is on a free tier or free and open source. Launch and distribution costs (domain, app stores, trademark) are decided later, not now.

---

## 1. Intent

A medication reminder whose core promise is **certainty**: every screen answers "did I take it?" in under a second. It is free forever, open source and funded by donations. There are no ads and no account by default. Med data never leaves the phone readable.

**What success looks like:** a busy adult in the Philippines gets a reminder on time, logs it in one tap, and never wonders whether they took it. It works without signal, and the app costs almost nothing to run.

**Anti-goals** (failures even if it works): the server learns what someone takes; reminders silently stop; nagging or guilt; small grey text; ongoing hosting costs that donations can't cover.

## 2. Milestones

| | Scope | Status |
|---|---|---|
| **M1** Core loop, local only | Add a med in 3 steps; Today, Meds, History (with export), Settings; Taken / Skip / Snooze with Undo; missed-dose handling; offline; installable PWA; brand applied; in-app reminders while open. | **Done, pending owner deploy** (frontend/README.md "Deploy") |
| **M2a** Push backend | Cloudflare Worker + Cron + D1 sending content-free pings (section 6). | **Done** |
| **M2b** Push client | Service worker that turns pings into notifications, outbox, subscription flow. | **Done, pending owner deploy** (frontend/README.md "Deploy") |
| **M2c** Android native | Capacitor build with true offline local alarms. How it's distributed (APK, F-Droid, Play Store) is decided at launch. | Later |
| **M3** Account, sync and caretakers | Optional E2EE backup, multi-device sync, caretakers and "hasn't logged" alerts (sections 6.10 and 6.11). | **Built, pending owner deploy** |

## 3. Stack

| Layer | Choice |
|---|---|
| Repo | npm workspaces: `frontend/`, `backend/`, `shared/`, `docs/`. AGPL-3.0-only. GitHub `takezo06/tabs-meds`. |
| Frontend | React + Vite + TypeScript, `vite-plugin-pwa`, React Aria Components, plain CSS tokens, Atkinson Hyperlegible Next self-hosted |
| Local data | IndexedDB via Dexie; the device is the source of truth |
| Backend | Cloudflare **Workers Free plan** only: Workers (API, router: Hono), Cron Triggers (every minute), D1. Pages hosts the frontend. No Vercel, Railway or Supabase. |
| Hosting addresses | Free subdomains: `tabs-meds.pages.dev` (app) and `tabs-meds-api.<account>.workers.dev` (API). A custom domain is a launch decision. |
| CI | GitHub Actions (free for public repos): lint, typecheck, all unit tests, build, Worker bundle check and Playwright e2e on pushes to `main`, `a2a-autonomous` and `m1-frontend` and on pull requests. No secrets and no deploy in CI. |
| Shared | `shared/`: pure TypeScript schedule logic and API types, used by both the backend and the frontend |
| Tests | Vitest everywhere; `@cloudflare/vitest-pool-workers` for the Worker and D1; Playwright + axe for the frontend; Claude in Chrome for hands-on checks once the owner's sign-in works |
| Dev setup | Claude Code sandbox on; parallel agents in git worktrees (PLAN.md) |

## 4. App behavior

**Navigation:** four labeled bottom tabs, icon + word: **Today · Meds · History · Settings**. Donations appear only in Settings / About.

**Today** (matches the kit):
1. Date and "Today", then "2 of 4 taken".
2. Next-dose card: "Next · 1:00 PM, after lunch", med icon, name, amount, big **Take**, secondary **Snooze 10 min**. No Skip on the card.
3. "All doses today": rows in time order with a status chip (icon + word). Tapping a row fixes the log.
4. **As needed** section at the bottom: **Log a dose**, "Last taken 2:15 PM". Never counted, never missed.
5. "All done for today. Ingat!" when finished.
6. Course ending: "Last day of Amoxicillin." When finished, a small, light acknowledgement (not grand), then the med moves to **Finished** in Meds (restart in one tap).
7. Toast after an action: "Got it. Logged at 9:01 PM." + **Undo**.

**Statuses:** **Later** (before the time) → **Due now** (up to 60 min after) → **Missed** (after 60 min, not logged). Plus **Taken** (shows the actual time) and **Skipped**. A missed dose can be logged late with the real time.

**Missed-dose screen:** full screen when the app is opened (or a reminder is tapped) after a dose's 60-minute window has passed. There is **no missed-dose push** (the server can't know a dose was taken, and iOS shows every push); several missed doses are shown one at a time. Buttons: "Take it now" / "Skip this dose", plus "Not sure what to do? Ask your pharmacist or doctor." It never interrupts mid-task.

**Schedules (phase 1):** every day at fixed times; specific weekdays; a course with an end date; as needed; every N hours as **fixed slots** from a start time. Not in phase 1: tapering. Doses follow **local wall-clock time** on the device.

**Onboarding** (no account, no tutorial): (1) name + amount + unit → (2) schedule → (3) look (shape + color, **Skip** allowed) → Today. Then the reminder permission screen ("Want a reminder at 8:00 AM for Metformin?" **Turn on reminders** / **Not now**); on an iPhone that isn't installed yet, the Add to Home Screen guide comes first. The account offer comes later, separately.

**Med data:** units are a fixed list (tablet, capsule, ml, drop, puff, injection, sachet, patch) with automatic plurals and halves allowed. Looks are preset shapes (round, oval, capsule, liquid, injection, inhaler, other) and about 8 named colors; the color name always appears ("White oval").

**History:** past days, using the same rows as Today. Export: the user chooses **Printable report** (share or save as PDF) or **CSV**, generated on the device.

**Accessibility** (beats the mockups): `rem` text that follows the system font size, about 17–18px base; AA contrast in both themes using the text-safe status colors; 48×48 px targets; labeled icons; no gesture-only actions; Undo over confirm dialogs.

**Reminders on the device:** one `Notifier` interface with `InAppNotifier` (M1), `WebPushNotifier` (M2b) and `NativeNotifier` (M2c). Every server-bound change goes through an **outbox** that flushes when online.

## 5. Approaches considered for the push backend

| | Approach | Trade-off | Verdict |
|---|---|---|---|
| **A** | The phone uploads its **time rules** (no med names); `shared/` logic computes the next ping; D1 stores `next_fire_at`; a Cron every minute sends what's due. | Minute accuracy, free tier, reminders continue even if the app isn't opened for weeks. The schedule logic is shared with the frontend. | **Chosen by the owner** |
| B | The phone uploads a list of upcoming times (for example 14 days). | Simplest server, but reminders **silently stop** if the app isn't opened. Breaks the core promise. | Rejected |
| C | A Durable Object alarm per phone. | Second accuracy, no scanning; more moving parts and harder to test. Minute accuracy is enough. | Rejected |

## 6. Push backend design (M2a)

### 6.1 Privacy model

The server stores, per phone: an anonymous ID, a token hash, the push subscription, the IANA time zone, and **time rules with no med identity**. If two meds share 8:00, the server knows only "ping at 8:00". Pings carry **no payload**; the service worker reads local data to build "Time for Metformin, 1 tablet." The server cannot tell what or how many meds someone takes.

This is all the server holds for someone without an account. Section 6.10 lists what an account adds.

The server must not log endpoints, time zones, rules or tokens. Logs may contain counts and error classes only.

### 6.2 Time rules (`shared/`)

```ts
type LocalTime = `${number}:${number}` // "HH:MM", 24h
type LocalDate = string                // "YYYY-MM-DD"

type TimeRule =
  | { kind: 'daily';    times: LocalTime[];                     startDate: LocalDate; endDate?: LocalDate }
  | { kind: 'weekdays'; days: number[]; times: LocalTime[];     startDate: LocalDate; endDate?: LocalDate } // 0 = Sunday
  | { kind: 'interval'; everyHours: number; startTime: LocalTime; startDate: LocalDate; endDate?: LocalDate }
```

- As-needed meds produce no rule.
- `endDate` is inclusive.
- **Interval:** the slots are `startTime + k × everyHours` for every k ≥ 0 that stays within the same local day, and they repeat daily. Every 8 h from 06:00 gives 06:00, 14:00, 22:00; every 5 h from 06:00 gives 06:00, 11:00, 16:00, 21:00. *(Builder's call, consistent with "fixed slots".)* `everyHours` is an integer from 1 to 24.
- **Core function:** `nextFireAfter(rules, timeZone, after: Date): Date | null` returns the earliest slot strictly after `after`, as a UTC instant, or `null` if every rule has ended.
- **Daylight saving time** (not used in the Philippines, but correctness matters for travel): a local time that doesn't exist (a spring-forward gap) fires at the first valid minute after it. A local time that happens twice (fall-back) fires once, at the first occurrence.
- Time zone conversion uses `Intl.DateTimeFormat` only (available in Workers); no date library.
- Validation: `validateRules(input): TimeRule[]` with clear error codes. Limits: at most 50 rules per phone and 24 times per rule.

### 6.3 API (Worker, `/v1`)

All bodies are JSON. Auth is `Authorization: Bearer <token>` for everything except registration and health. CORS allows only the app origin (`APP_ORIGIN`).

| Method and path | Body | Result |
|---|---|---|
| `GET /v1/health` | | `200 {ok:true}` |
| `GET /v1/vapid-public-key` | | `200 {key}` (base64url) |
| `POST /v1/devices` | `{subscription:{endpoint,keys:{p256dh,auth}}, timeZone}` | `201 {deviceId, token}`. The token is 32 random bytes in base64url, shown once; only its SHA-256 is stored. If the `endpoint` is already registered, the old record and its snoozes are **replaced** (reinstall or lost storage). Only the browser and its push service know the endpoint, so holding it is proof enough. |
| `PUT /v1/devices/:id/rules` | `{revision, timeZone, rules}` | `200 {nextFireAt}`. Replaces all rules. A `revision` at or below the stored one is ignored with `200` (outbox replays are safe). |
| `PUT /v1/devices/:id/subscription` | `{subscription}` | `204`. Used when the browser rotates the subscription. |
| `POST /v1/devices/:id/snoozes` | `{snoozeId, fireAt}` | `201`, or `200` if the `snoozeId` already exists (idempotent). `fireAt` must be from 1 minute to 24 hours ahead. At most 20 pending per phone. |
| `DELETE /v1/devices/:id/snoozes/:snoozeId` | | `204`, also when it is already gone (idempotent). The client sends it on Take, Undo or deleting the med. |
| `DELETE /v1/devices/:id` | | `204`. Deletes the phone and its snoozes ("turn off reminders" / forget me). |

- Errors: `{error: {code, message}}` with codes such as `invalid_body`, `invalid_rules`, `unauthorized`, `not_found`, `rate_limited`.
- `:id` must match the token's phone, otherwise `404` (don't reveal which IDs exist).
- Request and response types live in `shared/` so the frontend can use them later.

### 6.4 Data (D1)

```sql
CREATE TABLE devices (
  id               TEXT PRIMARY KEY,      -- random UUID
  token_hash       TEXT NOT NULL,         -- hex SHA-256 of the bearer token
  endpoint         TEXT NOT NULL UNIQUE,
  p256dh           TEXT NOT NULL,
  auth             TEXT NOT NULL,
  time_zone        TEXT NOT NULL,         -- IANA, validated
  rules_json       TEXT NOT NULL DEFAULT '[]',
  rules_revision   INTEGER NOT NULL DEFAULT 0,
  next_fire_at     INTEGER,               -- unix ms, NULL = nothing scheduled
  failure_count    INTEGER NOT NULL DEFAULT 0,
  created_at       INTEGER NOT NULL,
  last_seen_at     INTEGER NOT NULL
);
CREATE INDEX devices_next_fire ON devices(next_fire_at) WHERE next_fire_at IS NOT NULL;

CREATE TABLE snoozes (
  id         TEXT PRIMARY KEY,            -- client snoozeId
  device_id  TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  fire_at    INTEGER NOT NULL
);
CREATE INDEX snoozes_fire ON snoozes(fire_at);
```

### 6.5 The every-minute sweep (Cron `* * * * *`)

1. `now` = the scheduled time of the Cron event.
2. Load due phones: `next_fire_at <= now`, plus phones that have a due snooze, oldest first, up to `PUSH_BATCH_SIZE` per run. The remainder waits for the next minute.
   - **Free plan limit:** about 50 outgoing requests per run, so `PUSH_BATCH_SIZE` defaults to **40** (headroom for retries). That is about 2,400 phones per hour at a busy time. A run must also stay within the Free plan's CPU limit (10 ms): keep the per-phone work small, cache the signed JWT, and avoid heavy time zone work in loops.
   - Each run logs one line of counts: `due`, `sent`, `deferred` (waiting for the next run), `removed`. When `deferred` stays above 0, the owner knows growth has hit the Free plan limit.
3. For each phone, **one** ping covers everything due (scheduled and snoozed in the same minute).
   - **Stale guard:** if the due time is more than 60 minutes old (for example, the Cron was down), don't send. Just advance.
4. Ping = `POST endpoint` with an empty body and headers `TTL: 3600`, `Urgency: high`, `Authorization: vapid t=<JWT>, k=<public key>`.
5. Result:
   - `2xx`: reset `failure_count`.
   - `404` / `410`: delete the phone (the subscription is gone).
   - `429` / `5xx` / network error: increment `failure_count`. Delete the phone after 10 consecutive failures.
   - Advance either way. A failed ping is not retried; the next slot proceeds. The app's Today view covers missed pings.
6. Set `next_fire_at = nextFireAfter(rules, tz, now)` and delete the snoozes that were sent.
7. Pings are sent concurrently (all of one batch at once; the batch is already small).

### 6.6 Push signing (VAPID)

- ES256 JWT built with WebCrypto: `aud` = the endpoint's origin, `exp` = now + 12 h, `sub` = `https://tabsmeds.app` (no email address). Cache one JWT per `aud` within a run.
- Keys: `VAPID_PUBLIC_KEY` is a plain var; `VAPID_PRIVATE_KEY` (JWK) is a **Wrangler secret**, never committed. `backend/scripts/generate-vapid.ts` prints a new pair.
- No payload encryption, since pings are empty.

### 6.7 Abuse and limits

- Registration is rate-limited per IP using the Workers Rate Limiting binding: 3 per 60 seconds (the binding only supports 10 s or 60 s windows; no IPs are stored). Other routes require a token.
- Body limit: 16 KB. Unknown fields are rejected.
- Inactive phones are purged when `last_seen_at` (any authenticated call or successful ping) is older than 180 days. This runs in a daily Cron. *(Builder's call.)*

### 6.8 Environments

- **Local:** `wrangler dev` with local D1; migrations via `wrangler d1 migrations apply --local`.
- **Production:** one Worker `tabs-meds-api`, one D1 database `tabs-meds`. Deploy is manual (`npm run deploy -w backend`) until CI exists.
- Config in `backend/wrangler.toml`: `APP_ORIGIN`, `VAPID_PUBLIC_KEY`, `PUSH_BATCH_SIZE`, the Cron triggers, and the D1 and rate-limit bindings.
- Free plan limits to respect: 100,000 requests per day, 10 ms CPU per run, about 50 subrequests per run, D1 at 5 GB and 100,000 writes per day. One write per sent ping and one per API call stays well within this.

### 6.9 Client contract (M2b, built in frontend/src/sync and notify)

1. After "Turn on reminders": `GET /v1/vapid-public-key` → `pushManager.subscribe({userVisibleOnly:true, applicationServerKey})` → `POST /v1/devices`. Store `deviceId` and `token` in IndexedDB.
2. Any med or schedule change: compute `TimeRule[]` from local meds (`shared/`), increment `revision`, and queue a `PUT rules` in the outbox.
3. Snooze (in the app or the notification action): queue `POST snoozes` with a fresh `snoozeId`.
4. On `push`: the service worker finds the doses due within ±2 minutes in local data and shows them (one notification, several meds listed). If nothing matches (the data changed), it shows "Time to check your meds." because iOS requires a visible notification for every push.
5. `pushsubscriptionchange` → queue `PUT subscription`. A device time zone change → queue `PUT rules` with the new `timeZone`.

### 6.10 Accounts, sync and caretakers (M3)

The full contract, with every route, table and key, is `plans/accounts/contract.md`. In short:

- **Optional.** Without an account the app sends nothing new.
- **Keys.** The password is stretched on the phone into two keys. One signs in, and the server stores only its hash. The other unlocks the account key and never leaves the phone. The recovery code unlocks the same account key.
- **Data.** One encrypted piece for all meds and one per UTC day of doses. Each is versioned: a change made on an old copy is refused, merged on the phone and sent again. The doses of a deleted med stay online, encrypted and not shown, in case another device brings that med back.
- **Caretakers.** The person being cared for approves, and seals their data key so that only that caretaker can open it. Removing a caretaker starts a new key and cuts access on the server at once. What the caretaker already saw can't be taken back.
- **What the server can see:** usernames, who is linked to whom, when devices sync, which days have entries, and sizes.
- **What a dishonest server could still do:** hold changes back, or show an old copy to a new device. Finding someone by username trusts the server for their key, so the two can compare a safety code. A personal link or QR code carries the key's fingerprint and is checked by the app.

### 6.11 "Hasn't logged" alerts (M3)

- Off by default. The person being cared for turns them on for each caretaker.
- With alerts on, the server also learns that person's reminder times and which of them are logged. Never a med, a name or an amount.
- A cron every 5 minutes looks an hour after each time. A snoozed dose waits. Only a device that has pulled the newest changes may say what is logged. If it isn't logged, the caretaker's phone gets an empty push and fetches what it is about.
- The wording is "hasn't logged", never "missed": the phone may only be offline.

## 7. Builder's calls (made by Claude, open to change)

- `shared/` holds only server-facing pieces in M2a (`TimeRule`, `nextFireAfter`, `validateRules`, API types). The med-to-rules converter and moving the frontend's domain types come with the frontend work (PLAN-frontend.md).
- Snoozes are cancelled by the client (DELETE); `PUT rules` leaves them alone.
- Hono as the router; integer `everyHours`; interval slots reset daily; daylight saving rules as in 6.2; the limits in 6.3 and 6.7; the 180-day purge; a failure threshold of 10; `PUSH_BATCH_SIZE` 40 (one setting in `wrangler.toml`); `sub` uses the site URL instead of an email.

## 8. Open

- Logo final artwork (the kit's mark is final in direction; export to SVG and PNG at build time).
- Final copy for onboarding, the permission screen, the account offer and recovery.

- Launch decisions (not now): domain, app stores, trademark filing.
- Password reset by email: waits for a domain. Until then the recovery code or a signed-in device.

## 9. UX details (the UX pass, 2026-12-17)

Plan and per-task decisions: [PLAN-ux.md](./PLAN-ux.md). The owner's 20 details were each checked against the app; the outcome is in 9.5.

### 9.1 Device tailoring

- **Phone column on every screen size.** No desktop layout.
- **Touch:** sheets follow the finger and close on a swipe. A dragged sheet is never the only way to close it.
- **Any device with a keyboard:** Ctrl+K (⌘K on a Mac) and the shortcuts in 9.4 work. They are not tied to a pointer type.
- **Fine pointer only** (`(hover: hover) and (pointer: fine)`, a mouse or trackpad): shortcut hints in the command menu, and the "Keyboard shortcuts" section in Settings with an "Open command menu" button. A phone shows neither.
- **Chromium only:** `corner-shape: squircle` on cards, controls and the sheet's top corners (a squircle cuts less off a corner, so the radii grow by half there, `tokens.css`). Other browsers show plain rounded corners.

### 9.2 Motion rules

- Under `prefers-reduced-motion: reduce` nothing moves: the screen cross-fade, the sheets' slide and the toast's rise are off, and the delight animations (9.6) become a 150 ms fade. No animation blocks input or delays a write, a toast or a navigation.
- Only `transform` and `opacity` animate, plus the stroke of a small check. Durations and easings are tokens in `styles/tokens.css` (`--dur-*`, `--ease-out`, `--ease-spring`, a damped spring by `linear()`, and `--ease-glide`, one that never overshoots, for things that travel), in ms, so they last as long at 30, 60 or 120 Hz.
- **Screen cross-fade:** 200 ms, by the View Transitions API, on a change of screen (not on a query-only change such as the Report range, and not when the browser already shows its own back/forward transition). The tab bar and a showing toast stay still when they are on both screens. Without the API, or under reduced motion, the screen changes at once.
- **Direction:** the cross-fade also shifts a little, by where the screens are (`directionOf`, `router.tsx`): further in comes from the right, out the other way. Between tabs nothing shifts, it is a plain fade. The browser's Back follows the same rule. A change of theme cross-fades everything in place (`fadeToTheme`).
- **Opening:** when a screen opens without sliding (first load, a change of tab), its blocks rise 12 px and fade in, 30 ms apart, the fifth and the rest together, done in 350 ms (`ui/useOpening.ts`, `.page-blocks`). Decided once, on mount; what appears later never rises, and nothing waits for it.
- **Tab bar:** a capsule that floats over the page. The filled pill is one element that glides to the new tab and turns mid-way if another is tapped. With five tabs (signed in) it follows them into rows of three or two when they don't fit in one. The bar is glass (88% surface over a blur), solid under `prefers-reduced-transparency` or `prefers-contrast: more`.
- **Content that takes another's place** (`ui/useEnterOnChange.ts`): the next slot rises into the Next card and Undo brings the last one back down; form steps and missed doses come from the right, Back from the left; a stepper's words come from the side of the button pressed. The element is moved, never remounted, so focus, live regions and press guards are untouched.
- **Choice cards:** the selection's fill and edge glide from the old card to the new one, under the words (`ui/useGlide.ts`).
- **Rows and fields that appear** in a list already on screen (a time, a schedule field, Show earlier, Restart) settle in 10 px (`[data-live]` and `@starting-style`, `ui.css`). What is there on first render never moves by this rule; only the opening moves it.
- **A tap during the fade:** a touch tap skips the fade and reaches the new screen. A mouse click inside the 200 ms is dropped, never sent to the wrong control (Chromium sends presses made during a transition to the page snapshot, so a click can't be redirected safely).
- **Toast:** rises with a 200 ms CSS transition (opacity and transform), not keyframes, so it can reverse mid-way. Closed, it empties at once and leaves an inert picture that sinks and fades in 180 ms.
- **Skeletons:** a screen that is still loading shows its title at once, and gray placeholder rows only after 300 ms. On Today, Meds and History only. They use the loaded layout's own boxes, so nothing jumps; the region is `aria-busy` and the placeholders are `aria-hidden`.
- **Sheets:**
  - Drag from the handle or the title; the content and the Close button never start a drag.
  - A sheet closes when let go past one third of its height, or on a downward flick of 500 px/s or more. Otherwise it springs back, from the speed it was let go at.
  - The scrim follows the sheet: the page lights up as the sheet is pulled down.
  - The Close button, Esc and tapping outside still work. A sheet reopened while it is leaving takes focus and Esc like a fresh one.
  - Under reduced motion the sheet opens and closes instantly.
- **Type and numbers:** tabular numerals on every time, date, count and amount; balanced lines on headings and short titles; `text-wrap: pretty` on paragraphs.

### 9.3 The `motion` exception

The frontend rule is no new runtime libraries. The owner allowed one exception (2026-12-17): `motion`, for the sheets only (a drag that hands its speed to a spring, and an exit that can be reversed). It is loaded with `LazyMotion` and the `domDrag` feature set, not the full set. Cost: about 42 kB gzip more in the main chunk (204 to 246 kB at the time). The animation features load with the app, not later, so a sheet is never stuck at its start position while a chunk loads. Every other motion in the app is CSS or the View Transitions API.

### 9.4 Command menu and shortcuts

| Shortcut | Does |
|---|---|
| Ctrl+K (⌘K on a Mac) | Opens the command menu from anywhere except inside an open dialog |
| G then T, M, H or S | Goes to Today, Meds, History or Settings (the second key within 1 second) |
| N | Opens Add a med |

- The letter shortcuts are off while typing (a text field, a time segment, the menu's search), inside a dialog, with Ctrl, ⌘, Alt or Shift held, on key repeats and during IME composition.
- The menu has **Go** items (the four tabs, Reminders, Add a med) and **Do** items: exactly what the Next card shows right now (Take or Take all, and Snooze 10 min once due), with the same labels, actions and guards. With no meds or no next dose there are no Do items.
- Typing filters the list. Enter runs the highlighted item; Enter typed faster than the list can highlight one runs the top match, but never on an empty search: there Enter does nothing and the menu stays open. Keys typed while the menu's search is still loading are kept: a field like it holds them, and the search starts from that text. A highlighted Take or Snooze that has not settled yet (below) runs nothing on Enter, not the top match either, and the menu stays open. Esc closes and returns focus to where it was (to the sheet's opener when the menu was opened while a sheet was still closing).

**No single key takes or snoozes a dose.** Take and Snooze have no shortcut. In the menu they run under the Next card's guards: only when the item is visibly highlighted or pressed, and only after a 600 ms settle (from when the item first appears in the open menu, and again whenever the dose under it changes), so a key already on its way can't act on a dose the person has not seen. Enter's top-match fallback (Enter with no item highlighted yet) only ever runs Go items.

### 9.5 Outcome of the 20 details

| # | Detail | Outcome | Why |
|---|---|---|---|
| 1 | Skeleton loaders | Built | Today, Meds and History, after 300 ms |
| 2 | Optimistic updates | Skipped | Writes are local and instant; the one network wait (Turn on reminders) needs the permission answer first |
| 3 | Command menu | Built | Ctrl/⌘ K, any device with a keyboard |
| 4 | Shortcut hints | Built | Fine-pointer devices only |
| 5 | Undo toasts | Already done | `ui/Toast.tsx`, every reversible action |
| 6 | Stale-while-revalidate | Skipped | No user data comes from the network |
| 7 | Prerendering | Skipped | Single-page app, fully precached; no real page loads |
| 8 | BlurHash | Skipped | No images |
| 9 | View transitions | Built | 200 ms screen cross-fade |
| 10 | Swipe-to-dismiss sheets | Built | Handle or title; one third or 500 px/s |
| 11 | Interruptible animations | Built | Toast transition; sheets that reverse mid-motion |
| 12 | Predictive back | Skipped | No Android app; a web app can't hook the back preview |
| 13 | Hit slop | Already done | `--target-min: 48px`, checked in e2e |
| 14 | Safe-area insets | Already done | `viewport-fit=cover` and `env(safe-area-inset-*)` on tab bar, pages, sheets, toasts |
| 15 | One-time-code autofill | Skipped | No login or codes |
| 16 | Tabular numbers | Built | Sweep of every time, date, count and amount |
| 17 | Balanced headlines | Built | `text-wrap: balance` on headings, `pretty` on paragraphs |
| 18 | Continuous corners | Built | `corner-shape: squircle`, Chromium only |
| 19 | Idempotency keys | Already done | Client UUIDs for every record; snoozes dedupe by id and rules by revision; registering again replaces any device with the same push endpoint (`endpoint UNIQUE`, delete then insert); Turn on is disabled while it runs. No header or migration needed |
| 20 | Safe triangle | Skipped | No hover menus |

### 9.6 Delight

Agreed with the owner on 2026-12-17 ([PLAN-delight.md](./PLAN-delight.md)). Calm, never loud: no confetti, particles, streaks, counters or sound.

- **A change, not a mount.** A chip or a mark animates when its state changes (`ui/useChangeCount.ts`), never on first render or on a revisit.
- **Take:** the Taken chip pops in, its check draws itself and one soft ring goes out in the chip's own color; a 10 ms vibration where the phone has one. On the Next card the big button shows a check for 500 ms (`features/doses/takeConfirm.ts`): only once the write is done, never over a dose just undone, and gone before the button takes presses again. **Snooze:** the chip slides in and its clock nudges. **Skip** and **Undo:** a neutral 4 px settle, nothing sad.
- **Press:** every button scales to 0.97 while pressed and springs back; a row of a list card becomes a rounded tile and sinks to 0.98, as does a button in one. A newly chosen card's check pops in and draws.
- **The seal:** the first time in a day that every scheduled dose is taken or skipped, with at least one taken, the Taken chips pulse top to bottom, then All done rises, its check draws and one ring goes out, with a soft double vibration. Once a day per device (`celebratedOn`); not after a reload, not after Undo and Take again, not for a day of skips.
- **Firsts:** the first med saved says "{name} added. You're set." and the first dose ever taken "Got it. Logged at {time}. Your first dose.", each with a check mark that draws itself. Today with no meds shows a line drawing that draws itself once.
- **Speed:** a dose row renders again only when its own dose changes (`DoseRow` is memoised), so opening a sheet or taking a dose doesn't redraw every row.

### 9.7 Space, corners and depth

Agreed with the owner on 2026-12-28. The numbers are tokens by role in `styles/tokens.css`; a layout takes a role, never a number of its own.

- **Space:** 20 px at the page's sides and inside cards, 16 px inside rows, 32 px between sections, 12 px under a section's heading. No looser: a day's doses must stay visible at a glance.
- **Corners:** sheets 32 px, cards 24, controls 16. An inner corner is the outer one less the padding between them.
- **Lists:** rows of one kind share one `.list-card` with a thin divider that starts at the words.
- **Depth:** cards have no outline, they are white on a slightly gray page. Only what matters most is raised (the Next card, the reminder), and only what floats has the deeper shadow (tab bar, toast, menu). Outlines come back under `prefers-contrast: more` and in forced colors.
