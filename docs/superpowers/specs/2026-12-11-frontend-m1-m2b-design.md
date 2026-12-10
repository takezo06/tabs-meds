# Frontend design: M1 core loop + M2b push client

Date: 2026-12-11. Extends [DESIGN.md](../../DESIGN.md) §4 (app behaviour) and §6.9 (client contract). Where this file is silent, DESIGN.md and [BRAND.md](../../BRAND.md) rule.

## Intent

The backend (M2a) is live-ready. Now the app people actually touch: add a med, see today, log a dose in one tap, and get a reminder on time even when the app is closed. Core promise: **certainty**, "did I take it?" answered in under a second. UX is the hook: calm, fast, never naggy.

## Goals

- **Phase 1 (M1):** the local core loop of DESIGN.md §4. Onboarding, Today, Meds, History with export, Settings, Taken / Skip / Snooze with Undo, missed-dose handling, offline, installable PWA, in-app reminders.
- **Phase 2 (M2b):** push client per §6.9. Service worker, outbox, subscription flow, permission screen, iPhone Add to Home Screen guide.
- After phase 1 the app is usable on its own; phase 2 adds closed-app reminders.

## Non-goals

Account offer, E2EE backup/sync (M3); Android native (M2c); Filipino translation; tapering schedules; deploying (owner runs a runbook).

## Anti-goals

Server learns med names; reminders stop silently; guilt or nagging (walls of missed doses, sounds, permanent banners); small grey text; anything that looks templated or AI-generated.

## Decisions (owner, 2026-12-11)

| # | Decision |
|---|---|
| Scope | One plan, two phases: M1 tracks in parallel, then M2b tracks after M1 merges. |
| Schedule engine | The frontend uses `shared/` (`slotsOnDate`, `localToUtc`, time helpers). The med → `TimeRule[]` converter lives in `shared/`. `LocalTime`/`LocalDate` move to `shared/`. One source of truth with the server. |
| Routing | Small hand-written router on `history.pushState`: `/today`, `/meds`, `/history`, `/settings`, plus onboarding, add/edit med and the missed-dose screen. No router library. |
| Visuals | Build to `docs/design/brand-kit.html` and `docs/design/GUIDELINES.md`. Accessibility wins conflicts. Open copy is drafted in the BRAND.md voice, marked `DRAFT`, in one copy file. |
| Design quality | Every UI task invokes the `no-ai-slop` and `web-design-guidelines` skills before and after building. |
| Export | Printable report = print-styled page + `window.print()`. CSV = `Blob` download. No libraries. |
| Workflow | Integration branch `m1-frontend` from `main`; tracks in git worktrees; TDD; CI green after each push; one PR to `main`, owner merges. |
| Tests | Vitest + Testing Library (logic, components); Playwright + axe per screen and for interaction details; one hands-on Claude in Chrome pass at the end of each phase. |
| Deploy | Runbook only (Cloudflare Pages + Worker `APP_ORIGIN`). Owner runs it. |
| Remove a med | **Finish** (to Finished, history kept, restart in one tap) and **Delete** (med + history, Undo for a few seconds, at the bottom of the edit screen). |
| Backup | Settings: **Save a backup file** / **Restore from file** (JSON of meds + logs, on device). |
| Theme | System / Light / Dark, default System. |
| Time format | Setting: Device default / 12-hour / 24-hour, default Device default. |
| Donations | One config constant; the Donate row is hidden while it's empty. |
| Med added mid-day | Slots before the med's creation moment don't count (never born Missed). |
| Schedule edit | Applies from now. Logged doses unchanged. Past unlogged slots of the old schedule today drop out. |
| Missed-dose screen | Only doses missed in the last 24 h, one at a time, plus **Review later** (dismisses all). Older misses appear quietly in History and can be logged late with the real time. |
| Notification actions | Android: **Taken** and **Snooze 10 min** act without opening the app (log locally in the service worker, queue the snooze). iPhone: tap opens Today, or the missed screen if the window passed. |
| In-app reminder | Banner with **Take** / **Snooze** + vibration where supported. No sound. |
| Reminders off | One calm line on Today, "Reminders are off · Turn on", dismissible for 7 days. Settings always shows reminder state. |

## Approaches considered

- **A. Local-first React app on Dexie, shared schedule engine, hand router (chosen).** Few dependencies, the phone and server can't disagree, works offline by construction.
- B. Add a router and state library (TanStack Router/Query, Zustand). More structure, but more weight and little gain for ~8 screens with a local DB that already gives live queries (`dexie-react-hooks`).
- C. Frontend computes its own slots. Faster to start, but risks the phone and the server firing at different times (DST, intervals). Rejected.

## Shape of the build (for the planner)

- **Domain:** `doses.ts` derives today's doses (status Later / Due now / Missed / Taken / Skipped) from meds + logs + `now`, using `shared/`. An injectable clock ticks every 30 s.
- **Data:** Dexie v2 migration for any type changes (`createdAt` on Med for the mid-day rule; settings table). Outbox table already exists.
- **Screens:** app shell + bottom tabs; Today; Add/edit med (3 steps); Meds (active / as needed / finished); History + export; Settings (theme, time format, reminders, backup, about/donate, delete all data); missed-dose screen; toasts with Undo.
- **Notifier:** `InAppNotifier` (phase 1), `WebPushNotifier` (phase 2) behind the existing `Notifier` interface.
- **Phase 2:** `VITE_API_BASE`; API client using the `shared/` types; outbox flusher (online events + app start, retry with backoff, revisions for rules); subscription flow; service worker `push` (±2 min match, one grouped notification, fallback "Time to check your meds."), `notificationclick`, actions, `pushsubscriptionchange`; time zone change → `PUT rules`; permission screen + iPhone install guide.

## Left to the builder

Component breakdown, file layout, Undo duration (~6 s), toast placement, exact Dexie indexes, outbox backoff numbers, the CSS architecture on top of `tokens.css`, the wording of DRAFT copy.
