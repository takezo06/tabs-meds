<img src="frontend/public/icon.svg" width="96" height="96" alt="Tabs Meds logo">

# Tabs Meds

Took it? Tabs knows.

[![CI](https://github.com/takezo06/tabs-meds/actions/workflows/ci.yml/badge.svg)](https://github.com/takezo06/tabs-meds/actions/workflows/ci.yml)

A calm, free, open-source medication reminder. It is a mobile-first PWA: you add your meds and their times, log each dose with one tap (Taken, Skip or Snooze), and see on Today whether you took it. Reminders come while the app is open and, through web push, when it is closed. Your meds stay on your phone unless you make an account, and then the server holds only an encrypted copy it can't read. The app works offline, uses Undo instead of confirm dialogs, and is built for accessibility (large text and targets, AA contrast in light and dark, labeled icons, no gesture-only actions).

- **Live app:** https://tabs-meds.pages.dev
- **API Worker:** https://tabs-meds-api.somera-jed.workers.dev (`/v1/health` answers `{"ok":true}`)

## Features

- Add a med in three steps: name and amount, schedule, look (shape and color).
- Schedules: every day, specific weekdays, a course with an end date, as needed, or every N hours.
- Today: the next dose with Take and Snooze 10 min, all doses with status (Later, Due now, Missed, Taken, Skipped), as-needed logging.
- Missed-dose screen, Undo toast after every action, History with CSV and printable report export.
- Reminders while open, and web push when closed (content-free pings; the service worker builds the text from local data). Taken and Snooze work from the notification.
- Works offline; data lives on the device (IndexedDB). Installable.
- Optional account: end-to-end encrypted backup and sync across devices, with a username, a password and a recovery code.
- Caretakers: someone you approve can see your meds and history, look only, and can be alerted when a dose hasn't been logged.
- UX pass: screen cross-fade, sheets that follow the finger and close on a swipe, skeleton placeholders on slow loads, command menu (Ctrl+K, or ⌘K on a Mac) with shortcuts on keyboard devices, tabular numbers, balanced headings, smooth corners in Chromium. All motion is off under Reduce Motion. See [docs/DESIGN.md](docs/DESIGN.md) section 9.

## Using it on iPhone

Needs iOS 16.4 or later. Open the live app in Safari, tap Share, then **Add to Home Screen**. Open the app from the Home Screen (web push does not work in a Safari tab), then tap **Turn on reminders** and allow notifications.

## GitHub

- Repo: https://github.com/takezo06/tabs-meds
- Clone and install:

  ```sh
  git clone https://github.com/takezo06/tabs-meds.git
  cd tabs-meds
  npm install
  ```

- **Branches:** `main` is production. Work happens on a branch (for example `features/...` or `fix/...`) and lands through a pull request. The owner merges.
- **CI** (`.github/workflows/ci.yml`, GitHub Actions on Node 22, no secrets, no deploy): runs on pushes to `main`, `a2a-autonomous` and `m1-frontend`, on every pull request, and on demand. Two jobs:
  - `check`: lint, typecheck, unit tests for all workspaces, production build, and a Worker bundle check (`npm run check:bundle -w backend`).
  - `e2e`: installs Chromium and runs the Playwright tests (`npm run test:e2e`); on failure it uploads the Playwright report.
- **Issues:** report bugs and ideas in [GitHub Issues](https://github.com/takezo06/tabs-meds/issues). Please do not put real medication details in an issue.

## Repo layout

| Path | What's inside |
|---|---|
| [`frontend/`](frontend/) | The app people use (React, Vite, React Aria Components, Dexie, PWA). See [frontend/README.md](frontend/README.md) |
| [`backend/`](backend/) | Cloudflare Worker (Hono, D1, cron every minute, VAPID web push). See [backend/README.md](backend/README.md) |
| [`shared/`](shared/) | Pure TypeScript used by both: schedule logic and API types |
| [`scripts/`](scripts/) | `check-live.mjs`: read-only smoke check of the deployed site and Worker |
| [`docs/`](docs/) | Brand, design decisions and plans (see below) |
| [`.github/workflows/`](.github/workflows/) | CI |

## Requirements

- Node 22 (what CI and `scripts/check-live.mjs` use) and npm. The repo is an npm workspace: `frontend`, `shared`, `backend`.
- For the end-to-end tests: a Playwright browser. First time only: `npx playwright install chromium` (on Linux, `npx playwright install --with-deps chromium`).
- A Cloudflare account, only to deploy.

## Develop

Run from the repo root:

```sh
npm install
npm run dev          # app dev server, http://localhost:5173
npm run lint
npm run typecheck
npm run test:accounts # two people against the real Worker on a throwaway local database
npm test             # unit tests in all workspaces (backend runs in local workerd, no account needed)
npm run test:e2e     # phone-sized browser tests with accessibility checks (builds first)
npm run build        # production build with service worker
```

Other scripts: `npm run check:bundle -w backend` (bundle the Worker without deploying), `npm run check:live` (see Deploy), `npm run deploy:backend`. Running the Worker locally for closed-app reminders is described in [frontend/README.md](frontend/README.md) "Run it".

**Full gate before a PR:**

```sh
npm run lint && npm run typecheck && npm test && npm run test:e2e && npm run build
```

## Deploy

Free tier only: the app on Cloudflare Pages, the API on a Worker. Steps are in [frontend/README.md](frontend/README.md) "Deploy" and [backend/README.md](backend/README.md) "Deploy (free tier)"; deploying the Worker needs the owner's Cloudflare account and the VAPID key pair. A production build needs `VITE_API_BASE` (the Worker's https address). `frontend/.env.production` holds it, and a build guard (`frontend/src/build/`) fails a production build without it, so reminders can't ship switched off. After a deploy, run `npm run check:live`: it checks the live site and Worker (GET and OPTIONS only) and exits 1 if any check fails.

## Docs

- [docs/BRAND.md](docs/BRAND.md): name, voice, visual brand
- [docs/DESIGN.md](docs/DESIGN.md): decisions, API and privacy model, UX details
- [docs/PLAN.md](docs/PLAN.md): push backend plan and checklist
- [docs/PLAN-frontend.md](docs/PLAN-frontend.md): frontend plan
- [docs/PLAN-ux.md](docs/PLAN-ux.md): UX pass plan
- [docs/design/GUIDELINES.md](docs/design/GUIDELINES.md): final visual design

## License

AGPL-3.0-only, see [LICENSE](LICENSE). Font: Atkinson Hyperlegible Next (SIL Open Font License 1.1).
