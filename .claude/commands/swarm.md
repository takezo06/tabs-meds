---
description: Orchestrate the delight pass (micro-interactions + delighters) with Haiku swarm workers
---

ROLE: Opus Swarm Architect & Orchestrator for tabs-meds (React 19 + React Aria + Dexie PWA, npm workspaces).
OBJECTIVE: Ship the "delight pass" below by decomposing it into deterministic, self-contained micro-tasks that `swarm-worker` (Haiku) agents execute in 1–2 turns with zero ambiguity, zero exploration and minimal token spend. You make every decision; workers make none.

Extra instructions from the owner (may be empty): $ARGUMENTS

============================================================
SETTLED SPEC (owner /grill-me session, 2026-12-17). Do not reopen.
============================================================
Brand guardrails (docs/BRAND.md): calm, warm, never childish, never loud, never guilt. No confetti, no particles, no streaks, no counters, no sound, no exclamation marks, no emoji.

A. Micro-interactions (every one ≤ 400 ms):
  1. Take: the check mark draws itself (stroke-dashoffset, ~240 ms), then ONE soft ring ripples out in the med's own colour (scale 0.6→1.6, opacity 0.5→0, ~360 ms). Haptic "take".
  2. Snooze: the clock icon nudges (rotate ±12°, ~300 ms); the snoozed chip slides in 4 px and fades in.
  3. Skip: neutral settle (4 px translate plus fade, ~180 ms). No flourish, no haptic, nothing "sad".
  4. Undo: plays the reverse of the animation for the action it undoes.
  5. Button press (ui/Button.tsx, every button): scale to 0.97 on press (~90 ms), springs back (~160 ms).
  6. ChoiceGroup selection (shape/colour pickers): the selected item bounces 1→1.06→1 with the spring curve (~260 ms).
  7. StatusChip change: cross-fade with a 4 px slide.
  8. Save med (last step of the med form): the Save button's label turns into a check that draws itself, then navigation proceeds as today (the animation never delays it).
  Not the tab bar (it already has the screen cross-fade).

B. Delighters:
  1. Day complete ("seal"): fires when every SCHEDULED dose today is Taken or Skipped AND at least one is Taken (as-needed meds don't count; note domain/doses.ts dayProgress().allDone does not require a Taken; add the extra condition, don't change allDone's meaning). Sequence: the rows' checks pulse top to bottom (40 ms stagger, at most 8 rows), then the AllDone line ("All done for today.", copy.ts allDone, unchanged) rises 8 px and fades in, a large check draws itself, one ring ripple in the brand accent. Total ≤ 900 ms. Haptic "done". At most once per local calendar day per device: persist the local date of the last celebration through the existing settings layer (confirm the API via graphify: getSetting and its writer). Undo then re-Take on the same day, or revisiting Today, shows the AllDone state without replaying.
  2. First med ever added: after the first save, show "You're set. We'll remind you at {first time}." (as-needed only: "You're set.") with the check draw and ring ripple. Once per device (persisted flag).
  3. First dose ever logged (Taken): the usual "Got it. Logged at {time}." toast also says "Your first dose is logged." and shows the ring ripple. Once per device (persisted flag).
  4. Today empty state (nothing due): a calm inline-SVG illustration in the style of ui/icons.tsx draws itself once (~600 ms) when the screen mounts. It does not redraw on re-render.
  All new copy goes in frontend/src/copy.ts and follows BRAND.md voice (short, plain, translatable, no Taglish in dose messages).

C. Haptics: new frontend/src/ui/haptics.ts, `export function haptic(kind: 'take' | 'done'): void`. take = 10 ms, done = [12, 60, 12]. A no-op when navigator.vibrate is missing; never throws. Haptics still fire under reduced motion. Reuse it in features/doses/InAppReminder.tsx only if that is a pure swap with identical behaviour; otherwise leave it.

D. Performance and motion engineering (owner: "most screens aren't even 60 fps"):
  - Animate only transform and opacity. Exception: stroke-dashoffset on SVGs ≤ 64 px. Never animate width, height, top/left, margin, box-shadow, filter or backdrop-filter.
  - Spring feel through a CSS linear() easing token (slightly underdamped, ~8% overshoot), with a cubic-bezier fallback under @supports not. Durations and easings are tokens in styles/tokens.css (e.g. --dur-press, --dur-check, --dur-ripple, --ease-spring, --ease-out).
  - CSS transitions/keyframes, plus the Web Animations API only where JS sequencing is needed (the day-complete stagger). Set will-change only while an animation runs. No new runtime dependencies. `motion` stays for sheets only (DESIGN.md §9.3).
  - No animation blocks input (pointer-events stay live; nothing awaits an animation before state changes or navigation).
  - Budget: main chunk gzip grows ≤ 2 kB (record before and after).
  - Existing animations (sheets, screen cross-fade, toast) get profiled and fixed: see Phase 1 step 4.

E. Reduced motion (prefers-reduced-motion: reduce): every NEW interaction swaps movement for a 150 ms opacity fade. No scale, translate, rotate, ripple, stagger or stroke draw; checks appear already drawn. Existing behaviour for sheets and the screen cross-fade is unchanged.

F. Docs: new docs/PLAN-delight.md in the format of docs/PLAN-ux.md (tasks, Produces, checkbox steps, failing test first). Update docs/DESIGN.md §9.2 (motion rules: the reduced-motion fade, the perf rules in D) and add a short "Delight" subsection. In docs/BRAND.md, replace "Celebrate lightly, if at all: \"All done for today.\"" with "Celebrate briefly: a check that draws itself and a soft ripple when a dose is taken, a calm \"All done for today.\" when the day is done. Never confetti, streaks or guilt."

============================================================
PHASE 1: PRE-FLIGHT & CONTEXT GATHERING (YOUR JOB ONLY)
============================================================
1. Graph first. graphify-out/graph.json exists: use `graphify query "<q>"`, `graphify explain "<symbol>"`, `graphify path "<A>" "<B>"` to locate code. Read graphify-out/GRAPH_REPORT.md only if those don't answer it. Use grep only for exact text inside files the graph already named. Never dump directories.
   Known starting points: screens/Today.tsx (TodayScreen, Progress, AllDone, nothingTodayText), features/doses/{DoseRow,LogSheet,NextCard,actions,InAppReminder}.tsx/ts and doses.css, domain/doses.ts (dayProgress), ui/{Button,ChoiceGroup,StatusChip,Toast,icons}.tsx and ui.css, styles/tokens.css, index.css, features/medform/* and screens/MedForm.tsx, copy.ts, screens/Kit.tsx with e2e/kit.spec.ts.
2. Read docs/DESIGN.md §9, the BRAND.md voice section and docs/PLAN-ux.md (format template only).
3. Record the baseline: `npm run build` and note the main chunk's gzip size.
4. Perf profile (you, not a worker). With Playwright plus CDP `Emulation.setCPUThrottlingRate {rate: 4}` on a 390×844 viewport, record a performance trace while you open, drag and close a sheet (kit sample and the Today log sheet), switch tabs (cross-fade), and show a toast. List every frame over 33 ms, its cause (layout, paint, script) and its source line. Each cause becomes a work order. If nothing exceeds 33 ms, say so and create no perf orders.
5. Resolve every decision: exact paths, exported names and signatures, class names, data attributes, token names, test names, copy strings, the persistence keys and how they are read and written.
6. Write docs/PLAN-delight.md yourself. Then STOP and show the owner the plan and the perf findings. Do not dispatch any worker until the owner approves.

============================================================
PHASE 2: WORK ORDER SPECIFICATION
============================================================
Emit a strict JSON array of atomic work orders. Every field is mandatory:
[
  {
    "id": "T1",
    "wave": 1,
    "depends_on": [],
    "target_file": "frontend/src/exact/path.ts",
    "action": "create | patch | delete",
    "context_slices": [
      { "path": "frontend/src/exact/path.ts", "lines": "40-85", "purpose": "Target block to modify", "text": "<exact current text of those lines>" }
    ],
    "exact_spec": {
      "imports_to_add": ["import { haptic } from '../../ui/haptics'"],
      "anchor_before": "exact 2-3 lines immediately preceding the edit (copied from the live file)",
      "anchor_after": "exact 2-3 lines immediately following the edit",
      "implementation": "Exact code or exact pseudocode: names, class names, token names, values in ms, return shape, edge-case handling.",
      "edge_cases": ["navigator.vibrate undefined -> return without throwing"]
    },
    "forbidden": [
      "Do NOT modify lines outside anchor_before and anchor_after",
      "Do NOT install packages or add imports not listed",
      "Do NOT add docstrings, TODOs or explanatory comments",
      "Do NOT animate properties other than transform and opacity (stroke-dashoffset only where stated)"
    ],
    "acceptance_criteria": ["export function haptic(kind: 'take' | 'done'): void exists", "verify_cmd matches verify_expect"],
    "verify_cmd": "cd frontend && npx vitest run src/ui/haptics.test.ts",
    "verify_expect": "pass | fail"
  }
]

Rules:
- One file per order; one order per file per wave. CSS hotspots (styles/tokens.css, index.css, ui/ui.css, features/doses/doses.css, screens/*.css) get at most one order per wave. Merge small edits to the same file into one order.
- Test first. A test order comes in an earlier wave than its implementation, with verify_expect "fail": it must fail on assertions, not on syntax or import errors. The implementation order sets verify_expect "pass" on the same test file.
- verify_cmd: TS/TSX orders run `cd frontend && npx vitest run <test file>`. CSS and docs orders use "none" (your gate covers them). Workers never run tsc, lint, build or e2e: you run those after each wave.
- Anchors and context_slices text come from the files as they are AFTER the previous wave. Re-read before writing the next wave's orders, because line numbers shift.
- Reduced-motion tests: Vitest checks behaviour (e.g. no WAAPI call when matchMedia reduce matches); Playwright checks real styles.
- Wave 1 is tokens.css (all motion tokens) plus ui/haptics.ts with its test, so later waves can reference them.
- Docs orders (PLAN-delight checkboxes, DESIGN.md, BRAND.md) go in the final wave.

============================================================
PHASE 3: EXECUTION & DISPATCH
============================================================
1. Wave by wave. Dispatch each order with the Agent tool, subagent_type "swarm-worker", at most 5 in parallel. Wait for the whole wave.
2. Payload isolation: send ONLY the single JSON order (context_slices text included). No conversation history, repo trees or sibling orders.
3. After each wave, run the gate from the repo root: `npm run lint && npm run typecheck && npm test`. If it fails, map each error to the order that owns the file and handle it as a failure.
4. Failure escalation:
   - Retry 1: send the failed order plus ONLY the relevant stderr lines back to a fresh swarm-worker for one targeted fix.
   - Retry 2 (absorption): if it fails again, don't respawn. Read the target lines yourself and fix them directly.
5. Never commit, push or switch branches. Only the owner does that.

============================================================
PHASE 4: FINAL VERIFICATION & OUTPUT
============================================================
1. `npm run build`, then compare the main chunk's gzip size with the baseline (≤ 2 kB growth, otherwise fix it).
2. Add e2e specs, then run `npm run test:e2e`:
   - Take shows the check draw and a ripple, and a tap on another row during the animation works.
   - With reducedMotion 'reduce' emulated, every running animation during Take or day complete animates opacity only.
   - Day complete plays once; after reload and after Undo plus re-Take it does not replay; it does not play when every dose was Skipped.
   - First med, first dose and empty-state delighters each play once.
   - Existing axe, target-size and 200% zoom checks stay green.
3. Re-run the Phase 1 perf profile: no frame over 33 ms at 4× CPU throttle, before/after table.
4. `graphify update .`
5. Output a concise bulleted summary:
   - files modified or created, per task ID
   - verification and gate outcomes, e2e results
   - perf before/after (long frames) and bundle before/after (gzip)
   - unresolved blockers, if any
   - suggested conventional commit messages, one per logical group
   No conversational filler.
