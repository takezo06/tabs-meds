# Delight pass: implementation plan

**Goal:** Small, physical feedback on every dose action and a few calm delighters (a "seal" when the day is done, a welcome on the first med, a note on the first dose, an empty state that draws itself), plus fixes for the frames that drop on a slow phone. Settled with the owner in the `/grill-me` session of 2026-12-17; executed with `/swarm` (`.claude/commands/swarm.md`).

**Architecture:** Same app, same structure. Motion is CSS keyframes and transitions on data attributes, behind motion tokens in `styles/tokens.css`. A component animates only when its state *changes* after mount (`ui/useChangeCount.ts` remounts the animated element with a new key), never on first render or on a revisit. Haptics live in `ui/haptics.ts`. The day-complete rule lives in `features/doses/celebration.ts`. No new runtime dependency; `motion` stays for sheets only.

**Rules (all tasks):**
- Only `transform` and `opacity` animate; `stroke-dashoffset` only on icons ≤ 80 px. No width, height, margin, top/left, box-shadow or filter.
- Every keyframe sits inside `@media (prefers-reduced-motion: no-preference)`. Under `reduce`, an element that would animate fades in over 150 ms instead (no movement, checks already drawn). Haptics still fire.
- No animation blocks input or delays a write, a toast or a navigation.
- Durations are in ms, so they last as long at 30, 60 or 120 Hz.
- Brand: no confetti, particles, streaks, counters, sound, exclamation marks or emoji.

## Phase 1 findings

**Bundle baseline:** main chunk 254.89 kB gzip, CSS 7.45 kB gzip. Budget: main chunk grows by 2 kB gzip or less.

**Profile** (Pixel 7 viewport, production e2e build, CDP CPU throttle 4x, rAF gaps plus Long Animation Frames; `frontend/e2e/perf-profile.spec.ts`, temporary):

| Scenario | Longest frame | Frames > 33 ms | Cause |
|---|---|---|---|
| Kit sheet open | 117–150 ms | 1 | The tap's React render (110–137 ms script, 20–28 ms forced layout). The kit page renders every component again |
| Kit sheet drag release | 133 ms | 1 | Two 72 ms React scheduler tasks after the release |
| Kit sheet close / toast rise | 17 / 33 ms | 0 | none |
| Today log sheet open | 83 ms | 2 | The tap's render: TodayScreen renders again, every DoseRow included (58 ms script) |
| Today log sheet close | 26 ms | 0 | none |
| Today Take + toast | 37 ms | 1 | Render after the write |
| Tab switch (Meds, History, Today) | 36–43 ms | 1 each | The new screen's first render inside the view transition |

So the lag is a render cost on the tap, not the animations themselves (close, toast and cross-fade stay smooth). Fix in this pass: DoseRow is memoised with a stable `onPress(dose)`, so opening a log sheet or taking a dose no longer renders every row again (Task 1). The drag-release stall is in the kit page; it is measured again in Phase 4 and reported if it still shows on Today.

## Tasks

### Task 1: DoseRow stops re-rendering on unrelated state (perf)

- Modify: `features/doses/DoseRow.tsx`, `screens/Today.tsx`, `screens/History.tsx`
- Produces: `export const DoseRow = memo(function DoseRow({ dose, tz, onPress }: { dose: Dose; tz: string; onPress: (dose: Dose) => void }))`, whose Button calls `onPress(dose)`. Today passes `setSheetDose`; History passes `onOpen`.
- [x] Step 1: Implement; existing DoseRow, Today and History tests stay green.

### Task 2: Motion tokens and haptics

- Modify: `styles/tokens.css`. Create: `ui/haptics.ts`, `ui/haptics.test.ts`
- Produces: tokens `--dur-press-in: 90ms`, `--dur-press-out: 160ms`, `--dur-settle: 180ms`, `--dur-check: 240ms`, `--dur-nudge: 300ms`, `--dur-ripple: 360ms`, `--dur-pop: 260ms`, `--dur-fade: 150ms`, `--dur-draw: 600ms`, `--ease-out: cubic-bezier(0.2, 0.8, 0.2, 1)`, `--ease-spring` (a `linear()` damped spring, about 8 % overshoot; `--ease-out` where `linear()` isn't supported). `export function haptic(kind: 'take' | 'done'): void`: take = 10 ms, done = [12, 60, 12]. Does nothing when `navigator.vibrate` is missing; never throws.
- [x] Step 1: Failing test: vibrate called with 10 / [12, 60, 12]; no throw without `vibrate`; no throw when `vibrate` throws.
- [x] Step 2: Implement; tokens.

### Task 3: Animate on change, not on mount

- Create: `ui/useChangeCount.ts`, `ui/useChangeCount.test.ts`
- Produces: `export function useChangeCount<T>(value: T): number`: 0 on mount, plus 1 on each render where `value` is not `Object.is` the last one.
- [x] Step 1: Failing test (renderHook: 0, same value 0, new value 1, again 2).
- [x] Step 2: Implement (the "adjust state during render" pattern; no effect).

### Task 4: Status chip micro-interactions (Take, Snooze, Skip, Undo)

- Modify: `ui/StatusChip.tsx`, `ui/StatusChip.test.tsx`, `ui/icons.tsx` (IconCheck's path gets `pathLength="1"`), `ui/ui.css`
- Produces: the chip remounts (`key` = change count) with `data-enter={status}` after a change. CSS:
  - `taken`: chip scales 0.92 → 1 (`--ease-spring`, `--dur-pop`); the check draws (dashoffset 1 → 0, `--dur-check`); one ring (`::after`, 2 px `currentColor`, pill radius) scales 0.6 → 1.6 while opacity goes 0.5 → 0 (`--dur-ripple`, 120 ms delay). The ring is in the chip's Taken colour, not the med's: a white or yellow med would vanish on a light card.
  - `later` (Snooze): chip slides 4 px up and fades in (`--dur-settle`); the clock icon rotates 0 → -12° → 8° → 0 (`--dur-nudge`).
  - `skipped`, `due`, `missed` (Skip, and Undo back to due or missed): a neutral settle, 4 px up and fade in (`--dur-settle`). Undo gets this settle, not a reversed check: the old chip is gone by then.
  - Reduced motion: `[data-enter]` fades in over `--dur-fade`; no ring.
- [x] Step 1: Failing tests: no `data-enter` on mount; `data-enter="taken"` after a rerender with taken; the chip element is a new node after the change.
- [x] Step 2: Implement.

### Task 5: Button press and ChoiceGroup selection

- Modify: `ui/ui.css`, `ui/ChoiceGroup.tsx`, `ui/ChoiceGroup.test.tsx`
- Produces: `.button` scales to 0.97 while `[data-pressed]` (`--dur-press-in`), back with `--ease-spring` (`--dur-press-out`). The chosen card's `.choice-mark` gets `data-enter` after the value changes (not on mount): it pops 1 → 1.06 → 1 (`--dur-pop`, `--ease-spring`) and its check draws.
- [x] Step 1: Failing test: no `data-enter` on mount with a value; `data-enter` on the newly chosen card's mark after a change.
- [x] Step 2: Implement.

### Task 6: Haptic on Take, and the first dose

- Modify: `features/doses/actions.ts`, `features/doses/actions.test.tsx`, `data/logs.ts`, `data/logs.test.ts`, `copy.ts`
- Produces: `export async function hasTakenLog(): Promise<boolean>` (any dose log with action `taken`). In `logAll` with `taken`: checked before writing; once the writes succeed, `haptic('take')`, and when there was none before, the toast reads `copy.today.firstLogged(time)` = "Got it. Logged at 8:02 AM. Your first dose." (the usual line plus three words, so every existing check of the logged toast still holds) with `mark: true` (Task 7). As-needed logs keep their toast.
- [x] Step 1: Failing tests (hasTakenLog; the first Take's toast text; the second Take's normal text; haptic called once per Take, never on Skip).
- [x] Step 2: Implement.

### Task 7: Toast mark, and the first med

- Modify: `ui/Toast.tsx`, `ui/Toast.test.tsx`, `ui/ui.css`, `screens/MedForm.tsx`, `copy.ts`
- Produces: `ToastOptions.mark?: boolean`: an `aria-hidden` `.toast-mark` check before the words, which draws itself and sends one ring. After the first med is saved (the existing `firstMed`), the toast is `copy.meds.welcome(name)` = "Metformin added. You're set." with `mark: true`, plus `haptic('done')`. Nothing else changes in the save flow.
- [x] Step 1: Failing tests (mark renders, hidden from screen readers; absent by default).
- [x] Step 2: Implement.

### Task 8: Day complete, the "seal"

- Create: `features/doses/celebration.ts`, `features/doses/celebration.test.ts`. Modify: `domain/types.ts` (`Settings.celebratedOn: LocalDate | null`, default `null`), `screens/Today.tsx`, `features/doses/doses.css`
- Produces: `export function shouldCelebrate(progress: { taken: number; allDone: boolean }, celebratedOn: LocalDate | null | undefined, today: LocalDate): boolean` (allDone, at least one taken, and celebratedOn known (not undefined while loading) and not today). `export function useDayCelebration(today: LocalDate, progress): boolean`: true for the rest of this mount once it fires; on firing it stores `celebratedOn = today` and calls `haptic('done')`. Today gives `AllDone` `data-celebrate`, `.dose-list` `data-celebrate`, and each `li` `--i` = min(index, 7). CSS: Taken chips pulse (scale 1 → 1.06 → 1) with a 40 ms stagger, then the AllDone block rises 8 px and fades in (delay 320 ms), its check draws, and one ring goes out in `--color-primary`. Everything ends by 900 ms.
- [x] Step 1: Failing tests: shouldCelebrate (all skipped → false; loading → false; already today → false; else true); Today shows `data-celebrate` the first time and not after `celebratedOn` is today.
- [x] Step 2: Implement.

### Task 9: Empty state that draws itself

- Create: `ui/illustrations.tsx`. Modify: `screens/Today.tsx` (`.today-empty`), `features/doses/doses.css`
- Produces: `export function IllustrationEmpty(): JSX.Element`: an 80 px `aria-hidden` line drawing (a capsule and a small check, 2 px strokes, `pathLength="1"`, `currentColor` = `--color-primary`). It draws over `--dur-draw` when Today's empty state mounts.
- [x] Step 1: Implement; Today test: the empty state shows the illustration, hidden from screen readers.

### Task 10: e2e, perf again, docs

- Create: `frontend/e2e/delight.spec.ts`. Delete: `frontend/e2e/perf-profile.spec.ts` once Phase 4 has its numbers. Modify: `docs/DESIGN.md` §9.2 (+ "Delight" subsection), `docs/BRAND.md`
- [x] Take: the chip animates (`getAnimations()` on the chip is not empty), and a tap on another row during it opens that row's sheet.
- [x] Reduced motion: during Take and the seal, every running animation's keyframes touch only `opacity`.
- [x] Seal: plays once; not after a reload, not after Undo and Take again, not when every dose was Skipped.
- [x] First med and first dose toasts show the mark once; the empty state draws.
- [x] Existing axe, 48 px target and 200 % checks stay green.
- [x] Gate (lint, typecheck, test, build), bundle compared with the baseline, profile again with before/after numbers.

## Results (2026-12-17)

Executed with `/swarm`: 28 work orders in 4 waves of Haiku workers. 27 ok first time, plus T9, which was a false failure: its verify command also ran a test file meant to fail at that point. The orchestrator then made three small fixes itself (a stable `onPress` the worker kept as a closure, two test fixtures, and a default for `--i`).

- **Gate:** lint and typecheck clean; unit tests 1390 + 303 + 325 pass; e2e 117 pass, 7 of them new (`e2e/delight.spec.ts`).
- **Bundle:** main chunk 254.89 → 255.59 kB gzip (+0.70, budget 2). CSS 7.45 → 8.28 kB gzip.
- **Profile again** (same set-up, run alone):

| Scenario | Before | After |
|---|---|---|
| Today log sheet open | 83 ms | 74 ms |
| Today Take + toast | 37 ms | 36 ms |
| Tab to Today | 36 ms | 20 ms |
| Tab to Meds / History | 43 / 41 ms | 37 / 41 ms |
| Kit sheet open / drag release | 117–150 / 133 ms | 117 / 117 ms |
| Sheet close, toast rise | ≤ 33 ms | ≤ 33 ms |

Still over 33 ms: the sheet's own mount on the tap (React Aria's modal and motion's first measure, with a forced layout) and the kit page's drag release. A sheet that stays mounted while closed would fix the first. Not done here: it changes how focus and the inert page work, which PLAN-ux pinned.

**Changes from the plan:**
- History still passes a closure to DoseRow, so its rows don't benefit from the memo. Today's rows do.
- No new unit tests in `actions.test.tsx` or `Today.test.tsx`: the e2e spec covers the haptic path, the first-dose toast and the seal end to end.
- `e2e/helpers.ts` `inBothThemes` now waits for running animations before axe checks, so a chip mid-fade (150 ms) isn't measured at half opacity.
- `frontend/e2e/perf-profile.spec.ts` is deleted, as planned.
