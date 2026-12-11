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
| **M3** Account and sync | Optional E2EE backup and multi-device sync. | **Separate session** |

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

## 7. Builder's calls (made by Claude, open to change)

- `shared/` holds only server-facing pieces in M2a (`TimeRule`, `nextFireAfter`, `validateRules`, API types). The med-to-rules converter and moving the frontend's domain types come with the frontend work (PLAN-frontend.md).
- Snoozes are cancelled by the client (DELETE); `PUT rules` leaves them alone.
- Hono as the router; integer `everyHours`; interval slots reset daily; daylight saving rules as in 6.2; the limits in 6.3 and 6.7; the 180-day purge; a failure threshold of 10; `PUSH_BATCH_SIZE` 40 (one setting in `wrangler.toml`); `sub` uses the site URL instead of an email.

## 8. Open

- Logo final artwork (the kit's mark is final in direction; export to SVG and PNG at build time).
- Final copy for onboarding, the permission screen, the account offer and recovery.

- Launch decisions (not now): domain, app stores, trademark filing.
- M3 E2EE design: a separate session.
