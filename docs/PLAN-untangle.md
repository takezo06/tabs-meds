# Untangle pass Implementation Plan

> **For agentic workers:** you get one JSON work order at a time from the orchestrator. Steps use checkbox (`- [ ]`) syntax for tracking. Never explore.

**Goal:** Make pieces that change together live together, cut links between pieces that change for different reasons, and delete what has no reason to exist. Behaviour stays the same apart from the bugs marked **(fix)**.

**Architecture:** Same app, same screens. Layers, from most stable to most volatile: `shared/` → `frontend/src/{domain,lib}` → `data/`, `sync/`, `notify/`, `push/` → `ui/` → `features/` → `screens/`, `router.tsx`, `copy.ts`. Nothing imports a layer to its right. Helpers used by the page **and** the service worker live in modules with no DOM or React imports.

**Branch:** `refactor/untangle`, from `origin/main` at `19c3d13`, in the worktree `.claude/worktrees/untangle`. The other agent's checkout (`features/ux-pass`) is not touched. Note: local `main` is 40 commits behind `origin/main`, so the branch starts from `origin/main`.

**Owner choices (2026-12-17):** Untangle plus **Tests** (remove tests that can't catch a real bug, fix the ones that fail without one). Not Comments. Swarm process only, no delight features. No commits by the orchestrator.

## Baseline (19c3d13)

- `npm run lint && npm run typecheck && npm test`: green. 1366 frontend, 303 shared, 325 backend tests.
- `npm run build`: main chunk `index-*.js` **254.89 kB gzip**, `sw.js` **50.90 kB gzip**, CSS 7.45 kB gzip.
- Perf profile: skipped. This pass changes no motion or rendering, so there are no perf orders.

## Global Constraints

- Behaviour stays the same. Every existing unit and e2e test stays green unless a task below says it rewrites that test.
- No new runtime dependencies. No user-facing copy changes, except deleting the unused `copy.meds.addTitle`.
- `shared/` stays free of DOM, React and Dexie imports. Anything `sw.ts` imports stays free of React and `dexie-react-hooks`.
- Gate after every wave, at the repo root: `npm run lint && npm run typecheck && npm test`. At the end, also `npm run build` and `npm run test:e2e`.
- Bundle: the main chunk and `sw.js` must not grow by more than 0.5 kB gzip. They should shrink.

## How the swarm runs (cheap and deterministic)

- **Codemods by the orchestrator:** pure moves, renames and import rewrites across many files run as one script (sed or `ts-morph`), then the gate. One Haiku agent per touched import line would cost more and add risk.
- **Haiku `swarm-worker` orders:** every logic change, one file per order, test first (`verify_expect: "fail"` then `"pass"`), at most 5 in parallel, JSON order format from the owner's orchestrator prompt. `swarm-worker` isn't installed in `.claude/agents/`, so the orchestrator dispatches `general-purpose` agents on `model: haiku` and puts the worker rules inline in each order.
- **Failures:** retry once with the stderr lines only. On a second failure the orchestrator fixes the file itself.
- **Verify loop:** after the last wave, fresh read-only scouts rescan for special cases, hidden links, needless links and surplus. Anything worth fixing becomes a new wave, until nothing is left.

---

## Redesign: the fixes, each above the problems it solves

### U1. One error-kind helper, in `shared`
`shared/src/errors.ts`: `export function errorKind(error: unknown): string` (the name, or `typeof`). It goes in `shared` because the backend, the page and the service worker all need it.
- `features/doses/actions.ts:110` and `push/handlers.ts:78` are character-for-character copies. `notify/webPush.ts:244` `errorName`, `features/settings/startTheme.ts:29` `kindOf` and `backend/src/cron/sweep.ts:62` `errorName` are variants.
- Inline `error instanceof Error ? error.name : typeof error` at `screens/Settings.tsx:75,98`, `ui/Toast.tsx:225`, `features/commands/CommandMenu.tsx:156`, `ScreenErrorBoundary.tsx:20` and `sync/outbox.ts:146`.
- Eight modules import the 422-line `features/doses/actions.ts` (React, Dexie, toast) just for this helper: `start.tsx`, `screens/{Missed,Reminders}.tsx`, `features/medform/actions.ts`, `features/reminders/{firstSave,RemindersOff,useReminderState}`, `features/doses/EndedCourses.tsx`.
- `backend/src/cron/scheduled.ts:3` imports a sweep internal for it.

### U2. One wire contract, in `shared/src/protocol.ts`
It holds the route paths, `isSnoozeId`, `isSnoozeFireAtInRange(fireAt, now)` (from `LIMITS`) and a `bodyTooLargeMessage` derived from `LIMITS.maxBodyBytes`. The backend routes, `sync/api.ts`, `sync/outbox.ts` and `notify/webPush.ts` import it.
- The snooze range check exists three times: `backend/src/routes/snoozes.ts:13-15`, `frontend/src/sync/outbox.ts:295-297`, and `notify/webPush.ts:114`, which checks the min end only.
- The UUID rule is backend-only (`routes/snoozes.ts:9`).
- Route paths are string literals on both sides: `backend/src/app.ts`, `routes/*.ts`, and `frontend/src/sync/api.ts:57-83`.
- `backend/src/app.ts:98` hand-types "limit 16 KB".
- Kept: `scripts/check-live.mjs` probes the deployed Worker from outside, so its paths stay literal on purpose.

### U3. One encoding and time toolkit, in `shared`
`shared/src/encoding.ts` holds `toBase64Url` and `fromBase64Url`. `shared/src/time.ts` exports `MINUTE_MS` and `DAY_MS`. One `sortedUnique` and one `pad2`. `shared/src/validate.ts` exports `isCalendarDate`.
- base64url decode exists four times: `push/handlers.ts:109`, `notify/webPush.ts:220`, `backend/src/push/base64url.ts:9`, and `backend/src/crypto/token.ts:3-4`.
- `DAY_MS` exists three times: `domain/doses.ts:16`, `features/doses/useMissed.ts:42`, `push/reminder.ts:26`.
- `sortedUnique` is in `shared/src/slots.ts:11` and `convert.ts:239`. Extra copies of `pad2`, `MINUTE_MS` and `DAYS_IN_WEEK` exist too.
- `features/medform/validate.ts:10,147-154` has its own calendar-date and leap-year table, alongside `shared/src/validate.ts:154-164`.

### U4. One dose identity
`domain/doses.ts` exports `doseKey(medId, slotAt)`, and every caller uses it.
- There are 8 places and 3 formats. `domain/doses.ts:187` is private. `features/doses/nextActions.ts:60` builds `slot|med` (reversed). `actions.ts:52-53` adds prefixes. `screens/Missed.tsx:17` has `keyOf`. `screens/{Today:86,History:258,Report:152}.tsx` and `LogSheet.tsx:30` build the key inline.
- Kept: `InAppReminder.tsx:130` is a different thing (a reminder instance), so it is not merged.

### U5. Dose rules live in `domain/`, not in hooks or screens
`domain/doses.ts` exports `isAhead`, `missedSince(now)` (the 24 h window), `courseEndedBefore(med, today)` and `isLastDoseOfCourse(...)`.
- The 24 h missed window and loop are copied: `domain/doses.ts:132-137` and `useMissed.ts:69-72,87,260`.
- `useMissed.ts:233-237` `endedBefore` copies the rule in `data/meds.ts:123-126` (`finishEndedCourses`). Its own comment says so.
- `push/reminder.ts:70` re-derives the private `isAhead` from `domain/doses.ts:252`.
- `finishIfLast` (`actions.ts:286`) and `screens/Today.tsx:59,179` apply course rules inside a hook and a screen.

### U6. Split `features/doses/actions.ts` along its seams
- `notify/calls.ts` takes `notifyInOrder`, `NotifierCall` and the `cancelSnooze`/`syncSchedule` call builders. `EndedCourses.tsx:44-46` rebuilds the same call shapes as `actions.ts:171-173`.
- `features/doses/doseGuard.ts` takes the module-level `writing`/`written`/`claim`/`release`/`forget`/`settled` and `resetTakeGuard`, keyed by U4.
- `features/doses/dayData.ts` takes `DoseData` plus a `useDayRange(from, to)` that returns `{now, tz, today, timeFormat, logsFrom, logsTo}`. The same shape is hand-built three times (`useToday.ts:117-151`, `useMissed.ts:203-278`, `screens/History.tsx:54-100`). `useMissed` and `History` import a type from the action hook.
- `actions.ts` keeps only `useDoseActions`.

### U7. Wording out of `domain/`
Move `domain/format.ts` and `domain/export.ts` to `frontend/src/text/` with a codemod (path change only).
- `domain/format.ts:2` and `domain/export.ts:2` import `copy.ts`, the most-changed file (27 commits). Stable code depends on it.
- Delete `formatDay` and its tests (used only by tests). Make `statusWords`/`takenAt` private.

### U8. One route table
`router.tsx` exports `ROUTES`: `{name, path, label, tab?, shortcut?}`. `parsePath`, `pathOf`, `Page.backLabel`, `TabBar`, the command menu's Go rows, `useShortcuts` and the Settings shortcut help all derive from it. Path strings the service worker needs come from a React-free `routePaths.ts`.
- Three or four tables must change together: `router.tsx:17-88`, `ui/Page.tsx:12-33`, `TabBar.tsx:9-34`, `commands.ts:31-36`, `useShortcuts.ts:12-19`, `Settings.tsx:140-145`.
- `'/today'` and `'/missed'` are literals in `push/reminder.ts:18`, `push/handlers.ts:21` and `sw.ts:89`.
- `ui/viewTransition.ts` is router behaviour. Moving it next to `router.tsx` breaks the ui↔router import cycle (`router.tsx:92` ↔ `ui/Page.tsx:3`).

### U9. One notifier entry point, and the push pieces the page and the worker share
- `notify/notifier.ts` becomes one `notifier()` (merging `useNotifier`, `activeNotifier` and `pickNotifier`). Its types move to `notify/types.ts`, which ends the `notifier.ts` ↔ `webPush.ts` cycle. The notifier exposes `startSync()`, so `main.tsx:14` stops checking `activeNotifier() === webPushNotifier`.
- `push/subscription.ts` (React-free) holds `subscribeOptions(key)`, `subscriptionJson(sub)` and one `followTimeZone()`. It replaces `push/handlers.ts:102,122` and `notify/webPush.ts:150,201,226`, and the `sync/outbox.ts:336-347` copy.
- `push/reminder.ts` exports `REMINDER_TAG`, the note URLs and `fallbackNote()`, which `sw.ts:89-96` uses instead of rebuilding them.
- `push/handlers.ts:86` uses `data/logs.ts`'s lookup instead of repeating the `[medId+slotAt]` query.
- `sync/outbox.ts:4` stops importing `data/meds.ts`, which pulls `dexie-react-hooks` into the worker. `currentPeriod` moves to `domain/`.
- `Undo`/`nothingToUndo` move from `data/snoozes.ts` to `data/undo.ts`.

### U10. Reminder queueing in one feature
`features/reminders/queue.ts` takes `queueReminders`, `afterWrite`, `undoWith` and `logWriteFailure` from `features/medform/actions.ts`, plus `queueMirror` from `screens/Settings.tsx:88`. Today the Meds list, the med form and Settings each own part of it.

### U11. Small platform helpers
- `lib/download.ts` holds one `download(blob, name)` that revokes after 40 s. It replaces `screens/Settings.tsx:102` and `screens/History.tsx:358`. **(fix)** The Settings backup download revoked after 1 s, which WebKit and installed apps can read too early.
- `lib/withTimeout.ts` replaces the race-a-1-s-timer copies in `features/reminders/firstSave.ts:13-17` and `features/settings/startTheme.ts:21-24`.
- `ui/usePublishedHeight.ts` holds the ResizeObserver-and-publish code duplicated in `TabBar.tsx:69-80` and `ui/Toast.tsx:185-208`.
- `env.ts` holds `isE2E` and the e2e API-base override (`sync/api.ts:35,70`, `router.tsx:23`, `App.tsx:25`). `build/apiBaseGuard.ts` calls the same `normaliseApiBase` as `apiBase()`.
- Tokens: `--measure-main: 34rem` replaces 4 copies. `--dur-view: 200ms` replaces `ui.css:443` and `index.css:90`.

### U12. Data shape drives backup
`data/backup.ts:104` derives `RESTORED_SETTINGS`, `WIPED_SETTINGS`, `THEMES` and `TIME_FORMATS` from `Settings` and `DEFAULT_SETTINGS`. Adding a setting then needs no hand edit there.

### U13. Backend tidy
- `push/vapid.ts` `importVapidKeys` owns the key-pair check. `cron/sweep.ts:50-58` stops re-parsing the JWK.
- `PingResult` moves to a neutral `push/types.ts` (`db/devices.ts:140`).
- One `MAX_IDS_PER_STATEMENT`.
- Cron strings: one exported constant, plus a test against `wrangler.toml` (`scheduled.ts:12-13`).
- `PUSH_BATCH_SIZE` and `batchSizeOf` never vary, so they become a constant.
- Delete `db/snoozes.ts:373` `deleteSnoozes` (test-only; the test moves to `deleteSnoozeStatements`), `scheduled.ts`'s unused `_ctx`, and the redundant `next_fire_at === null` check (`sweep.ts:121`).

### U14. Surplus
- Delete `copy.meds.addTitle`.
- Un-export names nothing else imports: `DUE_WINDOW_MS`, `SEQUENCE_MS`, `DEFAULT_EVERY_HOURS`, `THEME_RETRY_MS`, `ThemeSource`, `DISMISS_*`, `ToastOptions`, `SKELETON_DELAY_MS`, `pickNotifier`, `inAppNotifier`, `MissedData`, `PressGuard`.
- Fix the stray doc line at `data/meds.ts:133`.
- Drop the `vapidAuthHeader` one-line wrapper.

### U15. Tests (last)
- `resetTakeGuard` moves into the shared test setup's `afterEach`. Delete the calls in 8 test files.
- Remove the test-only `FetchFn` parameter threaded through `sync/api.ts` and `sync/outbox.ts`. Tests stub `fetch` globally.
- A test-audit scout lists tests that restate the implementation, are tied to internals, or can't fail. Each becomes a remove or rewrite order, then gets reviewed.

### Kept on purpose (not special cases the design can remove)
- Outbox per-kind rules and backoff. The offline sync really needs these.
- Logged-and-continue `catch` blocks that protect a reminder or a write. They log the error kind, which is the policy.
- The press guard and the 2 s as-needed repeat window. These are medication-safety rules (R74, R120).
- The Kit dev route.
- `History.tsx:154` paging in render.
- Hono's `readJson` `T | Response`.
- `ui/` components importing `domain/types` (types only, the most stable module).

---

## Waves

- [x] **W1 shared (TDD):** U1, U2, U3 in `shared/src` with tests.
- [x] **W2 backend:** adopt U1–U3, then U13 (partly: see Outcome).
- [x] **W3 frontend core:** U4, U5, U7 (codemod), `currentPeriod` to `domain/`.
- [x] **W4:** U6 split (without `useDayRange`), U9 (without the notifier merge), U10.
- [x] **W5:** U11 (download, withTimeout, `--column-max`), U12 (theme and format lists), U14, and the move of `viewTransition` out of `ui/`.
- [x] **W6 tests:** U15 (guard reset in setup, audit fixes).
- [x] **W7 verify:** rescan and test-audit scouts, `build`, `test:e2e`, bundle check, `graphify update .` in the worktree.

Every order is one file, with the test order first. The JSON orders for each wave are written only after the previous wave's gate, from the live files.

---

## Outcome (2026-12-17)

**Gates:** `npm run lint && npm run typecheck && npm test` green: 1370 frontend, 316 shared, 321 backend. `npm run test:e2e`: 110 passed. `npm run build` green.

**Bundle (gzip):** main chunk 254.89 → 254.39 kB. `sw.js` 50.90 → 50.98 kB.

**Behaviour changes, all deliberate:**
- **(fix)** The Settings backup download revoked its URL after 1 s. It now uses the shared 40 s, like History.
- `webPush` re-sends pending snoozes that pass the full server range check (1 min to 24 h), where before it checked only the 1 min minimum. The app always snoozes for 10 min, so nothing changes in practice.
- The backend logs `typeof` for a thrown non-object, where before it logged `'Error'`. This is the log string only.

**Also fixed after the rescan:** the `HH:MM` check is now `isLocalTime` in `shared`. `hourCycleOf` is one function in `text/format.ts`, replacing a copy in `LogSheet`. Hand-written day lengths now use `DAY_MS`.

**Tests removed or rewritten:**
- Removed four tests that only restate a constant: `sheetGesture`, `useDelayed`, `DUE_WINDOW_MS`, `REVOKE_AFTER_MS`.
- Removed `shared` index `toBeDefined`, which can't fail.
- Removed backend tests duplicated in `shared`: base64url, and `isFireAtInRange`.
- Folded `deleteSnoozes` into the `deleteSnoozeStatements` tests.
- The History CSV test no longer spies on `setTimeout`; `lib/download.test.ts` owns that.
- `resetTakeGuard` now runs once in `src/test/setup.ts`, not in 8 files.

**Kept, with the reason:**
- Route switches (`router.tsx`, `ui/Page.tsx`): TS exhaustiveness already makes a new route fail to compile until it is wired.
- The shortcut lists already derive from `keys.ts` `SHORTCUTS`.
- `nextActions` `pressKey` keeps its `slot|med` order on purpose: it matches the group key, so a group of one and its single dose share a press guard.
- `PUSH_BATCH_SIZE`: the tests vary it.
- The test-only `FetchFn` injection in `sync/`: removing it means rewriting `outbox.test.ts` (778 lines) for no behaviour gain.
- The outbox retry test's `setTimeout` spy: fake timers would fight fake-indexeddb.
- `sortedUnique` in `slots.ts`: it is the sweep's hot path.
- Route paths: Hono composes them, so they can't be shared as plain strings.
- Not done: `useDayRange`, the notifier merge (U9), the published-height hook, `env.ts`, and splitting `clock.ts` so the service worker can drop React. Each is a candidate for a later pass.

## Rebased onto main after PR #4 (2026-12-17)

The branch was moved from `19c3d13` to `ae294fb` (PR #4, the delight pass) and the untangle diff was re-applied with a 3-way merge.

- Conflicts, each resolved by keeping both sides: `features/doses/actions.ts` (imports: the moved `text/format` and `notify/calls`, plus the new `haptic`), `screens/Today.tsx` (the shared `doseKey` with the new stagger index and the memoised `onPress={setSheetDose}`), `styles/tokens.css` (`--column-max` beside the new motion tokens).
- What PR #4 added was checked the same way. Two fixes: `features/doses/celebration.ts` logs with the shared `errorKind`, and `domain/types.ts` imports from `@tabs-meds/shared` once instead of twice. All the new tests check behaviour, so none were removed.
- Left as is: `.today-illustration` is styled in `features/doses/doses.css` while its component is in `ui/illustrations.tsx`. Only Today uses it, so moving it would gain nothing yet.
- Gates: lint, typecheck, and tests pass (frontend 1394, shared 316, backend 321). Build passes: main chunk 255.08 kB gzip, `sw.js` 51.02 kB gzip. E2E: 117 passed.
