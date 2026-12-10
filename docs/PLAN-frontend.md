# Frontend (M1 core loop + M2b push client) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Tabs Meds app people touch: add a med in 3 steps, see today at a glance, log a dose in one tap with Undo, review History and export it, and (phase 2) get a reminder from the backend even when the app is closed.

**Architecture:** Local-first React app. Dexie (IndexedDB) is the source of truth. All dose times come from `shared/` (the same code the backend uses), so the phone and the server can't disagree. A small hand-written router covers the screens. Phase 2 adds a custom service worker (vite-plugin-pwa `injectManifest`), an outbox that syncs content-free time rules to the Worker, and the reminder permission flow.

**Tech Stack:** React 19, Vite 8, TypeScript, React Aria Components, Dexie 4 + `dexie-react-hooks`, vite-plugin-pwa 2 (Workbox), plain CSS on `frontend/src/styles/tokens.css`, Vitest 5 + Testing Library + `fake-indexeddb`, Playwright + axe. No new runtime dependencies except `workbox-precaching` in phase 2.

**Spec:** [docs/superpowers/specs/2026-12-11-frontend-m1-m2b-design.md](./superpowers/specs/2026-12-11-frontend-m1-m2b-design.md), plus [DESIGN.md](./DESIGN.md) §4 and §6.9, [BRAND.md](./BRAND.md), [design/GUIDELINES.md](./design/GUIDELINES.md) and [design/brand-kit.html](./design/brand-kit.html). Read all of them before any task.

## Global Constraints

- **Free and local.** No paid services, no analytics, no third-party requests. Med names never leave the phone; only `TimeRule[]` (no names) goes to the server.
- **No new runtime libraries** beyond what `frontend/package.json` has, plus `@tabs-meds/shared` (workspace) and, in phase 2, `workbox-precaching`. No router, state, date, chart, PDF or CSV library.
- **Look:** build to `brand-kit.html` / `GUIDELINES.md`. Accessibility wins any conflict. Status is always **color + icon + word**, in tinted chips, using the text-safe colors.
- **Text:** `rem` only, base 18px (1.125rem), body ≥ 16px, chips and tabs ≥ 15px, no light weights, no grey small text. Layouts must still work at 200% text.
- **Targets:** every interactive element ≥ 48×48 px. No gesture-only actions. **Undo instead of confirm dialogs** (Undo toast ~6 s; 10 s for Delete all data and Restore).
- **Status words:** Taken, Due now, Later, Missed, Skipped. **Later** before the slot, **Due now** up to 60 min after it, **Missed** after that if not logged.
- **Copy:** every user-visible string lives in `frontend/src/copy.ts`. Open copy (onboarding, permission, install guide, course end) is marked `// DRAFT`. Voice per BRAND.md; light Taglish only in friendly moments ("Ingat!"). No em dashes in copy.
- **Time:** dose times follow the device's current time zone (`Intl.DateTimeFormat().resolvedOptions().timeZone`). Time display follows the **Time format** setting (Device default / 12-hour / 24-hour).
- **Theme:** System / Light / Dark setting, applied as `data-theme` on `<html>`. Both themes AA.
- **No sound, ever.** In-app reminders vibrate where `navigator.vibrate` exists.
- **Clock:** UI reads time only through `useNow()` (Task 0), which ticks every 30 s and on `visibilitychange`. Domain functions take `now` as a parameter. Never call `Date.now()` inside domain code.
- **Ids:** `crypto.randomUUID()`. Times stored as unix ms numbers.
- **UI Definition of Done** (every task that adds or changes a screen or component):
  1. Before building, invoke the `no-ai-slop` skill and the `web-design-guidelines` skill and follow them inside the brand (the brand's teal, Atkinson Hyperlegible Next and the kit's layouts are fixed; the skills remove template tells, they don't restyle the brand).
  2. After building, run `web-design-guidelines` as a review on the changed files and fix every finding, or write in the commit message why one doesn't apply.
  3. A Playwright spec for the screen covers: axe (`wcag2a`, `wcag2aa`) with zero violations in light **and** dark; every button/link ≥ 48 px; with `html { font-size: 200% }` injected, the screen has no horizontal scroll and no clipped text.
  4. Ask: "Would a tired 60-year-old understand this screen in one second?" If not, simplify before committing.
- **Out of scope:** account offer, E2EE sync (M3), Android native (M2c), Filipino, tapering, deploying.

## Review Focus

1. **A snoozed dose must not turn Missed while snoozed.** A dose stays **Due now** until 60 min after its latest snooze time. Pinned in Task A3.
2. **Midnight:** a 23:30 dose logged at 00:10 belongs to yesterday's slot; today's list doesn't show it, and the missed screen's 24-hour window still covers it until logged. Pinned in Task A3 and E2.
3. **Two meds at the same minute:** one Next card listing both, one in-app banner, one push notification; Taken on the notification logs both. Pinned in Task E1 and H1.
4. **Double tap and Undo:** tapping Take twice creates one log; Undo removes exactly the log it created, even after navigating away. Pinned in Task C1.
5. **Reminders must never stop silently:** too many meds can't produce rules the server rejects (≤ 50 rules, ≤ 24 times each), and a 401/404 from the server turns reminders visibly **off** instead of failing quietly. Pinned in Task A1 and G1.

---

## How to run this plan with parallel agents

**Prerequisites (owner, once):** `gh auth login` done (it was, for M2a). Start the session inside `tabs-meds/`. To keep it running with the lid closed: `systemd-inhibit --what=sleep:idle:handle-lid-switch claude`.

```
Task 0 (lead) ─┬─ A: domain   A1 → A2 → A3 ─┐
               ├─ B: UI kit   B1 → B2       ├─┬─ D: Meds + add/edit   D1 → D2 ─┐
               └─ C: data     C1 → C2       ┘ ├─ E: Today + missed    E1 → E2 ─┼─ F2: History + export ─ P1 (lead) ─ G1 (outbox) ─┬─ G2: rules sync ─┐
                                              └─ F1: Settings                 ─┘                                               ├─ H: service worker ┼─ P2 (lead) → PR
                                                                                                                                └─ I: permission UI ─┘
```

- **Integration branch:** `m1-frontend` (already created from `main`, holds this plan). CI runs on every push to it.
- **Waves.** Wave 1: A, B, C in parallel. Wave 2 (after wave 1 merges): D, E, F1 in parallel. Wave 3: F2. Then P1. Phase 2: G1, then G2, H, I in parallel, then P2.
- **Worktrees** (one per track, created by the lead outside the sandbox):
  ```bash
  git worktree add .worktrees/track-a -b m1/track-a m1-frontend
  (cd .worktrees/track-a && npm install)
  ```
- **File ownership:** Task 0 creates every route and a placeholder screen file per route, so tracks only fill in their own files. A track never edits another track's files; it asks the lead.
- **Every task ends green:** `npm run lint && npm run typecheck && npm test` at the root, plus `npm run test:e2e` for UI tasks. Merge into `m1-frontend` after review, push, CI green.
- **Finish:** after P2, `gh pr create --base main --head m1-frontend`. The owner merges. Agents never merge into `main`.

---

## Task 0: Contract, shell and router (lead, on `m1-frontend`)

**Files:**
- Modify: `.github/workflows/ci.yml` (add `m1-frontend` to `push.branches`)
- Modify: `docs/DESIGN.md` §2 (M2a **Done**, M1 + M2b **In progress: see PLAN-frontend.md**)
- Modify: `frontend/package.json` (dependency `"@tabs-meds/shared": "*"`), `frontend/tsconfig.app.json` (`moduleResolution: bundler` if not set)
- Create: `shared/src/meds.ts` (moves `Schedule` here), export from `shared/src/index.ts`
- Modify: `frontend/src/domain/types.ts`, `frontend/src/db/db.ts`
- Create: `frontend/src/router.tsx`, `frontend/src/clock.ts`, `frontend/src/copy.ts`, `frontend/src/test/db.ts`
- Modify: `frontend/src/App.tsx`
- Create placeholder screens (each exports a component rendering its `<h1>`): `frontend/src/screens/{Today,Meds,MedForm,History,Report,Settings,Missed,Reminders}.tsx`
- Delete: `frontend/src/notify/notifier.ts` (replaced below)
- Create: `frontend/src/notify/notifier.ts` (new interface)
- Test: `frontend/src/router.test.tsx`, `frontend/src/clock.test.ts`, update `frontend/src/App.test.tsx`, update `frontend/e2e/smoke.spec.ts`

**Interfaces (produced, used by every track):**

`shared/src/meds.ts`:
```ts
import type { LocalDate, LocalTime } from './rules'
export type Schedule =
  | { kind: 'daily'; times: LocalTime[] }
  | { kind: 'weekdays'; days: number[]; times: LocalTime[] }        // 0 = Sunday
  | { kind: 'interval'; everyHours: number; startTime: LocalTime }  // integer 1–24, fixed daily slots
  | { kind: 'asNeeded' }
export interface MedSchedule { schedule: Schedule; startDate: LocalDate; endDate?: LocalDate } // endDate inclusive
```

`frontend/src/domain/types.ts`:
```ts
export type { LocalDate, LocalTime, Schedule, MedSchedule } from '@tabs-meds/shared'
export const UNITS = ['tablet','capsule','ml','drop','puff','injection','sachet','patch'] as const
export const SHAPES = ['round','oval','capsule','liquid','injection','inhaler','other'] as const
export const COLORS = ['white','yellow','orange','pink','red','blue','green','brown'] as const
export type Unit = (typeof UNITS)[number]; export type Shape = (typeof SHAPES)[number]; export type MedColor = (typeof COLORS)[number]

/** A stretch of time during which one schedule applied. Slots count only when from <= slotAt < (to ?? ∞). */
export interface SchedulePeriod extends MedSchedule { from: number; to?: number }
export interface Med {
  id: string; name: string; amount: number /* halves allowed */; unit: Unit
  note?: string                     // "after breakfast"
  look?: { shape: Shape; color: MedColor }
  periods: SchedulePeriod[]         // last one is current; never empty
  status: 'active' | 'finished'
  createdAt: number
}
export interface DoseLog {
  id: string; medId: string
  slotAt: number                    // scheduled instant; for as-needed, equals `at`
  action: 'taken' | 'skipped'
  at: number                        // when it was taken / logged
}
export interface Snooze { id: string /* also the server snoozeId */; medId: string; slotAt: number; fireAt: number }
export type DoseStatus = 'later' | 'due' | 'missed' | 'taken' | 'skipped'
export interface Dose { med: Med; slotAt: number; status: DoseStatus; log?: DoseLog; snoozedUntil?: number }

export interface Settings {
  theme: 'system' | 'light' | 'dark'
  timeFormat: 'device' | '12h' | '24h'
  missedReviewedUntil: number          // unix ms; missed doses at or before this are not shown on the missed screen
  remindersHiddenUntil: number         // "Reminders are off" line dismissed until
  device: { deviceId: string; token: string; vapidKey: string } | null   // phase 2
  rulesRevision: number                // phase 2
  lastTimeZone: string | null          // phase 2
}
export const DEFAULT_SETTINGS: Settings = { theme: 'system', timeFormat: 'device', missedReviewedUntil: 0,
  remindersHiddenUntil: 0, device: null, rulesRevision: 0, lastTimeZone: null }

export type OutboxItem =                                            // phase 2
  | { id?: number; kind: 'putRules'; createdAt: number; attempts: number; nextAttemptAt: number }
  | { id?: number; kind: 'createSnooze'; snoozeId: string; fireAt: number; createdAt: number; attempts: number; nextAttemptAt: number }
  | { id?: number; kind: 'deleteSnooze'; snoozeId: string; createdAt: number; attempts: number; nextAttemptAt: number }
  | { id?: number; kind: 'putSubscription'; createdAt: number; attempts: number; nextAttemptAt: number }
```

`frontend/src/db/db.ts`: `db.version(2).stores({ meds: 'id, status', doseLogs: 'id, &[medId+slotAt], medId, slotAt', snoozes: 'id, medId, fireAt', settings: 'key', outbox: '++id, kind, nextAttemptAt' })`. Nothing has shipped, so no data upgrade is needed. Tables typed with the types above; `settings` rows are `{ key: keyof Settings; value: unknown }`.

`frontend/src/router.tsx`:
```ts
export type Route =
  | { name: 'today' } | { name: 'meds' } | { name: 'medNew' } | { name: 'medEdit'; id: string }
  | { name: 'history' } | { name: 'report' } | { name: 'settings' } | { name: 'missed' } | { name: 'reminders' }
export function parsePath(pathname: string): Route       // unknown → { name: 'today' }; '/' → today
export function pathOf(route: Route): string             // '/today', '/meds/new', '/meds/<id>', '/history/report', ...
export function useRoute(): Route                        // re-renders on pushState/popstate
export function navigate(route: Route, opts?: { replace?: boolean }): void
export function Link(props: { to: Route; children: ReactNode; className?: string }): JSX.Element // real <a href>, intercepts plain left clicks
```

`frontend/src/clock.ts`: `export function useNow(): number` (ticks every 30 s and on `visibilitychange` to visible) and `export const deviceTimeZone = (): string`. Tests may override with `<NowProvider value={ms}>`.

`frontend/src/copy.ts`: `export const copy = { ... } as const` with the strings from GUIDELINES.md "Voice" and DESIGN.md §4 so far; tracks add keys under their own section (`copy.today`, `copy.meds`, `copy.history`, `copy.settings`, `copy.missed`, `copy.reminders`, `copy.common`).

`frontend/src/notify/notifier.ts` (closed-app reminder channel):
```ts
export type ReminderState = 'on' | 'off' | 'denied' | 'needsInstall' | 'unsupported'
export interface Notifier {
  state(): Promise<ReminderState>
  enable(): Promise<ReminderState>              // must be called from a user gesture
  syncSchedule(): Promise<void>                 // after any med or schedule change
  snooze(s: Snooze): Promise<void>
  cancelSnooze(id: string): Promise<void>
}
export const inAppNotifier: Notifier            // phase 1: state 'unsupported', the rest no-ops
export function useNotifier(): Notifier         // returns the active implementation (phase 2 swaps it)
```

`frontend/src/test/db.ts`: `resetDb()` (clear all tables), and factories `makeMed(overrides?)`, `makeLog(overrides?)` with sensible defaults (daily 08:00 from `2026-12-01`, `from: 0`).

`App.tsx`: renders the screen for `useRoute()`; the tab bar (Today · Meds · History · Settings, icon + word, `<Link>`s with `aria-current="page"`) shows on the four tab routes only. `index.css` keeps the existing tab bar styles.

- [ ] **Step 1: Write the failing tests.** `router.test.tsx`: `parsePath` / `pathOf` round-trip for every route; unknown path → today; `navigate` then `useRoute` re-renders; browser back (`history.back()` + `popstate`) returns to the previous route; `<Link>` renders an `href` and a plain click doesn't reload. `clock.test.ts`: `useNow` advances when fake timers pass 30 s. `App.test.tsx`: tab bar links go to `/meds` etc.; tab bar hidden on `/meds/new`. Update `e2e/smoke.spec.ts` to use links instead of buttons.
- [ ] **Step 2: Run and see them fail.** Run: `npm test -w frontend`. Expected: FAIL.
- [ ] **Step 3: Implement everything above.** Move `Schedule` out of the frontend into `shared/src/meds.ts`; re-export it.
- [ ] **Step 4: Run the whole suite.** Run: `npm run lint && npm run typecheck && npm test && npm run test:e2e`. Expected: all PASS.
- [ ] **Step 5: Commit and push.**
```bash
git switch m1-frontend   # already exists (created with this plan)
git add .github/workflows/ci.yml docs/DESIGN.md shared/src frontend package-lock.json
git commit -m "chore(frontend): domain contract, Dexie v2, router, clock and screen placeholders"
git push -u origin m1-frontend && gh run watch --exit-status
```

---

# Phase 1: M1 core loop

## Track A: domain logic

Run tests with `npm test -w shared` and `npm test -w frontend -- src/domain`.

### Task A1: Schedule → rules converter (`shared/`)

**Files:** Create `shared/src/convert.ts` (export from index). Test `shared/test/convert.test.ts`.

**Interfaces:**
- Consumes: `MedSchedule`, `TimeRule`, `LIMITS`, `validateRules`.
- Produces:
  ```ts
  export function scheduleToRule(s: MedSchedule): TimeRule | null   // null for asNeeded
  export function rulesFor(schedules: MedSchedule[]): TimeRule[]     // merged, always passes validateRules
  ```

- [ ] **Step 1: Write the failing tests**
```ts
const d = (times: string[], extra = {}) => ({ schedule: { kind: 'daily', times }, startDate: '2026-12-01', ...extra }) as const
it('daily, weekdays and interval map one to one; asNeeded is null', () => {
  expect(scheduleToRule(d(['08:00']))).toEqual({ kind: 'daily', times: ['08:00'], startDate: '2026-12-01' })
  expect(scheduleToRule({ schedule: { kind: 'asNeeded' }, startDate: '2026-12-01' })).toBeNull()
})
it('merges daily rules with the same dates into one with sorted unique times', () => {
  expect(rulesFor([d(['21:00', '08:00']), d(['08:00'])])).toEqual([{ kind: 'daily', times: ['08:00', '21:00'], startDate: '2026-12-01' }])
})
it('keeps rules with different end dates apart', () => {
  expect(rulesFor([d(['08:00']), d(['08:00'], { endDate: '2026-12-07' })])).toHaveLength(2)
})
it('60 meds with distinct courses still produce rules that validateRules accepts', () => {
  const many = Array.from({ length: 60 }, (_, i) => d([`${String(i % 24).padStart(2, '0')}:00`], { endDate: addDays('2026-12-10', i) }))
  expect(validateRules(rulesFor(many)).ok).toBe(true)
})
it('a merged daily rule with more than 24 times is split, never rejected', () => {
  const all = Array.from({ length: 30 }, (_, i) => d([`${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`]))
  expect(validateRules(rulesFor(all)).ok).toBe(true)
})
```
- [ ] **Step 2: Run and see them fail.** Run: `npm test -w shared -- test/convert.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Merge key: `kind + startDate + endDate (+ days for weekdays)`. Split merged rules into chunks of `LIMITS.maxTimesPerRule`. If more than `LIMITS.maxRules` remain, collapse further by widening: merge rules of the same kind ignoring `endDate` into one with the **latest** end date (an extra ping is better than none, the service worker shows "Time to check your meds." when nothing matches). Order: by startDate, then kind.
- [ ] **Step 4: Run and see them pass.** Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(shared): scheduleToRule and rulesFor within server limits"`

### Task A2: Formatting

**Files:** Create `frontend/src/domain/format.ts`. Test `frontend/src/domain/format.test.ts`.

**Interfaces:**
- Produces:
  ```ts
  export function formatAmount(amount: number, unit: Unit): string        // "1 tablet", "2 tablets", "½ tablet", "1½ tablets", "5 ml", "2 puffs"
  export function formatTime(ms: number, tz: string, pref: Settings['timeFormat']): string   // "8:00 AM" | "08:00"
  export function formatLocalTime(t: LocalTime, pref: Settings['timeFormat']): string        // for form fields and summaries
  export function formatDay(date: LocalDate, todayDate: LocalDate): string // "Today", "Yesterday", "Friday, 4 December"
  export function scheduleSummary(s: MedSchedule, pref: Settings['timeFormat']): string     // "Every day · 8:00 AM, 9:00 PM" / "Mon, Wed, Fri · 9:00 AM" / "Every 8 hours from 6:00 AM" / "As needed" / "... · until 7 Dec"
  export function lookLabel(look: Med['look'], unit: Unit): string | null // "White oval tablet"; null when no look
  ```
- [ ] **Step 1: Write the failing tests** with the exact strings above, plus: `ml`, `drop` → "3 drops", `injection` → "1 injection"; `formatTime(Date.UTC(2026,11,5,13,0), 'Asia/Manila', '12h')` → `"9:00 PM"`, `'24h'` → `"21:00"`; `'device'` uses `Intl` default for the locale.
- [ ] **Step 2: Run and see them fail.** Run: `npm test -w frontend -- src/domain/format.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** with `Intl.DateTimeFormat` (`hour12` from the preference, omitted for `'device'`). Cache formatters per (tz, pref).
- [ ] **Step 4: Run and see them pass.** Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(frontend): amount, time, day and schedule formatting"`

### Task A3: Dose engine

**Files:** Create `frontend/src/domain/doses.ts`. Test `frontend/src/domain/doses.test.ts`.

**Interfaces:**
- Consumes: `slotsOnDate`, `localToUtc`, `zonedParts`, `addDays`, `scheduleToRule` (shared, A1).
- Produces:
  ```ts
  export const DUE_WINDOW_MS = 60 * 60_000
  export function statusOf(slotAt: number, log: DoseLog | undefined, snoozedUntil: number | undefined, now: number): DoseStatus
  export function dosesOnDate(meds: Med[], logs: DoseLog[], snoozes: Snooze[], date: LocalDate, tz: string, now: number): Dose[]
    // scheduled doses only (no asNeeded), sorted by slotAt then med name
  export function todayDate(now: number, tz: string): LocalDate
  export function nextGroup(doses: Dose[]): { slotAt: number; doses: Dose[] } | null
    // earliest slot with a 'due' dose; else earliest 'later' slot; all doses of that slotAt that are due/later
  export function dayProgress(doses: Dose[]): { taken: number; total: number; allDone: boolean } // allDone: total>0 and every dose taken or skipped
  export function missedToReview(meds: Med[], logs: DoseLog[], snoozes: Snooze[], tz: string, now: number, reviewedUntil: number): Dose[]
    // status 'missed', slotAt >= now - 24h, slotAt > reviewedUntil, oldest first (looks at today and yesterday)
  export function lastDayOfCourse(med: Med, date: LocalDate): boolean
  ```
- [ ] **Step 1: Write the failing tests** (tz `Asia/Manila`, `at = (iso) => Date.parse(iso)`):
  - `statusOf`: before slot → later; slot + 59 min → due; slot + 61 min → missed; any log → its action.
  - **Snooze (Review Focus 1):** slot 08:00, snoozed until 09:30, now 10:00 → `due`; now 10:31 → `missed`.
  - Period bounds: a med created 2026-12-05 14:00 with daily 08:00 and 21:00 → on 2026-12-05 only the 21:00 dose; on 12-06 both.
  - Schedule edit: periods `[{08:00, from: 0, to: at('2026-12-05T10:00+08:00')}, {09:00 & 20:00, from: that}]` → on 12-05: 08:00 (from the old period) and 20:00; the new 09:00 is dropped (before `from`); a log at 08:00 still shows as taken.
  - A log whose slot is no longer in any period still appears on its day (logged doses never vanish).
  - Finished med (`to` set) → no doses after `to`.
  - Course `endDate` 2026-12-07 → none on 12-08; `lastDayOfCourse` true on 12-07.
  - `nextGroup`: two meds at 13:00 → one group with both (Review Focus 3); a due 08:00 beats a later 13:00.
  - `dayProgress` counts and `allDone`.
  - **Midnight (Review Focus 2):** 23:30 dose on 12-05 logged at 00:10 on 12-06 → `dosesOnDate('2026-12-06')` doesn't include it; `dosesOnDate('2026-12-05')` shows it taken. Unlogged, at 00:40 on 12-06 it's in `missedToReview`.
  - `missedToReview`: a miss 25 h ago is excluded; `reviewedUntil` excludes older ones; sorted oldest first.
- [ ] **Step 2: Run and see them fail.** Run: `npm test -w frontend -- src/domain/doses.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** For each med and each period overlapping the date: `slotsOnDate(scheduleToRule(period), date)` → `localToUtc` → keep `from <= slotAt < to`. Then add logged doses not already present. Snooze for a dose = the latest `fireAt` among its snoozes.
- [ ] **Step 4: Run and see them pass.** Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(frontend): dose engine with periods, snooze-aware status and missed review"`

## Track B: UI kit

Components in `frontend/src/ui/`, each with a `*.test.tsx`, one CSS file `frontend/src/ui/ui.css` on top of `tokens.css`. Follow the **UI Definition of Done** (Global Constraints). Add a dev-only page `/__kit` (only when `import.meta.env.DEV`) rendering every component in both themes, so the Playwright spec and the skills' reviews have something to look at.

### Task B1: Base components and theme

**Files:** Create `frontend/src/ui/{Button,StatusChip,MedIcon,Page,Sheet}.tsx`, `frontend/src/ui/theme.ts`, `frontend/src/ui/ui.css`, `frontend/src/screens/Kit.tsx`, `frontend/e2e/kit.spec.ts`. Modify `frontend/src/styles/tokens.css` (dark tokens for cells marked "—" in GUIDELINES.md, AA checked).

**Interfaces:**
- Produces:
  ```ts
  export function Button(p: { variant: 'primary' | 'secondary' | 'quiet'; size?: 'large' | 'normal'; onPress: () => void; children: ReactNode; isDisabled?: boolean }): JSX.Element // React Aria Button
  export function StatusChip(p: { status: DoseStatus; time?: string }): JSX.Element   // icon + word (+ " 8:02" for taken)
  export function MedIcon(p: { look?: Med['look']; label: string | null; size?: number }): JSX.Element // SVG per shape, color fill; role="img" + aria-label when label, else aria-hidden
  export function Page(p: { title: string; eyebrow?: string; back?: Route; children: ReactNode }): JSX.Element // h1, optional back link, safe-area padding
  export function Sheet(p: { isOpen: boolean; onClose: () => void; title: string; children: ReactNode }): JSX.Element // React Aria Modal, bottom sheet, focus trapped, Esc closes
  export function applyTheme(t: Settings['theme']): void   // sets/removes html[data-theme]; 'system' follows prefers-color-scheme
  ```
- [ ] **Step 1: Write the failing tests.** `StatusChip` renders the word for every status and `Taken 8:02`; `MedIcon` exposes `role img` named "White oval tablet" when labelled and is hidden otherwise; `Button` fires `onPress` on keyboard Enter; `Sheet` closes on Esc and returns focus; `applyTheme('dark')` sets `data-theme="dark"`. `e2e/kit.spec.ts` on `/__kit`: UI DoD checks 3 (axe light + dark, 48 px, 200% text).
- [ ] **Step 2: Run and see them fail.** Run: `npm test -w frontend -- src/ui && npm run test:e2e -w frontend -- kit.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** to the kit: 16 px card radius, pill chips, Label 18/700 on buttons, large primary button full width. Status icons: ✓ taken, clock later, dot/bell due, ! missed, dash skipped (inline SVG, `aria-hidden`; the word carries meaning).
- [ ] **Step 4: Run and see them pass**, then UI DoD steps 2 and 4.
- [ ] **Step 5: Commit** — `git commit -m "feat(frontend): base UI kit, status chips, med icons, theme"`

### Task B2: Toast with Undo and the in-app banner

**Files:** Create `frontend/src/ui/Toast.tsx`, `frontend/src/ui/Banner.tsx`. Test `frontend/src/ui/Toast.test.tsx`, `Banner.test.tsx`.

**Interfaces:**
- Produces:
  ```ts
  export function ToastProvider(p: { children: ReactNode }): JSX.Element   // mounted once in App
  export function useToast(): (t: { message: string; undo?: () => void | Promise<void>; durationMs?: number /* default 6000 */ }) => void
  export function Banner(p: { title: string; body?: string; actions: { label: string; onPress: () => void; variant?: 'primary' | 'secondary' }[]; onDismiss?: () => void }): JSX.Element
  ```
- [ ] **Step 1: Write the failing tests.** Toast text is announced (`role="status"`, `aria-live="polite"`); Undo calls `undo` once and closes; a new toast replaces the old one; it auto-closes after `durationMs`; timer pauses while focused or hovered (so a slow user can reach Undo). Banner renders title and actions as buttons; `role="alert"` is **not** used (calm, polite).
- [ ] **Step 2: Run and see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement.** Toast sits above the tab bar, never covers the primary button of the Next card.
- [ ] **Step 4: Run and see them pass**, add both to `/__kit`, UI DoD.
- [ ] **Step 5: Commit** — `git commit -m "feat(frontend): undo toast and in-app reminder banner"`

## Track C: data layer (`frontend/src/data/`)

Pure Dexie functions, no React except the `use*` hooks (via `useLiveQuery`). These are also imported by the service worker in phase 2, so no DOM APIs outside hooks. Tests use `fake-indexeddb` and `resetDb()`.

### Task C1: Meds, logs, snoozes

**Files:** Create `frontend/src/data/{meds,logs,snoozes}.ts`. Test `frontend/src/data/{meds,logs,snoozes}.test.ts`.

**Interfaces:**
- Produces:
  ```ts
  // meds.ts
  export type MedInput = Pick<Med, 'name' | 'amount' | 'unit' | 'note' | 'look'> & MedSchedule
  export async function addMed(input: MedInput, now: number): Promise<Med>          // one period { from: now }
  export async function updateMed(id: string, input: MedInput, now: number): Promise<void>
    // schedule/startDate/endDate changed → close current period at now, open a new one from now; otherwise edit fields in place
  export async function finishMed(id: string, now: number): Promise<void>            // close period, status 'finished', delete its snoozes
  export async function restartMed(id: string, now: number): Promise<void>           // new period from now copying the last schedule, startDate = today, no endDate; status 'active'
  export async function deleteMed(id: string): Promise<() => Promise<void>>          // deletes med, logs, snoozes; returns undo
  export async function finishEndedCourses(now: number, tz: string): Promise<string[]> // meds whose current endDate < today → finished; returns names
  export function useMeds(): Med[] | undefined
  // logs.ts
  export async function logDose(medId: string, slotAt: number, action: 'taken' | 'skipped', at: number): Promise<{ undo: () => Promise<void>; cancelled: Snooze[] }>
    // upsert on [medId+slotAt] and delete that dose's snoozes (returned as `cancelled` so callers tell the notifier);
    // undo restores exactly the previous state (no log or the earlier log, and the snoozes)
  export async function logAsNeeded(medId: string, at: number): Promise<() => Promise<void>>
  export async function clearLog(medId: string, slotAt: number): Promise<() => Promise<void>>
  export function useLogsBetween(fromMs: number, toMs: number): DoseLog[] | undefined
  // snoozes.ts
  export const SNOOZE_MS = 10 * 60_000
  export async function snoozeDose(medId: string, slotAt: number, now: number): Promise<Snooze>  // fireAt = now + SNOOZE_MS
  export async function snoozesFor(medId: string, slotAt: number): Promise<Snooze[]>
  export function useSnoozes(): Snooze[] | undefined
  ```
- [ ] **Step 1: Write the failing tests.** Period handling of `updateMed` (name-only edit keeps one period; time edit makes two); `finishMed` + `restartMed`; `deleteMed` then undo restores med, logs and snoozes exactly; `finishEndedCourses`. **Review Focus 4:** `logDose` twice for the same slot → one row; undo after the second call restores the first log, undo after the first call removes it; `logDose` deletes that dose's snoozes and returns them in `cancelled`; its undo brings them back. `logAsNeeded` uses `slotAt = at`.
- [ ] **Step 2: Run and see them fail.** Run: `npm test -w frontend -- src/data`. Expected: FAIL.
- [ ] **Step 3: Implement** with Dexie transactions (`db.transaction('rw', ...)`) so each call is atomic.
- [ ] **Step 4: Run and see them pass.** Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(frontend): meds, dose logs and snoozes with exact undo"`

### Task C2: Settings, backup and wipe

**Files:** Create `frontend/src/data/{settings,backup}.ts`. Test `frontend/src/data/{settings,backup}.test.ts`.

**Interfaces:**
- Produces:
  ```ts
  // settings.ts
  export async function getSetting<K extends keyof Settings>(k: K): Promise<Settings[K]>     // DEFAULT_SETTINGS when unset
  export async function setSetting<K extends keyof Settings>(k: K, v: Settings[K]): Promise<void>
  export function useSetting<K extends keyof Settings>(k: K): Settings[K]                   // default while loading
  // backup.ts
  export interface BackupFile { app: 'tabs-meds'; version: 1; exportedAt: number; meds: Med[]; doseLogs: DoseLog[]; snoozes: Snooze[]; settings: Pick<Settings, 'theme' | 'timeFormat'> }
  export async function makeBackup(now: number): Promise<BackupFile>
  export function parseBackup(text: string): { ok: true; backup: BackupFile; summary: { meds: number; logs: number; exportedAt: number } } | { ok: false; reason: 'not_json' | 'not_tabs' | 'newer_version' | 'invalid' }
  export async function replaceAllData(b: BackupFile | null): Promise<() => Promise<void>>   // null = wipe; returns undo (in-memory snapshot)
  ```
  The backup never includes `device`, `rulesRevision` or the outbox (those belong to this phone's server registration).
- [ ] **Step 1: Write the failing tests.** Settings default and round-trip. Backup round-trip: `parseBackup(JSON.stringify(await makeBackup(now)))` is ok and `replaceAllData` reproduces identical tables. **Review Focus (restore):** invalid JSON, another app's JSON, `version: 2`, and a med missing `periods` each return `ok: false` with the right reason and change nothing. Wipe then undo restores everything.
- [ ] **Step 2: Run and see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement.** Validate by hand (types and enums of every field), no schema library.
- [ ] **Step 4: Run and see them pass.** Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(frontend): typed settings, backup file and wipe with undo"`

---

## Wave 2 (after A, B and C are merged)

### Task D1: Add a med (3 steps) — this is onboarding

**Files:** Modify `frontend/src/screens/MedForm.tsx`. Create `frontend/src/features/medform/{NameStep,ScheduleStep,LookStep,TimesField}.tsx`, `frontend/src/features/medform/validate.ts`. Test `frontend/src/features/medform/*.test.tsx`, `frontend/e2e/add-med.spec.ts`.

**Interfaces:**
- Consumes: `addMed`, `MedInput` (C1), `scheduleSummary`, `formatAmount`, `lookLabel` (A2), UI kit (B).
- Produces: `export function validateMedInput(i: Partial<MedInput>): { ok: true; input: MedInput } | { ok: false; errors: Partial<Record<keyof MedInput | 'times', string>> }`

Behaviour:
- **Step 1 of 3, "What do you take?"**: name (required, autofocus), amount (stepper in halves, default 1, min ½), unit (the 8 units as large choices, default tablet). Live preview line: "1 tablet".
- **Step 2 of 3, "When?"**: four choices: **Every day** / **Some days** (weekday toggles, Mon first in the UI, stored 0 = Sunday) / **Every few hours** (1–24, start time) / **As needed**. Times list with **Add a time** (React Aria `TimeField`, default next round hour), remove per time, sorted on blur. Optional "When do you take it?" note field ("after breakfast"). Optional **Stop on a date** toggle → end date (≥ start). Start date defaults to today and is hidden behind "Starts today · Change".
- **Step 3 of 3, "How does it look?"**: 7 shapes × 8 colors as labelled swatches ("White"), preview `MedIcon` with its label; **Skip** and **Save**.
- Save → `addMed` → `notifier.syncSchedule()` → toast "Metformin added." → `navigate(today)` (phase 2 Task I inserts the reminder screen here for the first med).
- Back moves one step and keeps entries. Errors appear next to the field in words, on Next, never as a dialog.
- [ ] **Step 1: Write the failing tests.** `validateMedInput`: empty name, no times for daily, `everyHours` 0 and 2.5, end before start, weekdays empty → errors; valid input → ok. Component: complete the 3 steps with keyboard only and get the expected `addMed` call; Skip on step 3 saves with no look. e2e `add-med.spec.ts`: from the empty Today, "Add your first med" → 3 steps → Today shows the dose; UI DoD 3 on each step.
- [ ] **Step 2: Run and see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement**, following the UI DoD.
- [ ] **Step 4: Run and see them pass.** Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(frontend): add a med in three steps"`

### Task D2: Meds screen and editing

**Files:** Modify `frontend/src/screens/Meds.tsx`, `frontend/src/screens/MedForm.tsx` (edit mode). Test `frontend/src/screens/Meds.test.tsx`, `frontend/e2e/meds.spec.ts`.

**Interfaces:** Consumes `useMeds`, `updateMed`, `finishMed`, `restartMed`, `deleteMed` (C1), `scheduleSummary` (A2).

Behaviour:
- Sections **Active**, **As needed**, **Finished** (headings hidden when empty). Row: `MedIcon`, name, amount, `scheduleSummary`; whole row links to edit. **Add a med** button at the top. Empty state: "No meds yet. Add your first one, it takes a minute." + button.
- Edit (`/meds/:id`) is one page with the three sections of the add flow, **Save** at the bottom. Saving a schedule change shows "New times start now. Earlier doses stay as they were." (DRAFT) in the toast.
- **Finish** (active meds, secondary button): finishes with toast + Undo. Finished rows show **Restart** (one tap, toast + Undo).
- **Delete** at the very bottom of the edit page, quiet destructive style: deletes, navigates to Meds, toast "Metformin deleted, with its history." + Undo (`deleteMed`'s undo).
- Every change calls `notifier.syncSchedule()`.
- [ ] **Step 1: Write the failing tests.** Sections and empty state; edit name keeps history; Finish → appears under Finished → Restart → back in Active; Delete + Undo restores med and its logs. e2e with UI DoD.
- [ ] **Step 2: Run and see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement**, UI DoD.
- [ ] **Step 4: Run and see them pass.** Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(frontend): meds list, edit, finish, restart and delete with undo"`

### Task E1: Today

**Files:** Modify `frontend/src/screens/Today.tsx`. Create `frontend/src/features/doses/{NextCard,DoseRow,LogSheet,AsNeeded,InAppReminder}.tsx`. Test `frontend/src/features/doses/*.test.tsx`, `frontend/e2e/today.spec.ts`.

**Interfaces:**
- Consumes: dose engine (A3), formatting (A2), `logDose`, `clearLog`, `logAsNeeded`, `snoozeDose`, `finishMed`, `useSetting` (C), UI kit (B), `useNotifier` (Task 0).
- Notifier calls (no-ops in phase 1, live in phase 2): after `snoozeDose` → `notifier.snooze(s)`; after `logDose` → `notifier.cancelSnooze(id)` for each `cancelled`. The missed screen (E2) does the same.
- Produces (reused by History F2): `DoseRow(p: { dose: Dose; tz: string; onPress: () => void })` and `LogSheet(p: { dose: Dose | null; onClose: () => void })`.

Behaviour, top to bottom (DESIGN.md §4 and the kit):
1. Eyebrow date ("Saturday, 5 December"), `<h1>Today</h1>`, "2 of 4 taken" with a progress bar (`role="progressbar"`, label in words).
2. **Next card** from `nextGroup`: "Next · 1:00 PM" + note, each med with `MedIcon`, name, amount. One med: big **Take**; **Snooze 10 min** only when the group is due. Several meds: a **Take** per med plus **Take all**. No Skip on the card.
3. "All doses today": `DoseRow`s (icon, name, amount · time, `StatusChip`). Tapping a row opens `LogSheet`: **Taken** with a time field (default now; for a missed dose the real time), **Skipped**, and **Clear** when logged. Each action closes the sheet and toasts with Undo.
4. **As needed** section (only if any): each med with **Log a dose** and "Last taken 2:15 PM". Never counted, never missed.
5. When `dayProgress.allDone`: "All done for today." / "Ingat!" (Display style) instead of the Next card.
6. Course: on the last day, a quiet line "Last day of Amoxicillin." When its last dose of that day is logged: `finishMed`, toast "That was the last Amoxicillin. Well done." (DRAFT). On app start `finishEndedCourses`.
7. No meds at all: "No meds yet. Add your first one, it takes a minute." + **Add your first med** → `/meds/new`.
8. Toasts: "Got it. Logged at 9:01 PM." + Undo; snooze: "Snoozed until 9:11 PM." + Undo.
- **InAppReminder** (mounted in App, all routes except the med form and the missed screen): when a dose becomes due or a snooze fires while the page is visible, show one `Banner` for the whole slot group, "Time for Metformin, 1 tablet." (several: "Time for your 1:00 PM meds"), actions **Take** / **Snooze 10 min**, and `navigator.vibrate?.(200)`. Each (slot group, trigger) shows once. No sound.
- [ ] **Step 1: Write the failing tests** (`NowProvider`, factories). Next card for due vs later; two meds same slot → one card, **Take all** logs both (Review Focus 3); Snooze → row stays Due now 70 min later (Review Focus 1); row → LogSheet → Taken at 9:15 → chip "Taken 9:15"; Undo; all done copy; as needed "Last taken"; last-day line and auto-finish; banner appears once when the clock crosses the slot and once more when the snooze fires; banner hidden on `/meds/new`. e2e `today.spec.ts`: seeded day, take via card, undo, UI DoD in light and dark.
- [ ] **Step 2: Run and see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement**, UI DoD. The Take button must respond instantly (optimistic via `useLiveQuery`, no spinners).
- [ ] **Step 4: Run and see them pass.** Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(frontend): Today with next card, log sheet, as needed and in-app reminders"`

### Task E2: Missed-dose screen

**Files:** Modify `frontend/src/screens/Missed.tsx`, `frontend/src/App.tsx` (the redirect). Test `frontend/src/screens/Missed.test.tsx`, `frontend/e2e/missed.spec.ts`.

**Interfaces:** Consumes `missedToReview` (A3), `logDose`, `setSetting('missedReviewedUntil')` (C).

Behaviour (kit "Missed dose"):
- **When it shows:** on app start and when the page becomes visible after being hidden, if `missedToReview(...)` is non-empty and the current route is Today. Never in the middle of another screen. Also opened by `/missed` (phase 2 notification tap).
- One dose at a time, oldest first: chip "! Missed", "You missed your 8 AM dose." (32/800), "Take it now or skip it?", med line with icon, amount and note, "Not sure what to do? Ask your pharmacist or doctor.", **Take it now** (logs taken at now), **Skip this dose**, and a quiet **Review later** that sets `missedReviewedUntil = now` and returns to Today. When several: "1 of 3" above the heading. After the last one: back to Today with a toast.
- Back link "← Today" behaves like Review later.
- [ ] **Step 1: Write the failing tests.** 3 misses shown one at a time, oldest first; Take it now logs with `at = now`; Review later hides all three and they don't come back on the next visibility change, but a new miss later does; a miss 25 h old never shows here but is Missed in `dosesOnDate`; the midnight case from A3 shows after midnight (Review Focus 2); not shown while on `/meds/new`. e2e with UI DoD.
- [ ] **Step 2: Run and see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement**, UI DoD.
- [ ] **Step 4: Run and see them pass.** Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(frontend): missed-dose screen limited to the last 24 hours"`

### Task F1: Settings

**Files:** Modify `frontend/src/screens/Settings.tsx`. Create `frontend/src/config.ts` (`export const DONATE_URL = ''`, `export const SOURCE_URL = 'https://github.com/takezo06/tabs-meds'`). Test `frontend/src/screens/Settings.test.tsx`, `frontend/e2e/settings.spec.ts`.

**Interfaces:** Consumes `useSetting`, `setSetting`, `makeBackup`, `parseBackup`, `replaceAllData` (C2), `applyTheme` (B1), `useNotifier` (Task 0).

Sections, in this order:
1. **Reminders**: shows the notifier state in words. Phase 1 (`unsupported`): "Reminders while the app is open." Task I fills in the other states.
2. **Display**: Theme (System / Light / Dark), Time format (Device default / 12-hour / 24-hour, with a live example "8:00 PM" / "20:00"). React Aria `RadioGroup`s. Applied immediately.
3. **Your data**: **Save a backup file** (downloads `tabs-meds-backup-YYYY-MM-DD.json`), **Restore from file** (file input `.json` → `parseBackup` → on ok `replaceAllData` + toast "Restored 4 meds and 120 doses from 9 Dec." + Undo 10 s; on error a plain message by reason, nothing changed), **Delete all data** (`replaceAllData(null)`, toast + Undo 10 s). Restore, Delete all and their Undos call `notifier.syncSchedule()`. A line: "Your meds stay on this phone. Save a backup file now and then." (DRAFT)
4. **About**: version, "Free and open source" → `SOURCE_URL`, **Donate** row only when `DONATE_URL` is non-empty, privacy line "No account. No ads. Your meds never leave this phone readable."
- [ ] **Step 1: Write the failing tests.** Theme change sets `data-theme`; time format change re-renders a sample time; backup download produces a parsable file; restore of a bad file shows the reason and leaves data; restore + Undo; Delete all + Undo; Donate hidden with empty `DONATE_URL`. e2e with UI DoD.
- [ ] **Step 2: Run and see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement**, UI DoD. App applies the stored theme on start (in `main.tsx`, before first paint, to avoid a flash).
- [ ] **Step 4: Run and see them pass.** Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(frontend): settings for theme, time format, backup, restore and delete"`

## Wave 3

### Task F2: History and export

**Files:** Modify `frontend/src/screens/History.tsx`, `frontend/src/screens/Report.tsx`. Create `frontend/src/domain/export.ts`, `frontend/src/styles/print.css`. Test `frontend/src/domain/export.test.ts`, `frontend/src/screens/History.test.tsx`, `frontend/e2e/history.spec.ts`.

**Interfaces:**
- Consumes: `dosesOnDate`, `DoseRow`, `LogSheet` (E1), formatting (A2).
- Produces:
  ```ts
  export type ExportRange = 7 | 30 | 'all'
  export function historyRows(meds: Med[], logs: DoseLog[], tz: string, now: number, range: ExportRange): { date: LocalDate; dose: Dose }[] // newest day first; includes as-needed logs
  export function toCsv(rows: ReturnType<typeof historyRows>, tz: string, pref: Settings['timeFormat']): string
    // header: Date,Scheduled time,Med,Amount,Status,Taken at  — RFC 4180 quoting, CRLF, UTF-8 BOM so Excel opens it
  ```
- History: past days newest first (today excluded, it's on Today), each with "Friday, 4 December" and "3 of 4 taken", rows as on Today; tap a row → `LogSheet` (log late with the real time). First 14 days, then **Show earlier**. **Export** button at the top → sheet: range (Last 7 days / Last 30 days / Everything) and **Printable report** (→ `/history/report?range=`) or **CSV file** (download `tabs-meds-history-YYYY-MM-DD.csv`).
- Report page (reads `range` from `location.search`; `parsePath` ignores the query): title "Tabs Meds report", the date range, then the day-by-day table (each day with "3 of 4 taken"). **Print or save as PDF** button calls `window.print()`; `print.css` hides the button and tab bar, uses black on white, no page breaks inside a day.
- [ ] **Step 1: Write the failing tests.** `toCsv` quotes a med named `Vitamin "D", 1000 IU`, has the BOM and CRLF; `historyRows` includes as-needed logs and missed doses, respects range. History: log a past missed dose late. e2e: History UI DoD; report page has the print button and a table; CSV download event fires.
- [ ] **Step 2: Run and see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement**, UI DoD.
- [ ] **Step 4: Run and see them pass.** Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(frontend): history, late logging, printable report and CSV"`

### Task P1: Phase 1 check (lead)

**Files:** Create `frontend/e2e/journey.spec.ts`.

- [ ] **Step 1: Write `journey.spec.ts`**, with the clock controlled by `page.clock`: fresh app → add Metformin (daily 08:00, 21:00) and Amoxicillin (8 h from 06:00, 3-day course) → at 08:00 the banner shows once for both → Take all → Undo → Take → reload offline (`context.setOffline(true)`) still shows the logs → jump to next day 10:00 → missed screen → Review later → History shows yesterday → export CSV → Settings dark theme → axe on every screen.
- [ ] **Step 2: Run it.** Run: `npm run test:e2e -w frontend`. Expected: PASS. Fix any wiring gaps in the owning track's files.
- [ ] **Step 3: Design review.** Invoke `no-ai-slop` and `web-design-guidelines` over all of `frontend/src`, fix findings. Take Playwright screenshots of every screen at 390×844, light and dark, and compare side by side with `docs/design/brand-kit.html`.
- [ ] **Step 4: Hands-on pass in Chrome** (Claude in Chrome, `npm run build && npm run preview`): add a med, take a dose, undo, snooze, missed screen, export, dark theme, phone-sized window. Report what felt slow, unclear or ugly, and fix it.
- [ ] **Step 5: Commit and push** — `git commit -m "test(frontend): phase 1 journey; design review fixes"`; CI green.

---

# Phase 2: M2b push client

### Task G1: API client and outbox

**Files:** Create `frontend/src/sync/{api,outbox}.ts`, `frontend/.env.example` (`VITE_API_BASE=http://localhost:8787`). Test `frontend/src/sync/{api,outbox}.test.ts`.

**Interfaces:**
- Consumes: API types from `@tabs-meds/shared`, `rulesFor` (A1), `getSetting`/`setSetting` (C2).
- Produces:
  ```ts
  // api.ts
  export type FetchFn = (input: string, init: RequestInit) => Promise<Response>
  export type ApiResult<T> = { ok: true; data: T } | { ok: false; kind: 'network' | 'retry' | 'gone' | 'rejected'; status?: number }
    // network: fetch threw; retry: 429/5xx; gone: 401/404; rejected: other 4xx
  export function apiBase(): string     // import.meta.env.VITE_API_BASE
  export async function getVapidKey(f?: FetchFn): Promise<ApiResult<VapidKeyResponse>>
  export async function registerDevice(body: RegisterRequest, f?: FetchFn): Promise<ApiResult<RegisterResponse>>
  export async function putRules(dev: NonNullable<Settings['device']>, body: PutRulesRequest, f?: FetchFn): Promise<ApiResult<PutRulesResponse>>
  export async function putSubscription(dev, body: PutSubscriptionRequest, f?): Promise<ApiResult<null>>
  export async function createSnooze(dev, body: CreateSnoozeRequest, f?): Promise<ApiResult<null>>
  export async function deleteSnooze(dev, snoozeId: string, f?): Promise<ApiResult<null>>
  // outbox.ts
  export async function enqueue(item: Omit<OutboxItem, 'id' | 'createdAt' | 'attempts' | 'nextAttemptAt'>, now: number): Promise<void>
    // no-op when no device; a new putRules or putSubscription replaces any pending one of the same kind; deleteSnooze removes a pending createSnooze with the same id instead of queuing
  export async function flushOutbox(now: number, f?: FetchFn): Promise<{ sent: number; left: number }>
  export function startOutboxTriggers(): () => void   // flush on start, 'online', visibility visible, and after enqueue
  ```
- putRules payload is built **at flush time** from the current meds: `rulesFor(active meds' current periods)`, `timeZone: deviceTimeZone()`, `revision = max(Date.now(), rulesRevision + 1)` stored back after success. putSubscription reads the current `pushManager` subscription at flush time.
- Results: ok → delete the item. `rejected` → delete it (log the kind only). `network`/`retry` → `attempts++`, `nextAttemptAt = now + min(30 s × 2^attempts, 1 h)`. `gone` → clear `device` and the whole outbox (reminders become visibly **off**, Task I shows the line). Items are sent in id order; stop the flush at the first network failure.
- [ ] **Step 1: Write the failing tests** with a recording `FetchFn`: Bearer header and URLs match the backend (`/v1/devices/:id/rules` etc.); coalescing of putRules; createSnooze + deleteSnooze for the same id cancel out; backoff schedule; **Review Focus 5:** 404 → `device` null, outbox empty; 400 → item dropped, next item still sent; a createSnooze whose `fireAt` is under 60 s away at flush time is dropped without a request.
- [ ] **Step 2: Run and see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement.** Never log endpoints, tokens or med data.
- [ ] **Step 4: Run and see them pass.** Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(frontend): API client and outbox with coalescing and backoff"`

### Task G2: Web push notifier and rules sync

**Files:** Create `frontend/src/notify/webPush.ts`. Modify `frontend/src/notify/notifier.ts` (`useNotifier` returns `webPushNotifier` when `'PushManager' in window`), `frontend/src/main.tsx` (time zone check, outbox triggers). Test `frontend/src/notify/webPush.test.ts`.

**Interfaces:**
- Produces `webPushNotifier: Notifier`:
  - `state()`: iPhone/iPad not standalone → `needsInstall`; no `PushManager` → `unsupported`; `Notification.permission === 'denied'` → `denied`; device stored and a live subscription → `on`; else `off`.
  - `enable()`: `Notification.requestPermission()` → `getVapidKey` → `pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })` → `registerDevice({ subscription, timeZone })` → store `device` (with `vapidKey`) → `enqueue putRules` → flush. Offline or server error → returns `off` and the caller shows "Couldn't reach Tabs. Check your connection and try again." (DRAFT).
  - `syncSchedule()` → `enqueue({ kind: 'putRules' })`. `snooze(s)` → `enqueue createSnooze`. `cancelSnooze(id)` → `enqueue deleteSnooze`.
- Callers already call `notifier.snooze` / `cancelSnooze` / `syncSchedule` since phase 1 (D, E, F1); this task only supplies the real implementation.
- Time zone: on start and on visibility, if `deviceTimeZone() !== lastTimeZone` → store it and `syncSchedule()`.
- [ ] **Step 1: Write the failing tests** with stubbed `Notification`, `navigator.serviceWorker`, `PushManager` and a recording `FetchFn`: each `state()` branch; `enable()` happy path stores device and queues putRules; enable offline returns `off` and stores nothing; snoozing a dose queues createSnooze; logging it queues deleteSnooze; a time zone change queues putRules.
- [ ] **Step 2: Run and see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run and see them pass.** Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(frontend): web push notifier, rules sync and time zone changes"`

### Task H1: Service worker

**Files:** Create `frontend/src/sw.ts`, `frontend/src/push/reminder.ts`. Modify `frontend/vite.config.ts` (`strategies: 'injectManifest'`, `srcDir: 'src'`, `filename: 'sw.ts'`), `frontend/package.json` (devDependency `workbox-precaching`). Test `frontend/src/push/reminder.test.ts`, `frontend/e2e/sw.spec.ts`.

**Interfaces:**
- Consumes: dose engine (A3), formatting (A2), `logDose`, `snoozeDose` (C1), `enqueue`, `flushOutbox` (G1).
- Produces:
  ```ts
  export interface ReminderNote { title: string; body: string; tag: 'tabs-dose'; doses: { medId: string; slotAt: number }[]; url: '/today' | '/missed'; actions: boolean }
  export async function buildReminder(now: number, tz: string, pref: Settings['timeFormat']): Promise<ReminderNote>
  ```
- `buildReminder`: doses with status due/later whose `slotAt` or snooze `fireAt` is within ±2 min of `now`, not logged. One: title "Time for Metformin, 1 tablet.", body = note. Several: "Time for your 8:00 AM meds", body "Metformin 1 tablet · Vitamin D 1 capsule". None: "Time to check your meds." with `doses: []`, `actions: false`. `url`: `/missed` when `missedToReview` is non-empty, else `/today`.
- `sw.ts`: `precacheAndRoute(self.__WB_MANIFEST)`; `push` → `showNotification(title, { body, tag, renotify: true, icon, badge, data, actions: actions ? [{ action: 'taken', title: 'Taken' }, { action: 'snooze', title: 'Snooze 10 min' }] : [] })`. Browsers that don't support actions (iPhone) ignore them. `notificationclick`: `taken` → `logDose` each dose at now, `enqueue deleteSnooze` for each `cancelled`, then `flushOutbox`; `snooze` → `snoozeDose` + `enqueue createSnooze` each + flush; plain click → focus an open client and navigate it to `data.url`, or `openWindow(data.url)`. `pushsubscriptionchange` → resubscribe with the stored `vapidKey` if `newSubscription` is null, `enqueue putSubscription`, flush. Always `event.waitUntil(...)`.
- [ ] **Step 1: Write the failing tests** (`fake-indexeddb`, factories): one dose, two doses at the same minute (Review Focus 3), a snoozed dose firing, a dose logged in the app already → "Time to check your meds.", a dose 5 min off → not matched; url `/missed` when a miss is pending. `sw.spec.ts` (Chromium): the built SW registers, the app works offline after first load, and `context.serviceWorkers()[0].evaluate` dispatching a synthetic `notificationclick` with action `taken` logs the doses (visible on Today).
- [ ] **Step 2: Run and see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run and see them pass.** Expected: PASS; `npm run build` still produces the manifest and precache.
- [ ] **Step 5: Commit** — `git commit -m "feat(frontend): service worker reminders with taken and snooze actions"`

### Task I1: Turning reminders on, and showing when they're off

**Files:** Modify `frontend/src/screens/Reminders.tsx`, `frontend/src/screens/MedForm.tsx` (after the first save), `frontend/src/screens/Today.tsx` (the off line), `frontend/src/screens/Settings.tsx` (Reminders section). Create `frontend/src/features/reminders/InstallGuide.tsx`. Test `frontend/src/screens/Reminders.test.tsx`, `frontend/e2e/reminders.spec.ts`.

**Interfaces:** Consumes `useNotifier`, `ReminderState` (Task 0 / G2), settings (C2).

Behaviour:
- **After the first med is saved** (no other meds existed) and `state()` is `off` or `needsInstall` → `/reminders` instead of Today.
- **`/reminders`**, state `off`: "Want a reminder at 8:00 AM for Metformin?" (first upcoming slot of that med) with **Turn on reminders** (calls `enable()` inside the click) and **Not now** (→ Today). Success → toast "Reminders are on." → Today. Denied → "Reminders are blocked in your browser settings." with short steps for Chrome Android, then **Continue**. State `needsInstall` (iPhone in Safari): `InstallGuide` first: 1. Tap **Share** (with the icon), 2. **Add to Home Screen**, 3. Open **Tabs** from your home screen, then turn reminders on there. Button **Got it**. All copy DRAFT.
- **Today line:** when state is `off`, `denied` or `needsInstall`, at least one scheduled med exists, and `remindersHiddenUntil < now`: one calm line under the progress, "Reminders are off · Turn on" (link to `/reminders`) and a dismiss button (sets `remindersHiddenUntil = now + 7 days`). Not shown for `unsupported`.
- **Settings → Reminders** shows the state in words: On ("Reminders are on for this phone."), Off (+ **Turn on**), Blocked (+ how to allow), Install first (+ guide), Not supported ("This browser can't show reminders when Tabs is closed. Keep it open, or try Chrome.").
- [ ] **Step 1: Write the failing tests** with a stub `Notifier`: first med → `/reminders`; second med → Today; Turn on → `enable` called; Not now → Today; needsInstall shows the guide; the Today line shows/hides per state and stays hidden 7 days after dismiss, and comes back after; Settings text per state. e2e with UI DoD on `/reminders` and the guide.
- [ ] **Step 2: Run and see them fail.** Expected: FAIL.
- [ ] **Step 3: Implement**, UI DoD.
- [ ] **Step 4: Run and see them pass.** Expected: PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(frontend): reminder permission flow, iPhone install guide and reminders-off line"`

### Task P2: Phase 2 check, runbook and PR (lead)

**Files:** Modify `frontend/README.md` (runbook), `docs/DESIGN.md` §2 (M1, M2b **Done, pending owner deploy**). Create `frontend/e2e/push.spec.ts`.

- [ ] **Step 1: Write `push.spec.ts`** (Chromium, `context.grantPermissions(['notifications'])`, API mocked with `page.route('**/v1/**')`): add first med → `/reminders` → Turn on → requests `GET vapid-public-key`, `POST devices`, `PUT rules` (body has no med name: assert the JSON doesn't contain "Metformin") → snooze on Today → `POST snoozes` → offline then online → queued request goes out once → server answers 404 on the next PUT → Today shows "Reminders are off".
- [ ] **Step 2: Run the whole suite.** Run: `npm run lint && npm run typecheck && npm test && npm run test:e2e && npm run build`. Expected: all PASS.
- [ ] **Step 3: Local end-to-end with the real Worker.** In `backend/`: `npm run db:migrate:local` and `npx wrangler dev --test-scheduled` (with `.dev.vars` from a locally generated key pair, `APP_ORIGIN=http://localhost:4173`). In `frontend/`: `VITE_API_BASE=http://localhost:8787 npm run build && npm run preview`. With Claude in Chrome: add a med 2 minutes ahead, turn on reminders, `curl "http://localhost:8787/__scheduled?cron=*+*+*+*+*"` at the minute, see the notification, press **Taken**, see it logged on Today. Report the result honestly (push delivery needs Chrome's push service; if it can't reach it from the sandbox, say so).
- [ ] **Step 4: Runbook** in `frontend/README.md`: Cloudflare Pages (free): `npx wrangler pages project create tabs-meds`; build with `VITE_API_BASE=https://tabs-meds-api.<account>.workers.dev npm run build -w frontend`; `npx wrangler pages deploy frontend/dist --project-name tabs-meds`; set the Worker's `APP_ORIGIN = "https://tabs-meds.pages.dev"` in `backend/wrangler.toml` and `npm run deploy -w backend`; check on a phone: install, add a med, turn on reminders, wait for the ping. iPhone needs iOS 16.4+ and the app on the home screen.
- [ ] **Step 5: Commit, push, PR.**
```bash
git commit -m "test(frontend): push journey; docs: Pages deploy runbook"
git push && gh run watch --exit-status
gh pr create --base main --head m1-frontend --title "Frontend: M1 core loop and M2b push client" --body "<summary of what was built, test results, the hands-on findings, and what the owner must run to deploy>"
```
