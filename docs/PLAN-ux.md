# UX pass Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Check the app against the owner's 20 UX details, build the ones that fit (skeletons, view transitions, swipe sheets with interruptible springs, a keyboard command menu with shortcut hints, and type/shape polish), and report on all 20.

**Architecture:** Same app, same structure. Motion and gestures live in two small units (`ui/viewTransition.ts`, `ui/Sheet.tsx` with `ui/sheetGesture.ts`). Keyboard features live in `features/commands/`. Everything else is CSS on existing classes. Tailor by device: keyboard features for every device with a keyboard, shortcut hints only where a mouse or trackpad is present (`(hover: hover) and (pointer: fine)`), swipe for touch. The phone column layout stays on every screen size.

**Tech Stack:** React 19, React Aria Components 1.23 (already installed: `Autocomplete`, `Menu`, `SearchField`, `Keyboard`, `ModalOverlay`), plain CSS, the View Transitions API, and one new runtime library: `motion` (for the sheets only).

**Spec:** [DESIGN.md](DESIGN.md) (design rules, §"no gesture-only actions; Undo over confirm dialogs") and the binding rulings in `.superpowers/sdd/PLAN-frontend/context.md`. Owner decisions for this pass (2026-12-17 grilling) are recorded in the ledger `.superpowers/sdd/PLAN-ux/progress.md`.

## Global Constraints

- No gesture-only actions: every sheet keeps its visible Close button, Esc and tap-outside close.
- Every interactive element ≥ 48×48 px (`--target-min: 48px`). Every Playwright screen spec keeps checking axe in both themes, targets ≥ 48 px, and 200 % text (`expectScreenDoD`, `expectA11yBothThemes`, `expectTargets48`, `expectNoOverflowAt200` in `frontend/e2e/helpers.ts`).
- Every animation is off under `prefers-reduced-motion: reduce`, and no animation blocks input.
- The only new runtime dependency is `motion` (owner exception to context.md:8 "No new runtime libraries", 2026-12-17). No other new runtime dependencies.
- Every screen renders its h1 on the first render, loading states included (context.md:113). The Missed screen stays empty while loading (P1 decision 4).
- All user-facing strings live in `frontend/src/copy.ts`.
- Plain CSS with the existing tokens (`frontend/src/styles/tokens.css`); light and dark themes both.
- Medication safety: no single-key shortcut for Take or Snooze. A Take or Snooze from the command menu goes through exactly the same action and guards as the Next card's button (R74 double-tap guard, R120 press guard, Undo toast).
- Each item is its own commit. After each task: `npm run lint && npm run typecheck && npm test && npm run test:e2e && npm run build` at the repo root, all green.

## Review Focus

1. **Reduced motion:** with `reducedMotion: 'reduce'` emulated, no view transition starts, sheets appear and leave without sliding, the toast doesn't rise. Pinned in Tasks 2, 4, 5.
2. **Interrupting motion:** tapping Close while a sheet is still rising, tapping a tab during a screen cross-fade, or tapping outside during a drag: input is never blocked, the page behind never stays inert, and focus returns to the opener. Pinned in Tasks 4 and 5.
3. **Typing in fields:** typing `g`, `t`, `n` into the med name, a time field (React Aria spinbutton segments) or the command menu's own search never navigates. Pinned in Task 6.
4. **Back and forward:** the browser's back/forward still work; an iOS/Android back swipe that already shows its own animation (`popstate.hasUAVisualTransition`) gets no second cross-fade. Pinned in Task 4.
5. **Large text and slow phones:** at 200 % text the skeletons, sheet handle and command menu don't overflow; a skeleton never flashes on a fast load (shown only after 300 ms). Pinned in Tasks 3, 5, 6.

---

## The 20 details: decisions (owner-approved 2026-12-17)

| # | Detail | Decision |
|---|---|---|
| 1 | Skeleton loaders | Build (Task 3): Today, Meds, History |
| 2 | Optimistic updates | Skip: writes are local and instant; the one network wait (Turn on reminders) needs the permission answer first |
| 3 | Command menu | Build (Task 6), keyboard devices |
| 4 | Shortcut hints | Build (Task 6), hints only with a fine pointer |
| 5 | Undo toasts | Already done (`ui/Toast.tsx`, every reversible action) |
| 6 | Stale-while-revalidate | Skip: no user data comes from the network |
| 7 | Prerendering | Skip: single-page app, fully precached; no real page loads |
| 8 | BlurHash | Skip: no images |
| 9 | View transitions | Build (Task 4): screen cross-fade |
| 10 | Swipe-to-dismiss sheets | Build (Task 5) |
| 11 | Interruptible animations | Build (Tasks 2 and 5) |
| 12 | Predictive back | Skip: no Android app; a web app can't hook the back preview |
| 13 | Hit slop | Already done (`--target-min: 48px`, e2e `expectTargets48`) |
| 14 | Safe-area insets | Already done (`viewport-fit=cover`, `env(safe-area-inset-*)` on tab bar, pages, sheets, toasts) |
| 15 | One-time-code autofill | Skip: no login or codes |
| 16 | Tabular numbers | Sweep (Task 1a) |
| 17 | Balanced headlines | Build (Task 1b) |
| 18 | Continuous corners | Build (Task 1c) |
| 19 | Idempotency keys | Already done, see ledger Ruling U1: client UUIDs for every record, snoozes dedupe by id, rules by revision, registration replaces any device with the same push endpoint (`endpoint UNIQUE` + delete-then-insert), Turn on is disabled while it runs |
| 20 | Safe triangle | Skip: no hover menus |

---

### Task 1: Numbers, headlines and corners (CSS only, three commits)

**Files:**
- Modify: `frontend/src/index.css`, `frontend/src/ui/ui.css`, and the feature CSS files that own number displays or card/control radii (`features/**/*.css`, `screens/*.css` as found)

**Interfaces:** none (CSS only).

- [ ] **Step 1 (#16, commit 1):** Find every element whose text is mainly a time, date, count, amount or table cell and lacks `font-variant-numeric: tabular-nums` (already on `.chip`, `.time-input`, `.progress-words`, `.progress-step`, `.next-title`, `.dose-row-meta`, `.dose-row-name`, `.missed .page-title h1`, `.history-day-progress`, `.report-table`, `.medform-stepper-value`). Candidates to check: Settings and Reminders lines with times, the Report header and summary, `.toast-message`, `.next-snoozed`, `.page-eyebrow` (the date). Add it where missing. List every selector checked and the result in the report. Commit: `style(frontend): tabular numbers on every time, date and count`.
- [ ] **Step 2 (#17, commit 2):** Headings and short titles get `text-wrap: balance` instead of `pretty`: `.app h1`, `.sheet-title`, `.banner-title`, `.next-title`, `.all-done-title`, `.today-section-title`, `.medform-section h2`, `.meds-section h2`, `.settings-section h2`, `.history-day-title`. Body text gets `pretty`: add `.app p { text-wrap: pretty; }` in `index.css`. `.toast-message` stays `pretty` (a sentence). Commit: `style(frontend): balanced headings, pretty paragraphs`.
- [ ] **Step 3 (#18, commit 3):** Next to every `border-radius: var(--radius-card)` and `border-radius: var(--radius-control)` (including the sheet's top corners), add `corner-shape: squircle;`. Not on `--radius-pill`, the 16px tab-bar icon pill (`index.css`), or `50%` circles. Radii values don't change. Commit: `style(frontend): continuous corners on cards and controls (Chromium only)`.
- [ ] **Step 4: Gate.** Run the full gate (Global Constraints). Expected: all green; no e2e change needed.

### Task 2: The toast rises with a transition, not keyframes (#11)

**Files:**
- Modify: `frontend/src/ui/ui.css` (toast section, `toast-rise`)

- [ ] **Step 1:** Replace the `toast-rise` keyframe animation on `.toast[data-open]` with a CSS transition (`opacity` and `transform`, 200 ms, `cubic-bezier(0.2, 0.8, 0.2, 1)`) whose start state comes from `@starting-style` (opacity 0, `translateY(0.5rem)`), all inside `@media (prefers-reduced-motion: no-preference)`. Delete `@keyframes toast-rise`. Browsers without `@starting-style` show the toast without motion.
- [ ] **Step 2:** In `frontend/e2e/kit.spec.ts`, add `test('toast rises by transition, not keyframes')`: show the kit's sample toast; expect `getComputedStyle(toast).animationName` to be `none` and `transitionProperty` to contain `transform`; with `page.emulateMedia({ reducedMotion: 'reduce' })` and the toast shown again, `transitionProperty` is `all` with `transitionDuration` `0s` (no transition declared).
- [ ] **Step 3: Gate**, then commit: `style(frontend): toast rises with an interruptible transition`.

### Task 3: Skeleton loaders on Today, Meds and History (#1)

**Files:**
- Create: `frontend/src/ui/useDelayed.ts`, `frontend/src/ui/useDelayed.test.ts`
- Create: `frontend/src/ui/Skeleton.tsx` (+ `.skeleton` rules in `ui/ui.css`, `--color-skeleton` token in `styles/tokens.css` for both themes)
- Modify: `frontend/src/screens/Today.tsx`, `frontend/src/screens/Meds.tsx`, `frontend/src/screens/History.tsx` and their `*.test.tsx`
- Modify: `frontend/src/screens/Kit.tsx` (show each skeleton in both theme panels)

**Interfaces:**
- Produces: `export const SKELETON_DELAY_MS = 300`; `export function useDelayed(active: boolean, delayMs?: number): boolean` (true only once `active` has stayed true for `delayMs`; false at once when `active` turns false); `export function SkeletonBlock({ width, height }: { width?: string; height?: string }): JSX.Element` (an `aria-hidden` gray block, `border-radius: var(--radius-control)`, no animation).

- [ ] **Step 1: Failing tests for `useDelayed`** (fake timers): `false` at 299 ms, `true` at 300 ms; turning `active` false returns `false` immediately; turning it true again restarts the 300 ms.
- [ ] **Step 2:** Run `npm test -w frontend -- src/ui/useDelayed` → FAIL (module not found). Implement; → PASS.
- [ ] **Step 3: Screen skeletons.** Each screen's loading branch keeps its `<Page title>` (h1 on first render) and, once `useDelayed(loading)` is true, renders a skeleton built from the **same container elements and classes as the loaded layout**, so nothing jumps when data arrives: Today → the progress bar's box, the Next card (`.next-card`) and three dose rows; Meds → three `.meds-row`s; History → two day groups (`.history-day` heading + two rows). Text is replaced by `SkeletonBlock`s sized to one line of the real text (`1lh` high). The skeleton wrapper is `aria-hidden="true"`; the page body region gets `aria-busy="true"` while loading. A row component may take a `placeholder` prop if that is the simplest way to reuse its markup; otherwise a sibling `*Skeleton` component in the same file using the same classes.
- [ ] **Step 4: Screen tests** (each of the three `*.test.tsx`, holding the data hook in its loading state the way that file already mocks data): at 299 ms no `.skeleton` and the h1 is present; at 300 ms skeleton blocks are present inside an `aria-hidden` wrapper and the region has `aria-busy="true"`; when data arrives the skeleton is gone and `aria-busy` is removed.
- [ ] **Step 5: Gate** (the Kit page's axe/targets/200 % checks cover the skeletons in both themes), then commit: `feat(frontend): skeletons on Today, Meds and History after 300 ms`.

### Task 4: Screen cross-fade with view transitions (#9)

**Files:**
- Create: `frontend/src/ui/viewTransition.ts`, `frontend/src/ui/viewTransition.test.ts`
- Modify: `frontend/src/router.tsx` (+ `router.test.tsx`), `frontend/src/index.css`, `frontend/src/ui/ui.css` (toast host)
- Test: `frontend/e2e/smoke.spec.ts`

**Interfaces:**
- Produces: `export function runViewTransition(update: () => void, opts?: { skip?: boolean }): void`. Calls `update()` directly when `opts.skip`, when `document.startViewTransition` is missing, or when `matchMedia('(prefers-reduced-motion: reduce)').matches`; otherwise `document.startViewTransition(() => flushSync(update))`, with the transition's `ready` promise caught (a skipped transition rejects it; that is normal).

- [ ] **Step 1: Failing unit tests** in `viewTransition.test.ts`: update runs synchronously and `startViewTransition` isn't called when (a) the API is missing, (b) reduced motion matches, (c) `skip: true`; when the API exists and motion is allowed, `startViewTransition` is called once and the update has run by the time its callback returns.
- [ ] **Step 2:** Implement; tests PASS.
- [ ] **Step 3: Router.** `navigate()` notifies listeners through `runViewTransition`, with `skip` when the pathname doesn't change (a query-only change such as the Report range must not fade). Browser back/forward: one module-level `popstate` handler notifies through `runViewTransition(notify, { skip: event.hasUAVisualTransition === true })`. Existing router tests stay green; add one: a `popstate` event with `hasUAVisualTransition: true` notifies without calling `startViewTransition`.
- [ ] **Step 4: CSS.** In `index.css`: `::view-transition { pointer-events: none; }` (taps go through to the new screen; input is never blocked); inside `@media (prefers-reduced-motion: no-preference)`, `::view-transition-old(root), ::view-transition-new(root) { animation-duration: 200ms; }`; `.tabbar { view-transition-name: tabbar; }` and `.toast-host { view-transition-name: toast; }` with `::view-transition-old(tabbar), ::view-transition-new(tabbar), ::view-transition-old(toast), ::view-transition-new(toast) { animation: none; }` so the tab bar and a showing toast don't fade.
- [ ] **Step 5: e2e** in `smoke.spec.ts`, `test('screen changes cross-fade, except with reduced motion')`: an init script counts calls to `document.startViewTransition`; tapping the Meds tab → count 1, the Meds h1 is focused; with `reducedMotion: 'reduce'` emulated, tapping History → count unchanged and the History h1 is focused. And `test('a tap during the cross-fade reaches the new screen')`: tap Meds, then immediately tap the History tab → the History h1 is shown and focused.
- [ ] **Step 6: Gate**, then commit: `feat(frontend): screens cross-fade with view transitions (not with reduced motion)`.

### Task 5: Swipe-to-dismiss sheets with interruptible springs (#10, #11)

**Files:**
- Modify: `frontend/package.json`, `package-lock.json` (`motion`, current major; install with `npm install motion -w frontend --cache "$TMPDIR/npm-cache"`)
- Create: `frontend/src/ui/sheetGesture.ts`, `frontend/src/ui/sheetGesture.test.ts`
- Modify: `frontend/src/ui/Sheet.tsx` (+ its test), `frontend/src/ui/ui.css` (sheet section)
- Test: `frontend/e2e/kit.spec.ts` (the kit's sample sheet) and `frontend/e2e/today.spec.ts` (the log sheet)

**Interfaces:**
- Produces: `export const DISMISS_DISTANCE_RATIO = 1 / 3`, `export const DISMISS_VELOCITY = 500` (px/s, downward), `export function shouldDismiss(offsetY: number, velocityY: number, sheetHeight: number): boolean`.
- `Sheet`'s props (`isOpen`, `onClose`, `title`, `children`) and its callers don't change.

- [ ] **Step 1: Failing tests for `shouldDismiss`** (`sheetHeight` 600): `(0, 0)` → false; `(199, 0)` → false; `(201, 0)` → true; `(50, 600)` → true; `(50, -600)` → false; `(-20, 900)` → false (dragged up).
- [ ] **Step 2:** Implement; tests PASS.
- [ ] **Step 3: Sheet motion.** Follow React Aria's documented Framer Motion pattern for a draggable sheet (`motion.create(ModalOverlay)` / `motion.create(Modal)`, `AnimatePresence`, the overlay's `isExiting` so React Aria keeps the page inert and returns focus only after the exit). Use `LazyMotion` with `domMax` (drag needs it) and `m.*` components to keep the bundle small. Behaviour:
  - Opens: overlay fades in, sheet springs up from below its own height. Closes (Close, Esc, tap outside, or a drag that passes `shouldDismiss`): sheet springs down, overlay fades out. A spring reverses from its current position and velocity when interrupted (motion's default); nothing waits for an animation to finish before accepting input.
  - Drag: a grab handle (decorative, `aria-hidden`, about 36×5 px, centered above the header) and the header's title area start a vertical drag through `useDragControls` with `dragListener={false}`; a pointerdown on the Close button never starts one. `touch-action: none` on the handle and title area only. The sheet follows the finger downward (no upward travel beyond a small elastic), and on release closes via `onClose()` if `shouldDismiss(offset.y, velocity.y, sheetHeight)`, else springs back to 0. The sheet's own content still scrolls normally.
  - Reduced motion (`useReducedMotion()`): no slide or fade on open or close; dragging still follows the finger (direct manipulation), and release closes or snaps back instantly.
  - Remove `sheet-fade` and `sheet-rise` keyframes and their rules from `ui.css`. After this task, `grep -rn "@keyframes" frontend/src` prints nothing.
- [ ] **Step 4: Unit tests** (`Sheet.test.tsx`): existing tests (Close, Esc, tap outside, focus return) stay green; the handle is `aria-hidden` and not focusable; pressing Close calls `onClose` once.
- [ ] **Step 5: e2e.** Kit sample sheet: dragging the handle down 60 % of the sheet's height with the mouse (`page.mouse.down/move` in 10 steps `/up`) closes it and focus returns to its opener; dragging 10 % leaves it open and back in place; with reduced motion emulated, Close removes the sheet without any running animation (`document.getAnimations().length === 0` right after). Today log sheet: open from a dose row, press Close immediately (while rising) → sheet gone, page not inert (a tab link is clickable), focus back on the row. Axe, targets and 200 % checks on the open sheet stay green (existing kit checks).
- [ ] **Step 6: Gate**, record the main chunk's gzip size before and after in the report, then commit: `feat(frontend): sheets follow the finger and close on a swipe; springs that reverse`.

### Task 6: Command menu and keyboard shortcuts (#3, #4)

**Files:**
- Create: `frontend/src/features/commands/keys.ts` (+ `keys.test.ts`), `frontend/src/features/commands/useShortcuts.ts` (+ test), `frontend/src/features/commands/commands.ts` (+ test), `frontend/src/features/commands/CommandMenu.tsx` (+ test), `frontend/src/features/commands/commands.css`
- Create: `frontend/src/ui/useMediaQuery.ts` (unless an equivalent hook exists)
- Modify: `frontend/src/App.tsx` (mount the menu and shortcuts), `frontend/src/screens/Settings.tsx` (+ test), `frontend/src/screens/Meds.tsx` (`aria-keyshortcuts="N"` on Add a med), `frontend/src/copy.ts`
- Test: `frontend/e2e/commands.spec.ts` (new)

**Interfaces:**
- `keys.ts`: `export type Shortcut = { mod?: true; keys: string[] }` (`{ mod: true, keys: ['K'] }`, `{ keys: ['G', 'T'] }` is a sequence, `{ keys: ['N'] }`); `export function isMacLike(nav?: Pick<Navigator, 'platform'> & { userAgentData?: { platform?: string } }): boolean` (Mac, iPhone, iPad); `export function formatShortcut(s: Shortcut, mac: boolean): string` (`⌘K` on Mac, `Ctrl+K` elsewhere; sequences `G then T`); `export function ariaKeyshortcuts(s: Shortcut, mac: boolean): string | undefined` (`Meta+K` / `Control+K`, `N`; `undefined` for sequences, which ARIA can't express); `export function isTypingTarget(target: EventTarget | null): boolean` (text-like `input`, `textarea`, `select`, `[contenteditable]`, and `role` `textbox`, `searchbox`, `combobox`, `spinbutton`; false for buttons, checkboxes, radios).
- `useShortcuts.ts`: `export function useShortcuts(openMenu: () => void): void`. `Mod+K` (⌘ on Mac, Ctrl elsewhere, no Shift/Alt) opens the menu from anywhere except inside an open dialog. `G` then `T`/`M`/`H`/`S` within 1000 ms goes to Today/Meds/History/Settings; `N` goes to Add a med. Letter shortcuts are ignored when `isTypingTarget(event.target)`, when the target is inside `[role="dialog"]`, with any of Ctrl/Meta/Alt held, on `event.repeat`, and while `event.isComposing`.
- `commands.ts`: `export type Command = { id: string; label: string; section: 'go' | 'do'; shortcut?: Shortcut; run: () => void }`; `export function useCommands(): Command[]`. Go: Today (G T), Meds (G M), History (G H), Settings (G S), Reminders, Add a med (N). Do: exactly the next-dose actions the Next card shows right now (Take / Take all, Snooze), same labels, calling the same action functions and guards as `features/doses/NextCard.tsx`; none when the Next card shows none.
- `CommandMenu.tsx`: `export function CommandMenu({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }): JSX.Element`: a centered modal (`ModalOverlay`/`Modal`/`Dialog`, labelled, top-anchored under the safe area, max-width 34rem) with React Aria `Autocomplete` + `SearchField` + `Menu` in two sections; each item shows its label and, on fine-pointer devices, its shortcut (`<Keyboard>`). Choosing an item closes the menu, then runs it. Esc closes; focus returns to where it was. The data hooks run only while the menu is open.

- [ ] **Step 1: Failing tests** for `keys.ts`: `isMacLike` true for `MacIntel`, `iPhone`, `iPad`, userAgentData `macOS`; false for `Win32`, `Linux x86_64`, userAgentData `Windows`. `formatShortcut({mod:true,keys:['K']}, true)` → `⌘K`, `(…, false)` → `Ctrl+K`, `({keys:['G','T']}, false)` → `G then T`. `isTypingTarget`: text input, textarea, contenteditable div, `div[role=spinbutton]` → true; button, checkbox input → false. Implement; PASS.
- [ ] **Step 2: Failing tests** for `useShortcuts` (fake timers, `isMacLike` controlled): Ctrl+K opens on non-Mac, Meta+K on Mac, Ctrl+K on Mac does nothing; `g`,`t` → Today route; `g`, 1100 ms, `t` → no navigation; `n` → medNew; `n` typed in a text input → nothing; `n` with focus inside `[role=dialog]` → nothing; Alt+N, Ctrl+N, a repeated `n` → nothing. Implement; PASS.
- [ ] **Step 3: Failing tests** for `useCommands` / `CommandMenu`: typing `his` leaves History; Enter goes to History and closes; Esc closes and focus returns to the previously focused element; with a dose due, a Take item is present and choosing it logs the dose and shows the Undo toast (same as the Next card); with no meds, no Do items. Implement; PASS.
- [ ] **Step 4: Settings.** On fine-pointer devices only (`useMediaQuery('(hover: hover) and (pointer: fine)')`), a "Keyboard shortcuts" section lists the shortcuts with `formatShortcut` and has a Button "Open command menu" (`aria-keyshortcuts` from `ariaKeyshortcuts`). Test: present with the media query matching, absent without.
- [ ] **Step 5: e2e** `commands.spec.ts`: on the Pixel 7 project, Control+K opens the menu (labelled dialog with a search field), typing `meds` + Enter → the Meds h1 is focused; `g` `h` → History; in Add a med, typing `gtn` into the name field stays on the form with the text intact; the open menu passes `expectA11yBothThemes`, `expectTargets48` and `expectNoOverflowAt200`; the Settings shortcuts section is absent (coarse pointer). A `test.describe` with `test.use({ viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false })`: the Settings section is present and shows `Ctrl+K` (Linux runner).
- [ ] **Step 6: Gate**, then commit: `feat(frontend): command menu (Ctrl/⌘ K) and keyboard shortcuts with hints on keyboard devices`.

### Task 7: Docs

**Files:**
- Modify: `docs/DESIGN.md` (a short "UX details" section: device tailoring, motion rules, the `motion` exception, shortcut set and the no-single-key-Take rule), `frontend/README.md` (keyboard shortcuts line)

- [ ] **Step 1:** Write the sections (facts only, matching what Tasks 1–6 built).
- [ ] **Step 2: Gate** (lint/typecheck/test/build), commit: `docs: UX pass (device tailoring, motion, shortcuts)`.

## Owner checklist (after deploy)

iPhone (Home Screen app): open a med's log sheet and swipe it down by the handle (closes), swipe a little (springs back); Close still works. Tab between screens (soft cross-fade; none with Settings → Accessibility → Motion → Reduce Motion on). Cold-open the app: Today shows its title at once, gray rows only if loading is slow. Notch and home indicator never cover a button.

This laptop (Chrome): Ctrl+K opens the command menu; type "his", Enter. Press G then M, then N. Type in the med name field: nothing jumps. Settings shows the Keyboard shortcuts section. Corners look slightly squarer-smooth (Chrome draws squircles).
