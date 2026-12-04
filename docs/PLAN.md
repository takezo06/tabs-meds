# M2a Push Backend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Cloudflare Worker that stores anonymous phones' time rules and sends content-free web push pings on time, on the Workers Free plan.

**Architecture:** `shared/` holds pure TypeScript schedule logic (`nextFireAfter`) and the API types. `backend/` is a Hono app on Workers with D1. A Cron runs every minute, finds phones whose `next_fire_at` is due, sends one empty VAPID-signed push per phone, and advances `next_fire_at`. A daily Cron purges inactive phones.

**Tech Stack:** TypeScript, Hono 4, Wrangler 4, Cloudflare D1, `@cloudflare/vitest-plugin` 1.x with Vitest 5, WebCrypto (no push library, no date library).

**Spec:** [docs/DESIGN.md](./DESIGN.md), section 6 (and sections 1, 3 and 7). Read it before starting any task.

## Global Constraints

- Free plan only. No paid Cloudflare features, no paid services. Every tool is free or open source.
- The server never stores or logs med names, doses or anything that identifies a med. Logs contain counts and error classes only, never endpoints, time zones, rules or tokens.
- Pings have **no body**. Headers: `TTL: 3600`, `Urgency: high`, `Authorization: vapid t=<JWT>, k=<public key>`.
- VAPID JWT: ES256, `aud` = the endpoint's origin, `exp` = now + 12 h, `sub` = `https://tabsmeds.app`.
- `VAPID_PRIVATE_KEY` is a Wrangler secret (JWK JSON string). It never goes in the repo, `wrangler.toml` or test fixtures committed with real values.
- Tokens: 32 random bytes, base64url, returned once; only the hex SHA-256 is stored.
- Limits: at most 50 rules per phone, 24 times per rule, `everyHours` an integer from 1 to 24, 20 pending snoozes per phone, snooze `fireAt` from 1 minute to 24 hours ahead, 16 KB body, unknown fields rejected.
- Registration rate limit: 3 per 60 seconds per IP (Rate Limiting binding).
- Sweep: `PUSH_BATCH_SIZE` default 40, oldest first, stale guard 60 minutes, delete after 10 consecutive failures, delete on 404/410.
- Purge: phones with `last_seen_at` older than 180 days, daily.
- Time zone conversion with `Intl.DateTimeFormat` only. Cache one formatter per time zone.
- Error body: `{"error":{"code":"…","message":"…"}}`. Codes: `invalid_body`, `invalid_rules`, `unauthorized`, `not_found`, `rate_limited`.
- No frontend changes in this plan.

## Review Focus

1. **A phone in a time zone with daylight saving** (a traveller in New York): a 02:30 reminder on the spring-forward day fires at 03:00, and a 01:30 reminder on the fall-back day fires once. Pinned in Task A1 and A3.
2. **The outbox replays an old rules update after a newer one:** the older `revision` must not overwrite the newer rules. Pinned in Task C4.
3. **A snooze and a scheduled time land in the same minute:** the phone gets **one** ping, not two. Pinned in Task D1.
4. **The Cron was down for two hours:** the backlog must not fire stale pings; `next_fire_at` moves to the next future slot. Pinned in Task D1.
5. **8:00 AM rush with more due phones than one batch:** the oldest are sent first, the rest are sent next minute, and nobody is starved. Pinned in Task D1.

---

## How to run this plan with parallel agents

**Prerequisites (owner, once):**
- GitHub CLI, free: `sudo pacman -S github-cli`, then `gh auth login`. It is used to watch CI (`gh run watch`) and open the final pull request. Without it, check runs at `https://github.com/takezo06/tabs-meds/actions` and open the pull request in the browser.
- Start the session inside `tabs-meds/` so `.claude/settings.json` (sandbox) loads.

```
Task 0 → 0b CI (lead) ───┬── Track A: shared schedule  A1 → A2 → A3 → A4 ──┐
                         ├── Track B: push signing     B1 → B2             ├── Track D: sweep  D1 → D2 ── Task E
                         └── Track C: API              C1 → C2 → C3 ─ C4* ─┘
                                                       (*C4 starts after Track A is merged)
```

- **Integration branch:** all work lands on `a2a-autonomous` (CI runs on every push to it). When the plan is finished, the lead opens one pull request from `a2a-autonomous` to `main` for the owner to review and merge.
  ```bash
  git switch a2a-autonomous   # already exists (created by the owner)
  ```
- **Task 0 and 0b** are done first, by the lead, on `a2a-autonomous`. Task 0 fixes every shared name, type and file; Task 0b turns on CI.
- **Tracks A, B and C** then run **at the same time**, each in its own git worktree and branch:
  ```bash
  git worktree add .worktrees/track-a -b m2a/track-a a2a-autonomous
  git worktree add .worktrees/track-b -b m2a/track-b a2a-autonomous
  git worktree add .worktrees/track-c -b m2a/track-c a2a-autonomous
  (cd .worktrees/track-a && npm install)   # repeat for each worktree
  ```
  The tracks touch different files, so they don't conflict.
- **Merge order:** A, then B, then C1–C3, each into `a2a-autonomous` once its tests pass and it has been reviewed. Push after each merge so CI checks it. C4 is done on top of `a2a-autonomous` after A has merged. Then Track D, then Task E.
- **Every task ends green:** `npm test` at the repo root must pass before a commit is merged, and CI must be green after each push.
- **Finish:** after Task E, `gh pr create --base main --head a2a-autonomous` with a summary of what was built. The owner merges it; agents never merge into `main`.

---

## Task 0: Workspace, contract and skeleton (lead, on `a2a-autonomous`)

**Files:**
- Modify: `package.json` (root): `workspaces: ["frontend", "shared", "backend"]`; add `"deploy:backend": "npm run deploy -w backend"`
- Modify: `.gitignore`: add `.worktrees/`
- Create: `shared/package.json`: name `@tabs-meds/shared`, `"type": "module"`, `"exports": { ".": "./src/index.ts" }`, scripts `test: vitest run`, devDependency `vitest@^5`
- Create: `shared/tsconfig.json` (strict, `moduleResolution: bundler`, `noEmit`, `lib: ["ES2023"]`)
- Create: `shared/src/rules.ts`, `shared/src/api.ts`, `shared/src/index.ts`
- Create: `backend/package.json`: name `@tabs-meds/backend`; dependencies `hono@^4`, `@tabs-meds/shared: "*"`; devDependencies `wrangler@^4`, `@cloudflare/vitest-plugin@^1`, `@cloudflare/workers-types`, `vitest@^5`, `typescript`; scripts `dev: wrangler dev`, `test: vitest run`, `deploy: wrangler deploy`, `db:migrate:local: wrangler d1 migrations apply tabs-meds --local`, `db:migrate:remote: wrangler d1 migrations apply tabs-meds --remote`, `vapid: node scripts/generate-vapid.ts`
- Create: `backend/tsconfig.json` (strict, `types: ["@cloudflare/workers-types", "@cloudflare/vitest-plugin/types"]`)
- Create: `backend/wrangler.toml`
- Create: `backend/migrations/0001_init.sql`: the schema exactly as in DESIGN.md 6.4
- Create: `backend/vitest.config.ts`, `backend/test/apply-migrations.ts`, `backend/test/env.d.ts`
- Create: `backend/src/env.ts`, `backend/src/app.ts`, `backend/src/index.ts`, `backend/src/http/errors.ts`
- Create: `backend/.dev.vars.example` (placeholder names only, no values)
- Test: `backend/test/health.test.ts`

**Interfaces:**
- Produces, in `shared/src/rules.ts`:
  ```ts
  export type LocalTime = string   // "HH:MM", 24h, zero-padded
  export type LocalDate = string   // "YYYY-MM-DD"
  export type TimeRule =
    | { kind: 'daily'; times: LocalTime[]; startDate: LocalDate; endDate?: LocalDate }
    | { kind: 'weekdays'; days: number[]; times: LocalTime[]; startDate: LocalDate; endDate?: LocalDate }
    | { kind: 'interval'; everyHours: number; startTime: LocalTime; startDate: LocalDate; endDate?: LocalDate }
  export const LIMITS = { maxRules: 50, maxTimesPerRule: 24, maxPendingSnoozes: 20,
    snoozeMinAheadMs: 60_000, snoozeMaxAheadMs: 86_400_000, maxBodyBytes: 16_384 } as const
  ```
- Produces, in `shared/src/api.ts`:
  ```ts
  export type ErrorCode = 'invalid_body' | 'invalid_rules' | 'unauthorized' | 'not_found' | 'rate_limited'
  export interface ApiError { error: { code: ErrorCode; message: string } }
  export interface PushSubscriptionJSON { endpoint: string; keys: { p256dh: string; auth: string } }
  export interface RegisterRequest { subscription: PushSubscriptionJSON; timeZone: string }
  export interface RegisterResponse { deviceId: string; token: string }
  export interface PutRulesRequest { revision: number; timeZone: string; rules: TimeRule[] }
  export interface PutRulesResponse { nextFireAt: number | null }   // unix ms
  export interface PutSubscriptionRequest { subscription: PushSubscriptionJSON }
  export interface CreateSnoozeRequest { snoozeId: string; fireAt: number } // unix ms
  export interface VapidKeyResponse { key: string }
  ```
- Produces, in `backend/src/env.ts`:
  ```ts
  export interface Env {
    DB: D1Database
    REGISTER_LIMITER: RateLimit
    APP_ORIGIN: string
    VAPID_PUBLIC_KEY: string      // base64url, uncompressed P-256 point
    VAPID_PRIVATE_KEY: string     // JWK JSON (secret)
    PUSH_BATCH_SIZE: string       // "40"
  }
  ```
- Produces: `backend/src/app.ts` exports `app: Hono<{ Bindings: Env }>` with `GET /v1/health`; `backend/src/http/errors.ts` exports `apiError(c: Context, status: 400|401|404|413|429, code: ErrorCode, message: string): Response`; `backend/src/index.ts` exports `default { fetch: app.fetch, scheduled }`, where `scheduled` is a no-op until Task D2.

`backend/wrangler.toml`:

```toml
name = "tabs-meds-api"
main = "src/index.ts"
compatibility_date = "2026-12-01"

[vars]
APP_ORIGIN = "http://localhost:5173"
VAPID_PUBLIC_KEY = ""            # set after `npm run vapid -w backend`
PUSH_BATCH_SIZE = "40"

[triggers]
crons = ["* * * * *", "0 3 * * *"]

[[d1_databases]]
binding = "DB"
database_name = "tabs-meds"
database_id = "local-placeholder"   # replaced by `wrangler d1 create tabs-meds` output at deploy

[[ratelimits]]
name = "REGISTER_LIMITER"
namespace_id = "1001"
simple = { limit = 3, period = 60 }
```

`backend/vitest.config.ts`:

```ts
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

export default defineConfig(async () => {
  const migrations = await readD1Migrations('./migrations')
  return {
    plugins: [cloudflareTest({
      wrangler: { configPath: './wrangler.toml' },
      miniflare: { bindings: { TEST_MIGRATIONS: migrations, VAPID_PRIVATE_KEY: 'set-per-test' } },
    })],
    test: { setupFiles: ['./test/apply-migrations.ts'] },
  }
})
```

`backend/test/apply-migrations.ts`: `await applyD1Migrations(env.DB, env.TEST_MIGRATIONS)` from `cloudflare:test`. `backend/test/env.d.ts` declares `Cloudflare.Env extends Env` plus `TEST_MIGRATIONS: D1Migration[]`.

- [ ] **Step 1: Write the failing test** `backend/test/health.test.ts`

```ts
import { SELF } from 'cloudflare:test'
it('GET /v1/health returns ok', async () => {
  const res = await SELF.fetch('https://api.test/v1/health')
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({ ok: true })
})
it('migrations created the devices and snoozes tables', async () => {
  const { results } = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all()
  expect(results.map((r) => r.name)).toEqual(expect.arrayContaining(['devices', 'snoozes']))
})
```

- [ ] **Step 2: Run it and see it fail**

Run: `npm install && npm test -w backend`
Expected: FAIL (no route, or a missing module)

- [ ] **Step 3: Create every file listed above.** The `/v1/health` route returns `{ ok: true }`.

- [ ] **Step 4: Run the whole suite**

Run: `npm test`
Expected: PASS for `frontend`, `backend`; `shared` reports no test files (add `--passWithNoTests` to its test script)

- [ ] **Step 5: Commit**

```bash
git add package.json package-lock.json .gitignore shared backend
git commit -m "chore(m2a): add shared and backend workspaces, API contract, D1 schema"
```

---

## Task 0b: GitHub Actions CI (lead, right after Task 0)

GitHub Actions is free for public repositories. The owner created a placeholder at `.github/workflows/ci.yml`; this task edits it.

**Files:**
- Modify: `.github/workflows/ci.yml`
- Modify: `package.json` (root): add `"typecheck": "npm run typecheck --workspaces --if-present"`
- Modify: `shared/package.json`, `backend/package.json`: add `"typecheck": "tsc --noEmit -p ."`
- Modify: `backend/package.json`: add `"check:bundle": "wrangler deploy --dry-run --outdir dist"` (bundles the Worker without a Cloudflare account)

**What the workflow must do** (keep the placeholder's `permissions: contents: read`, `concurrency`, Node 22, npm cache, `npm ci`):

| Trigger | Value |
|---|---|
| `push` | branches `main` and `a2a-autonomous` |
| `pull_request` | all |
| `workflow_dispatch` | yes |

| Job | Steps | Notes |
|---|---|---|
| `check`: Lint, typecheck, unit tests, build | `npm run lint` → `npm run typecheck` → `npm test` → `npm run build` → `npm run check:bundle -w backend` | `npm test` runs all three workspaces. The backend tests run in local workerd (Miniflare) and need no Cloudflare account or secrets. |
| `e2e`: Playwright | as in the placeholder (`npx playwright install --with-deps chromium` in `frontend/`, `npm run test:e2e`, upload the report on failure) | Unchanged |

- No secrets, no deploy step and no Cloudflare credentials in CI. Deploying stays manual (Task E).
- Use the latest major versions of `actions/checkout`, `actions/setup-node` and `actions/upload-artifact` at the time of writing the file.

- [ ] **Step 1: Add the `typecheck` and `check:bundle` scripts and run them locally**

Run: `npm run typecheck && npm run check:bundle -w backend`
Expected: both exit 0 (`check:bundle` prints the bundle size)

- [ ] **Step 2: Edit `.github/workflows/ci.yml` as above.** Validate the YAML: `npx --yes @action-validator/cli .github/workflows/ci.yml` (free, open source). Expected: no errors.

- [ ] **Step 3: Run what CI runs, locally, in a clean install**

Run: `rm -rf node_modules */node_modules && npm ci && npm run lint && npm run typecheck && npm test && npm run build && npm run check:bundle -w backend`
Expected: all exit 0

- [ ] **Step 4: Commit and push to `a2a-autonomous`, then watch the run**

```bash
git add .github/workflows/ci.yml package.json shared/package.json backend/package.json package-lock.json
git commit -m "ci: lint, typecheck, unit tests, build, worker bundle and e2e on GitHub Actions"
git push -u origin a2a-autonomous
gh run watch --exit-status
```
Expected: both jobs green. If a job fails, fix it before any track starts.

---

## Track A: shared schedule logic (`shared/`)

Run tests with: `npm test -w shared`. Every test file lives in `shared/test/`.

### Task A1: Time zone primitives

**Files:**
- Create: `shared/src/time.ts`
- Test: `shared/test/time.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export function isValidTimeZone(tz: string): boolean
  export function zonedParts(instantMs: number, tz: string): { date: LocalDate; time: LocalTime; weekday: number } // weekday 0 = Sunday
  export function localToUtc(date: LocalDate, time: LocalTime, tz: string): number  // unix ms
  export function addDays(date: LocalDate, days: number): LocalDate
  export function weekdayOf(date: LocalDate): number
  ```

- [ ] **Step 1: Write the failing tests**

```ts
it('isValidTimeZone accepts IANA names and rejects junk', () => {
  expect(isValidTimeZone('Asia/Manila')).toBe(true)
  expect(isValidTimeZone('Mars/Base')).toBe(false)
  expect(isValidTimeZone('')).toBe(false)
})
it('localToUtc converts Manila wall time (UTC+8, no DST)', () => {
  expect(localToUtc('2026-12-05', '08:00', 'Asia/Manila')).toBe(Date.UTC(2026, 11, 5, 0, 0))
})
it('localToUtc moves a time inside a spring-forward gap to the first valid minute', () => {
  // New York 2026-03-08: 02:00–02:59 does not exist
  expect(localToUtc('2026-03-08', '02:30', 'America/New_York')).toBe(Date.UTC(2026, 2, 8, 7, 0)) // 03:00 EDT
})
it('localToUtc picks the first occurrence of a repeated fall-back time', () => {
  // New York 2026-11-01: 01:30 happens twice; first is EDT (UTC-4)
  expect(localToUtc('2026-11-01', '01:30', 'America/New_York')).toBe(Date.UTC(2026, 10, 1, 5, 30))
})
it('zonedParts reads date, time and weekday in a zone', () => {
  expect(zonedParts(Date.UTC(2026, 11, 4, 16, 30), 'Asia/Manila'))
    .toEqual({ date: '2026-12-05', time: '00:30', weekday: 6 })
})
it('addDays crosses month and year ends', () => {
  expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
  expect(addDays('2027-03-01', -1)).toBe('2027-02-28')
})
```

- [ ] **Step 2: Run them and see them fail.** Run: `npm test -w shared -- test/time.test.ts`. Expected: FAIL, module not found.

- [ ] **Step 3: Implement in `shared/src/time.ts`.**
  - Keep a module-level `Map<string, Intl.DateTimeFormat>` (one formatter per zone, `hourCycle: 'h23'`, numeric parts). The Free plan's CPU budget depends on this.
  - `localToUtc` algorithm: take `guess = Date.UTC(y, m-1, d, hh, mm)`. Compute `offset(t) = wallClockOf(t, tz) - t`. Take `c1 = guess - offset(guess)`, then `c2 = guess - offset(c1)`. If `zonedParts(c2)` shows the target date and time, return the **smaller** of the candidates that match (that gives the first occurrence). If neither matches, the time is in a gap: return `c2` adjusted forward to the first minute where the zone's wall clock is at or after the target (step the offset difference forward).
  - `addDays` and `weekdayOf` use `Date.UTC` arithmetic on the date only.

- [ ] **Step 4: Run them and see them pass.** Run: `npm test -w shared -- test/time.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit** — `git add shared/src/time.ts shared/test/time.test.ts && git commit -m "feat(shared): time zone primitives with DST handling"`

### Task A2: Slots on a local date

**Files:**
- Create: `shared/src/slots.ts`
- Test: `shared/test/slots.test.ts`

**Interfaces:**
- Consumes: `weekdayOf` (A1), `TimeRule` (Task 0)
- Produces: `export function slotsOnDate(rule: TimeRule, date: LocalDate): LocalTime[]`, sorted and without duplicates; `[]` when `date` is before `startDate`, after `endDate` (inclusive end), or on the wrong weekday.

- [ ] **Step 1: Write the failing tests**

```ts
const base = { startDate: '2026-12-01' }
it('daily returns its times sorted and unique', () => {
  expect(slotsOnDate({ kind: 'daily', times: ['21:00', '08:00', '08:00'], ...base }, '2026-12-05')).toEqual(['08:00', '21:00'])
})
it('weekdays only on listed days (2026-12-05 is a Saturday)', () => {
  const r = { kind: 'weekdays', days: [1, 3, 5], times: ['09:00'], ...base } as const
  expect(slotsOnDate(r, '2026-12-05')).toEqual([])
  expect(slotsOnDate(r, '2026-12-04')).toEqual(['09:00'])
})
it('interval every 8h from 06:00 gives 06:00, 14:00, 22:00', () => {
  expect(slotsOnDate({ kind: 'interval', everyHours: 8, startTime: '06:00', ...base }, '2026-12-05')).toEqual(['06:00', '14:00', '22:00'])
})
it('interval every 5h from 06:00 resets daily: 06, 11, 16, 21', () => {
  expect(slotsOnDate({ kind: 'interval', everyHours: 5, startTime: '06:00', ...base }, '2026-12-05')).toEqual(['06:00', '11:00', '16:00', '21:00'])
})
it('interval every 24h gives only the start time', () => {
  expect(slotsOnDate({ kind: 'interval', everyHours: 24, startTime: '07:30', ...base }, '2026-12-05')).toEqual(['07:30'])
})
it('respects startDate and inclusive endDate', () => {
  const r = { kind: 'daily', times: ['08:00'], startDate: '2026-12-01', endDate: '2026-12-07' } as const
  expect(slotsOnDate(r, '2026-11-30')).toEqual([])
  expect(slotsOnDate(r, '2026-12-07')).toEqual(['08:00'])
  expect(slotsOnDate(r, '2026-12-08')).toEqual([])
})
```

- [ ] **Step 2: Run them and see them fail.** Run: `npm test -w shared -- test/slots.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `slotsOnDate` in `shared/src/slots.ts`.** Interval: minutes `start + k * everyHours * 60` while `< 24 * 60`.
- [ ] **Step 4: Run them and see them pass.** Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(shared): slotsOnDate for daily, weekday and interval rules"`

### Task A3: `nextFireAfter`

**Files:**
- Create: `shared/src/schedule.ts`
- Test: `shared/test/schedule.test.ts`

**Interfaces:**
- Consumes: `slotsOnDate` (A2), `zonedParts`, `localToUtc`, `addDays` (A1)
- Produces: `export function nextFireAfter(rules: TimeRule[], tz: string, afterMs: number): number | null`. It returns the earliest slot instant **strictly after** `afterMs`, or `null` when there are no rules or every rule has ended.

- [ ] **Step 1: Write the failing tests**

```ts
const tz = 'Asia/Manila'
const at = (iso: string) => Date.parse(iso)
const daily = (times: string[], extra = {}) => ({ kind: 'daily', times, startDate: '2026-12-01', ...extra }) as const
it('returns the next slot later today', () => {
  expect(nextFireAfter([daily(['08:00', '21:00'])], tz, at('2026-12-05T08:30:00+08:00'))).toBe(at('2026-12-05T21:00:00+08:00'))
})
it('is strictly after: a slot exactly at afterMs is skipped', () => {
  expect(nextFireAfter([daily(['08:00', '21:00'])], tz, at('2026-12-05T08:00:00+08:00'))).toBe(at('2026-12-05T21:00:00+08:00'))
})
it('rolls over to tomorrow', () => {
  expect(nextFireAfter([daily(['08:00'])], tz, at('2026-12-05T22:00:00+08:00'))).toBe(at('2026-12-06T08:00:00+08:00'))
})
it('takes the earliest across several rules', () => {
  const r = [daily(['21:00']), { kind: 'interval', everyHours: 8, startTime: '06:00', startDate: '2026-12-01' } as const]
  expect(nextFireAfter(r, tz, at('2026-12-05T12:00:00+08:00'))).toBe(at('2026-12-05T14:00:00+08:00'))
})
it('finds a weekly slot up to 7 days ahead', () => {
  const r = [{ kind: 'weekdays', days: [5], times: ['09:00'], startDate: '2026-12-01' } as const] // Fridays
  expect(nextFireAfter(r, tz, at('2026-12-05T10:00:00+08:00'))).toBe(at('2026-12-11T09:00:00+08:00'))
})
it('waits for a future startDate', () => {
  expect(nextFireAfter([daily(['08:00'], { startDate: '2027-01-10' })], tz, at('2026-12-05T10:00:00+08:00'))).toBe(at('2027-01-10T08:00:00+08:00'))
})
it('returns null after the course ends', () => {
  expect(nextFireAfter([daily(['08:00'], { endDate: '2026-12-05' })], tz, at('2026-12-05T09:00:00+08:00'))).toBeNull()
})
it('returns null for no rules', () => {
  expect(nextFireAfter([], tz, Date.now())).toBeNull()
})
it('fires a gap time at 03:00 on the New York spring-forward day', () => {
  expect(nextFireAfter([daily(['02:30'])], 'America/New_York', Date.UTC(2026, 2, 8, 5, 0))).toBe(Date.UTC(2026, 2, 8, 7, 0))
})
it('fires a repeated fall-back time only once', () => {
  const r = [daily(['01:30'])]
  const first = nextFireAfter(r, 'America/New_York', Date.UTC(2026, 10, 1, 4, 0))!
  expect(first).toBe(Date.UTC(2026, 10, 1, 5, 30))
  expect(nextFireAfter(r, 'America/New_York', first)).toBe(Date.UTC(2026, 10, 2, 6, 30)) // next day, EST
})
```

- [ ] **Step 2: Run them and see them fail.** Run: `npm test -w shared -- test/schedule.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `nextFireAfter` in `shared/src/schedule.ts`.** Start at `max(local date of afterMs, earliest startDate)`. Scan at most 8 local dates. On each date, convert each slot with `localToUtc` and keep the smallest that is `> afterMs`. Skip rules whose `endDate` has passed. If no rule can ever fire again (all ended), return `null` without scanning.
- [ ] **Step 4: Run them and see them pass.** Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(shared): nextFireAfter across rules with DST-safe conversion"`

### Task A4: Rule validation and the package index

**Files:**
- Create: `shared/src/validate.ts`
- Modify: `shared/src/index.ts` (export everything from `rules`, `api`, `time`, `slots`, `schedule`, `validate`)
- Test: `shared/test/validate.test.ts`

**Interfaces:**
- Produces: `export function validateRules(input: unknown): { ok: true; rules: TimeRule[] } | { ok: false; message: string }`

- [ ] **Step 1: Write the failing tests**

```ts
const ok = { kind: 'daily', times: ['08:00'], startDate: '2026-12-01' }
it('accepts a valid list and returns it unchanged', () => {
  expect(validateRules([ok])).toEqual({ ok: true, rules: [ok] })
})
it.each([
  ['not an array', { foo: 1 }],
  ['unknown kind', [{ ...ok, kind: 'monthly' }]],
  ['bad time', [{ ...ok, times: ['8:00'] }]],
  ['hour 24', [{ ...ok, times: ['24:00'] }]],
  ['no times', [{ ...ok, times: [] }]],
  ['25 times', [{ ...ok, times: Array.from({ length: 25 }, (_, i) => `${String(i % 24).padStart(2, '0')}:00`) }]],
  ['51 rules', Array.from({ length: 51 }, () => ok)],
  ['bad date', [{ ...ok, startDate: '2026-02-30' }]],
  ['end before start', [{ ...ok, endDate: '2026-11-30' }]],
  ['weekday 7', [{ kind: 'weekdays', days: [7], times: ['08:00'], startDate: '2026-12-01' }]],
  ['empty weekdays', [{ kind: 'weekdays', days: [], times: ['08:00'], startDate: '2026-12-01' }]],
  ['everyHours 0', [{ kind: 'interval', everyHours: 0, startTime: '06:00', startDate: '2026-12-01' }]],
  ['everyHours 2.5', [{ kind: 'interval', everyHours: 2.5, startTime: '06:00', startDate: '2026-12-01' }]],
  ['unknown field', [{ ...ok, medName: 'Metformin' }]],
])('rejects %s', (_label, input) => {
  expect(validateRules(input).ok).toBe(false)
})
```

The `unknown field` case matters for privacy: a client bug must not be able to slip a med name onto the server.

- [ ] **Step 2: Run them and see them fail.** Run: `npm test -w shared -- test/validate.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `validateRules`** by hand (no schema library). Use `LIMITS` from `rules.ts`.
- [ ] **Step 4: Run the whole shared suite.** Run: `npm test -w shared`. Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(shared): validateRules and package index"`

---

## Track B: push signing and sending (`backend/src/push/`)

Run tests with: `npm test -w backend -- test/push`. These modules don't touch D1.

### Task B1: VAPID keys and JWT

**Files:**
- Create: `backend/src/push/base64url.ts`, `backend/src/push/vapid.ts`, `backend/scripts/generate-vapid.ts`
- Test: `backend/test/push/vapid.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // base64url.ts
  export function toBase64Url(bytes: ArrayBuffer | Uint8Array): string
  export function fromBase64Url(s: string): Uint8Array
  // vapid.ts
  export interface VapidKeys { publicKey: string /* base64url raw point */; privateKey: CryptoKey }
  export async function importVapidKeys(publicKeyB64: string, privateJwkJson: string): Promise<VapidKeys>
  export async function createVapidJwt(aud: string, keys: VapidKeys, nowMs: number): Promise<string>
  export function vapidAuthHeader(jwt: string, publicKey: string): string // "vapid t=<jwt>, k=<publicKey>"
  export class JwtCache { constructor(keys: VapidKeys, nowMs: number); get(aud: string): Promise<string> } // one JWT per aud per run
  ```
- `generate-vapid.ts` prints `VAPID_PUBLIC_KEY=<base64url>` and `VAPID_PRIVATE_KEY=<jwk json>`, using WebCrypto `generateKey({name:'ECDSA',namedCurve:'P-256'})`. It runs with `node scripts/generate-vapid.ts` (Node 22 strips the types).

- [ ] **Step 1: Write the failing tests**

```ts
async function testKeys() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const raw = await crypto.subtle.exportKey('raw', pair.publicKey)
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey)
  return { pair, keys: await importVapidKeys(toBase64Url(raw), JSON.stringify(jwk)) }
}
it('base64url round-trips without padding', () => {
  const b = new Uint8Array([251, 255, 0, 1])
  expect(toBase64Url(b)).toBe('-_8AAQ')
  expect(fromBase64Url('-_8AAQ')).toEqual(b)
})
it('JWT has ES256 header and the spec claims', async () => {
  const { keys } = await testKeys()
  const now = Date.UTC(2026, 11, 5, 0, 0)
  const [h, p] = (await createVapidJwt('https://fcm.googleapis.com', keys, now)).split('.')
  expect(JSON.parse(new TextDecoder().decode(fromBase64Url(h)))).toEqual({ typ: 'JWT', alg: 'ES256' })
  expect(JSON.parse(new TextDecoder().decode(fromBase64Url(p)))).toEqual({
    aud: 'https://fcm.googleapis.com', exp: now / 1000 + 12 * 3600, sub: 'https://tabsmeds.app' })
})
it('JWT signature verifies with the public key', async () => {
  const { pair, keys } = await testKeys()
  const jwt = await createVapidJwt('https://web.push.apple.com', keys, Date.now())
  const [h, p, s] = jwt.split('.')
  const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pair.publicKey,
    fromBase64Url(s), new TextEncoder().encode(`${h}.${p}`))
  expect(ok).toBe(true)
})
it('JwtCache signs once per audience', async () => {
  const { keys } = await testKeys()
  const cache = new JwtCache(keys, Date.now())
  expect(await cache.get('https://a.example')).toBe(await cache.get('https://a.example'))
})
it('vapidAuthHeader formats t and k', () => {
  expect(vapidAuthHeader('J', 'K')).toBe('vapid t=J, k=K')
})
```

- [ ] **Step 2: Run them and see them fail.** Run: `npm test -w backend -- test/push/vapid.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement the three files.** `exp` is `Math.floor(nowMs / 1000) + 43200`. WebCrypto ECDSA already returns the raw 64-byte `r||s` signature that JWS needs, so no DER conversion is required.
- [ ] **Step 4: Run them and see them pass.** Expected: PASS. Also run `node backend/scripts/generate-vapid.ts` and check that it prints both lines.
- [ ] **Step 5: Commit** — `git commit -m "feat(backend): VAPID JWT signing with WebCrypto and key generator"`

### Task B2: Send one ping

**Files:**
- Create: `backend/src/push/send.ts`
- Test: `backend/test/push/send.test.ts`

**Interfaces:**
- Consumes: `JwtCache`, `vapidAuthHeader` (B1)
- Produces:
  ```ts
  export type PingResult = 'ok' | 'gone' | 'retry'
  export type FetchFn = (input: string, init: RequestInit) => Promise<Response>
  export async function sendPing(endpoint: string, jwts: JwtCache, publicKey: string, fetchFn: FetchFn = fetch): Promise<PingResult>
  ```

- [ ] **Step 1: Write the failing tests** (with a recording `fetchFn`, no global mocks)

```ts
function recorder(status: number | 'throw') {
  const calls: { url: string; init: RequestInit }[] = []
  const fn: FetchFn = async (url, init) => { calls.push({ url, init }); if (status === 'throw') throw new Error('net'); return new Response(null, { status }) }
  return { calls, fn }
}
it('POSTs an empty body with TTL 3600, Urgency high and a vapid header', async () => {
  const r = recorder(201)
  expect(await sendPing('https://fcm.googleapis.com/fcm/send/abc', jwts, 'PUB', r.fn)).toBe('ok')
  const { url, init } = r.calls[0]
  expect(url).toBe('https://fcm.googleapis.com/fcm/send/abc')
  expect(init.method).toBe('POST')
  const h = new Headers(init.headers)
  expect(h.get('TTL')).toBe('3600')
  expect(h.get('Urgency')).toBe('high')
  expect(h.get('Authorization')).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=PUB$/)
  expect(init.body ?? null).toBeNull()
})
it('signs for the endpoint origin', async () => { /* decode the JWT from the header; aud === 'https://fcm.googleapis.com' */ })
it.each([[404, 'gone'], [410, 'gone'], [429, 'retry'], [500, 'retry'], [503, 'retry'], [400, 'retry']])('status %i → %s', async (status, expected) => {
  expect(await sendPing('https://x.example/1', jwts, 'PUB', recorder(status).fn)).toBe(expected)
})
it('a network error is retry', async () => {
  expect(await sendPing('https://x.example/1', jwts, 'PUB', recorder('throw').fn)).toBe('retry')
})
```

`jwts` is a `JwtCache` built from test keys as in B1. Put that helper in `backend/test/helpers/keys.ts` so Track D can reuse it.

- [ ] **Step 2: Run them and see them fail.** Run: `npm test -w backend -- test/push/send.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `sendPing`.** `aud = new URL(endpoint).origin`. Any `2xx` is `ok`; `404` and `410` are `gone`; everything else, including a thrown error, is `retry`. Never log the endpoint.
- [ ] **Step 4: Run them and see them pass.** Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(backend): sendPing with result classification"`

---

## Track C: API and D1 (`backend/src/http/`, `backend/src/db/`)

Run tests with: `npm test -w backend -- test/api`. Each test file gets a fresh D1 (per-test storage isolation). Use `SELF.fetch('https://api.test/v1/…')`.

Shared test helper `backend/test/helpers/register.ts`: `register(overrides?) → Promise<{ deviceId, token, endpoint }>` POSTs a valid registration with a unique endpoint `https://fcm.googleapis.com/fcm/send/<uuid>`.

### Task C1: Registration, auth and HTTP rules

**Files:**
- Create: `backend/src/crypto/token.ts`, `backend/src/db/devices.ts`, `backend/src/http/auth.ts`, `backend/src/http/body.ts`, `backend/src/routes/devices.ts`
- Modify: `backend/src/app.ts` (CORS for `APP_ORIGIN` only, 16 KB body limit, mount routes)
- Test: `backend/test/api/register.test.ts`, `backend/test/api/auth.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // crypto/token.ts
  export function newToken(): string                       // 32 random bytes, base64url
  export async function hashToken(token: string): Promise<string>  // hex SHA-256
  // db/devices.ts
  export interface DeviceRow { id: string; token_hash: string; endpoint: string; p256dh: string; auth: string; time_zone: string;
    rules_json: string; rules_revision: number; next_fire_at: number | null; failure_count: number; created_at: number; last_seen_at: number }
  export async function insertOrReplaceDevice(db: D1Database, d: { id: string; tokenHash: string; endpoint: string; p256dh: string; auth: string; timeZone: string; nowMs: number }): Promise<void>
  export async function findDevice(db: D1Database, id: string, tokenHash: string): Promise<DeviceRow | null>
  export async function touchDevice(db: D1Database, id: string, nowMs: number): Promise<void>
  // http/auth.ts: Hono middleware; on success sets c.var.device: DeviceRow and calls touchDevice
  export const requireDevice: MiddlewareHandler<{ Bindings: Env; Variables: { device: DeviceRow } }>
  // http/body.ts
  export async function readJson<T>(c: Context, allowedKeys: string[]): Promise<T | Response> // invalid_body on bad JSON or unknown keys
  ```

- [ ] **Step 1: Write the failing tests**

```ts
// register.test.ts
it('registers and returns a deviceId and a 43-char token', async () => {
  const res = await SELF.fetch('https://api.test/v1/devices', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/a', keys: { p256dh: 'P', auth: 'A' } }, timeZone: 'Asia/Manila' }) })
  expect(res.status).toBe(201)
  const body = await res.json()
  expect(body.deviceId).toMatch(/^[0-9a-f-]{36}$/)
  expect(body.token).toMatch(/^[\w-]{43}$/)
})
it('stores only the token hash, never the token', async () => {
  const { deviceId, token } = await register()
  const row = await env.DB.prepare('SELECT token_hash FROM devices WHERE id = ?').bind(deviceId).first()
  expect(row.token_hash).toBe(await hashToken(token))
  expect(row.token_hash).not.toContain(token)
})
it('re-registering the same endpoint replaces the old device and its snoozes', async () => {
  const first = await register({ endpoint: 'https://fcm.googleapis.com/fcm/send/same' })
  const second = await register({ endpoint: 'https://fcm.googleapis.com/fcm/send/same' })
  const { results } = await env.DB.prepare('SELECT id FROM devices').all()
  expect(results.map((r) => r.id)).toEqual([second.deviceId])
  expect(first.deviceId).not.toBe(second.deviceId)
})
it.each([
  ['bad time zone', { timeZone: 'Mars/Base' }],
  ['missing keys', { subscription: { endpoint: 'https://x.example/1' } }],
  ['non-https endpoint', { subscription: { endpoint: 'http://x.example/1', keys: { p256dh: 'P', auth: 'A' } } }],
  ['unknown field', { medName: 'Metformin' }],
])('rejects %s with 400 invalid_body', async (_l, patch) => { /* expect 400 and error.code 'invalid_body' */ })
it('rejects a body over 16 KB with 413', async () => { /* 17_000-char string field → 413 */ })
it('the 4th registration from one IP within 60 s gets 429 rate_limited', async () => {
  /* 4 POSTs with header 'CF-Connecting-IP: 203.0.113.9'; first three 201, fourth 429 { error.code: 'rate_limited' } */
})
// auth.test.ts (use PUT /v1/devices/:id/subscription as the protected route; Task C2 implements it, so here assert the auth outcomes only)
it('no token → 401 unauthorized', async () => {})
it('a valid token for a different device id → 404 not_found', async () => {})
it('CORS allows APP_ORIGIN and no other origin', async () => {
  /* OPTIONS with Origin http://localhost:5173 → Access-Control-Allow-Origin echoes it; Origin https://evil.example → no ACAO header */
})
```

The auth tests need a protected route to exist. Mount a placeholder `PUT /v1/devices/:id/subscription` returning `204` behind `requireDevice` in this task; C2 replaces its body.

- [ ] **Step 2: Run them and see them fail.** Run: `npm test -w backend -- test/api/register.test.ts test/api/auth.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Device IDs are `crypto.randomUUID()`. Rate limit key: the `CF-Connecting-IP` header (`'unknown'` if absent) via `env.REGISTER_LIMITER.limit({ key })`. Replace-by-endpoint: delete the existing row's snoozes and row, then insert, in one `db.batch`. Auth: `Authorization: Bearer <token>` → `hashToken` → `findDevice(id, hash)`; a missing or malformed header is 401; no match is 404.
- [ ] **Step 4: Run them and see them pass.** Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(backend): device registration, token auth, CORS and body limits"`

### Task C2: Subscription update, delete, public key

**Files:**
- Modify: `backend/src/db/devices.ts`, `backend/src/routes/devices.ts`
- Create: `backend/src/routes/meta.ts` (`GET /v1/vapid-public-key`)
- Test: `backend/test/api/devices.test.ts`

**Interfaces:**
- Produces: `updateSubscription(db, id, sub: PushSubscriptionJSON, nowMs): Promise<void>`, `deleteDevice(db, id): Promise<void>` (deletes the snoozes then the device, in one batch).

- [ ] **Step 1: Write the failing tests**

```ts
it('PUT subscription replaces endpoint and keys, returns 204', async () => { /* then SELECT shows the new endpoint */ })
it('DELETE device returns 204 and removes the device and its snoozes', async () => { /* insert a snooze row directly first; both gone after */ })
it('after DELETE the old token gets 404', async () => {})
it('GET /v1/vapid-public-key returns the configured key', async () => {
  /* expect { key: env.VAPID_PUBLIC_KEY } */
})
```

- [ ] **Step 2: Run and see them fail.** Run: `npm test -w backend -- test/api/devices.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run and see them pass.** Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(backend): subscription update, device delete, public key route"`

### Task C3: Snoozes

**Files:**
- Create: `backend/src/db/snoozes.ts`, `backend/src/routes/snoozes.ts`
- Test: `backend/test/api/snoozes.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export async function createSnooze(db: D1Database, s: { id: string; deviceId: string; fireAt: number }): Promise<'created' | 'exists' | 'limit'>
  export async function deleteSnooze(db: D1Database, deviceId: string, id: string): Promise<void>
  export async function dueSnoozes(db: D1Database, nowMs: number, limit: number): Promise<{ id: string; device_id: string; fire_at: number }[]>
  export async function deleteSnoozes(db: D1Database, ids: string[]): Promise<void>
  ```

- [ ] **Step 1: Write the failing tests**

```ts
it('creates a snooze 10 minutes ahead → 201', async () => {})
it('the same snoozeId again → 200 and still one row', async () => {})
it.each([['30 s ahead', 30_000], ['25 h ahead', 25 * 3_600_000], ['in the past', -60_000]])('fireAt %s → 400 invalid_body', async () => {})
it('the 21st pending snooze → 400 invalid_body', async () => {})
it('a snoozeId that is not a UUID → 400 invalid_body', async () => {})
it('DELETE snooze → 204, and 204 again when it is already gone', async () => {})
it("a device cannot delete another device's snooze", async () => { /* other device's row survives */ })
```

- [ ] **Step 2: Run and see them fail.** Run: `npm test -w backend -- test/api/snoozes.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** "Now" for the range check is `Date.now()` in the Worker. The `id` primary key enforces idempotency (`INSERT … ON CONFLICT DO NOTHING`, then check the changes count). A snoozeId that exists for **another** device also returns `200` without touching it.
- [ ] **Step 4: Run and see them pass.** Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(backend): idempotent snooze create and delete"`

### Task C4: Rules (starts after Track A is merged)

**Files:**
- Modify: `backend/src/db/devices.ts`, `backend/src/routes/devices.ts`
- Test: `backend/test/api/rules.test.ts`

**Interfaces:**
- Consumes: `validateRules`, `nextFireAfter`, `isValidTimeZone` from `@tabs-meds/shared`
- Produces: `updateRules(db, id, r: { revision: number; timeZone: string; rulesJson: string; nextFireAt: number | null; nowMs: number }): Promise<boolean>`. It updates only when `revision > rules_revision` and returns whether it updated.

- [ ] **Step 1: Write the failing tests**

```ts
const rules = [{ kind: 'daily', times: ['08:00'], startDate: '2026-12-01' }]
it('stores rules and returns nextFireAt from nextFireAfter', async () => {
  /* PUT {revision:1,timeZone:'Asia/Manila',rules} → 200 { nextFireAt } equal to nextFireAfter(rules,'Asia/Manila',Date.now()); row.next_fire_at matches */
})
it('an older or equal revision is ignored with 200 and leaves the stored rules', async () => {
  /* PUT revision 2 with times ['09:00'], then PUT revision 1 with ['08:00'] → 200; row.rules_json still has '09:00'; response nextFireAt reflects stored rules */
})
it('a time zone change in the same PUT recomputes nextFireAt', async () => {})
it('empty rules → nextFireAt null', async () => {})
it('invalid rules → 400 invalid_rules', async () => { /* times ['8:00'] */ })
it('a med name smuggled into a rule → 400 invalid_rules', async () => { /* { ...rule, medName:'Metformin' } */ })
it('a bad time zone → 400 invalid_body', async () => {})
```

- [ ] **Step 2: Run and see them fail.** Run: `npm test -w backend -- test/api/rules.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Compute `nextFireAt = nextFireAfter(rules, timeZone, Date.now())` before the conditional update. When ignored, return the stored row's `next_fire_at`.
- [ ] **Step 4: Run the whole backend suite.** Run: `npm test -w backend`. Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(backend): PUT rules with revision guard"`

---

## Track D: the Cron jobs (after A, B and C are merged)

### Task D1: Minute sweep

**Files:**
- Create: `backend/src/cron/sweep.ts`
- Modify: `backend/src/db/devices.ts` (sweep queries)
- Test: `backend/test/cron/sweep.test.ts`

**Interfaces:**
- Consumes: `nextFireAfter` (A3), `JwtCache`, `importVapidKeys` (B1), `sendPing`, `FetchFn` (B2), `dueSnoozes`, `deleteSnoozes` (C3)
- Produces:
  ```ts
  export interface SweepCounts { due: number; sent: number; skippedStale: number; deferred: number; removed: number }
  export async function runSweep(env: Env, nowMs: number, fetchFn?: FetchFn): Promise<SweepCounts>
  // db/devices.ts
  export async function dueDevices(db: D1Database, nowMs: number, limit: number): Promise<DeviceRow[]> // next_fire_at <= now, ORDER BY next_fire_at
  export async function countDue(db: D1Database, nowMs: number): Promise<number>
  export async function recordPing(db: D1Database, id: string, r: { result: PingResult; nextFireAt: number | null; nowMs: number }): Promise<void>
  ```

Algorithm, in order:

1. `batch = Number(env.PUSH_BATCH_SIZE) || 40`.
2. Collect due work: `dueDevices(now, batch)` and `dueSnoozes(now, batch)`. Merge by device so that **one device gets one ping**, oldest due time first, and cut to `batch` devices.
3. For each device: `dueAt` = the earliest of its `next_fire_at` and its due snooze times. If `now - dueAt > 3_600_000`, it's stale: don't send, count `skippedStale`. Otherwise `sendPing` (all in the batch concurrently with `Promise.all`).
4. Write the results: `gone` deletes the device (and its snoozes). `retry` increments `failure_count`, and the device is deleted when the count reaches 10. `ok` resets `failure_count` and sets `last_seen_at = now`. Every surviving device gets `next_fire_at = nextFireAfter(rules, tz, now)`. Delete the due snoozes that were handled (sent or stale).
5. `deferred = countDue(now) after the writes` (what's left for the next minute).
6. `console.log(JSON.stringify({ sweep: counts }))`. Counts only.

- [ ] **Step 1: Write the failing tests** (insert rows directly with SQL; pass a recording `fetchFn` from the helper; VAPID keys come from `backend/test/helpers/keys.ts` and are written into `env` for the test)

```ts
it('sends one ping to a due device and advances next_fire_at to the next slot', async () => {})
it('does not ping a device whose next_fire_at is in the future', async () => {})
it('a due snooze and a due slot for the same device → exactly one ping, snooze row deleted', async () => {})
it('a snooze alone triggers a ping and leaves next_fire_at unchanged', async () => {})
it('stale (due 2 h ago) → no ping, skippedStale 1, next_fire_at moves to the next future slot', async () => {})
it('410 deletes the device and its snoozes, removed 1', async () => {})
it('500 increments failure_count; the 10th consecutive failure deletes the device', async () => {})
it('ok after failures resets failure_count to 0', async () => {})
it('45 due devices with PUSH_BATCH_SIZE 40 → 40 sent oldest first, deferred 5; the next run sends the 5', async () => {})
it('a course that has ended → next_fire_at becomes NULL after its last ping', async () => {})
it('the log line contains counts only, no endpoint or time zone', async () => {
  /* spy on console.log; assert the JSON string doesn't contain 'fcm.googleapis.com' or 'Asia/Manila' */
})
```

- [ ] **Step 2: Run and see them fail.** Run: `npm test -w backend -- test/cron/sweep.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `runSweep`.** Group the D1 writes into one `db.batch([...])` per run, not one call per device. Each D1 call counts toward the Free plan's subrequest budget, which the pings share.
- [ ] **Step 4: Run and see them pass.** Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(backend): minute sweep with batching, stale guard and failure handling"`

### Task D2: Daily purge and the scheduled handler

**Files:**
- Create: `backend/src/cron/purge.ts`, `backend/src/cron/scheduled.ts`
- Modify: `backend/src/index.ts` (export `scheduled` from `cron/scheduled.ts`)
- Test: `backend/test/cron/scheduled.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export async function runPurge(env: Env, nowMs: number): Promise<number> // deletes devices with last_seen_at < now - 180 days, and their snoozes
  export async function scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void>
  // cron '* * * * *' → runSweep(env, controller.scheduledTime); '0 3 * * *' → runPurge(env, controller.scheduledTime)
  ```

- [ ] **Step 1: Write the failing tests** (use `createScheduledController({ cron, scheduledTime })` and `createExecutionContext` from `cloudflare:test`)

```ts
it('purge removes devices unseen for over 180 days and keeps the rest', async () => {})
it("'* * * * *' runs the sweep with the controller's scheduledTime", async () => {})
it("'0 3 * * *' runs the purge", async () => {})
it('an unknown cron string does nothing and does not throw', async () => {})
```

- [ ] **Step 2: Run and see them fail.** Run: `npm test -w backend -- test/cron/scheduled.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the whole suite from the root.** Run: `npm test`. Expected: PASS in all three workspaces.
- [ ] **Step 5: Commit** — `git commit -m "feat(backend): daily purge and scheduled dispatch"`

---

## Task E: Local run and deploy runbook (lead, last)

**Files:**
- Modify: `backend/README.md` (replace the "planned" text with the real runbook below)
- Create: `backend/test/smoke.test.ts`

- [ ] **Step 1: Write the failing end-to-end test** in `backend/test/smoke.test.ts`. Register → PUT rules with a slot 1 minute after a fixed `now` → `runSweep(env, now + 60_000, recorder)` → exactly one POST to the registered endpoint → `next_fire_at` advanced → DELETE device → the next sweep sends nothing.
- [ ] **Step 2: Run it.** Run: `npm test -w backend -- test/smoke.test.ts`. Expected: it fails only if wiring is missing. If it passes on the first run, all the parts already fit; record that in the commit message.
- [ ] **Step 3: Write the runbook** in `backend/README.md`. All commands are free-tier:
  ```bash
  npx wrangler login                               # free Cloudflare account
  npx wrangler d1 create tabs-meds                 # paste database_id into wrangler.toml
  npm run vapid -w backend                         # prints the key pair
  npx wrangler secret put VAPID_PRIVATE_KEY        # paste the JWK (run in backend/)
  # set VAPID_PUBLIC_KEY and APP_ORIGIN (https://tabs-meds.pages.dev) in wrangler.toml
  npm run db:migrate:remote -w backend
  npm run deploy -w backend
  curl https://tabs-meds-api.<account>.workers.dev/v1/health   # {"ok":true}
  ```
  Local development: copy `.dev.vars.example` to `.dev.vars`, fill in a locally generated key pair, `npm run db:migrate:local -w backend`, `npm run dev -w backend`, then `curl http://localhost:8787/v1/health`. Test the Cron locally with `curl "http://localhost:8787/__scheduled?cron=*+*+*+*+*"` (`wrangler dev --test-scheduled`).
- [ ] **Step 4: Verify locally.** Run `npm run db:migrate:local -w backend`, then `npx wrangler dev --test-scheduled` in `backend/`, then `curl http://localhost:8787/v1/health`. Expected: `{"ok":true}`. Run `npm test` at the root. Expected: all PASS.
- [ ] **Step 5: Commit** — `git commit -m "docs(backend): local run and free-tier deploy runbook, end-to-end smoke test"`

Deploying to Cloudflare needs the owner's account and is **not** part of this plan's execution. The owner runs the runbook when ready.
