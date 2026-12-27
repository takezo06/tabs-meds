<div align="center">

<img src="frontend/public/icon.svg" width="104" height="104" alt="Tabs Meds logo: a white pill with a check on a teal tile">

# Tabs Meds

**Took it? Tabs knows.**

A calm, free medication reminder that works offline and keeps your meds private.

[![CI](https://github.com/takezo06/tabs-meds/actions/workflows/ci.yml/badge.svg)](https://github.com/takezo06/tabs-meds/actions/workflows/ci.yml)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-0E6E8C)](LICENSE)

### [Open the live app →](https://tabs-meds.pages.dev)

[Features](#features) · [How it works](#how-it-works) · [Engineering](#engineering) · [Run it](#run-it) · [Docs](#docs)

<img src="docs/images/hero.webp" width="100%" alt="Three phones: a missed dose with Take it now and Skip, Today with the next dose due, and All done for today in dark mode">

</div>

## Why

"Did I take it already?" is a small question with real consequences. Tabs Meds answers it the moment you open the app. No ads, no guilt, and no account unless you want one.

## Features

<table>
<tr>
<td width="33%" align="center"><img src="docs/images/schedule.webp" width="240" alt="Choosing how often to take a med: every day, some days, every few hours or as needed"></td>
<td width="33%" align="center"><img src="docs/images/history.webp" width="240" alt="History in dark mode, with each past day's doses and the time they were taken"></td>
<td width="33%" align="center"><img src="docs/images/caretaker.webp" width="240" alt="A caretaker's view of mom's doses today and yesterday"></td>
</tr>
<tr>
<td valign="top"><b>Fits real schedules</b><br>Every day, certain weekdays, every few hours, a course with an end date, or as needed.</td>
<td valign="top"><b>A history you can use</b><br>Look back day by day, then export a printable report or a CSV.</td>
<td valign="top"><b>Family can help</b><br>Someone you approve can see your doses and get an alert when one isn't logged.</td>
</tr>
</table>

- **One tap to log.** Take, skip or snooze. Tapped the wrong one? Undo it.
- **Reminders when the app is closed.** Take or snooze right from the notification, where the phone supports it.
- **Works offline.** Your meds stay on your device unless you make an account.
- **Optional account.** End-to-end encrypted backup and sync across devices.
- **Made to be read.** Large text and buttons, strong contrast in light and dark, and no action that needs a gesture.

<details>
<summary><b>Install it on an iPhone</b></summary>

<br>

Needs iOS 16.4 or later.

1. Open [the live app](https://tabs-meds.pages.dev) in Safari.
2. Tap Share, then **Add to Home Screen**.
3. Open Tabs from the Home Screen. Reminders don't work in a Safari tab.
4. Tap **Turn on reminders** and allow notifications.

</details>

## How it works

The server knows **when** to wake your phone, but never **why**. It sends an empty ping, and your phone writes the reminder from its own data.

```mermaid
sequenceDiagram
    participant P as Phone
    participant S as Server
    participant N as Push service
    P->>S: Reminder times only, no med names
    Note over S: Checks every minute
    S->>N: Empty ping
    N->>P: Wakes the app
    Note over P: Reads its own data and shows<br/>"Time for Metformin, 1 tablet"
```

With an account, meds and history are encrypted on the phone before they are sent. The password never leaves the device, so the server can't read them. What it can still see, such as usernames and sync times, is written down in the [accounts spec](docs/ACCOUNTS.md).

## Engineering

| Challenge | Approach |
|---|---|
| **Reminders must not quietly stop** | The server holds the schedule's rules, not a list of dates, so pings continue even if the app isn't opened for weeks. |
| **Phone and server must agree on time** | Both run the same TypeScript schedule code, including time zones and daylight saving. |
| **Taps must survive bad signal** | Changes save on the device first, then wait in an outbox that is safe to retry. |
| **Private by design** | AES-256-GCM, ECDH P-256 and PBKDF2 through the browser's WebCrypto, with no crypto library. Removing a caretaker changes the key. |
| **Free to run** | Everything fits Cloudflare's free plan: Pages, a Worker, D1 and Cron Triggers. |

**Tested end to end.** About 2,500 unit tests, plus 134 phone-sized browser tests that include automated accessibility checks. CI runs them on every pull request.

**Built with**

| Part | Tools |
|---|---|
| App | React 19, TypeScript, Vite, React Aria Components, Dexie (IndexedDB), Motion, Workbox |
| Server | Cloudflare Workers, Hono, D1, Cron Triggers, Web Push (VAPID) |
| Tests | Vitest, Playwright, axe |

## Run it

You need Node 22 and npm.

```sh
git clone https://github.com/takezo06/tabs-meds.git
cd tabs-meds
npm install
npm run dev
```

Open http://localhost:5173. The app is fully usable without the server; reminders then show only while it is open.

<details>
<summary><b>All commands</b></summary>

<br>

Run these from the repo root.

| Command | What it does |
|---|---|
| `npm run dev` | Starts the app |
| `npm run build` | Production build with the service worker |
| `npm run lint` | Lints the app |
| `npm run typecheck` | Checks types in every workspace |
| `npm test` | Unit tests in every workspace, no Cloudflare account needed |
| `npm run test:e2e` | Phone-sized browser tests (builds first) |
| `npm run test:accounts` | Two people against the real Worker, on a throwaway local database |
| `npm run check:bundle -w backend` | Bundles the Worker without deploying |
| `npm run check:live` | Read-only check of the deployed app and Worker |
| `npm run deploy:backend` | Deploys the Worker |

Before the first browser test, run `npx playwright install chromium`. On Linux, add `--with-deps`.

Before a pull request:

```sh
npm run lint && npm run typecheck && npm test && npm run test:e2e && npm run build
```

To try closed-app reminders locally, follow [frontend/README.md](frontend/README.md#run-it).

</details>

<details>
<summary><b>Deploy your own</b></summary>

<br>

You need a Cloudflare account and a VAPID key pair. The free plan is enough.

1. Deploy the Worker: [backend/README.md](backend/README.md).
2. Deploy the app: [frontend/README.md](frontend/README.md).
3. Run `npm run check:live`. It exits with an error if any check fails.

A production build needs the Worker's address in `VITE_API_BASE`, kept in `frontend/.env.production`. Without it the build fails on purpose, so reminders can't ship switched off.

</details>

<details>
<summary><b>Project layout</b></summary>

<br>

| Folder | What's inside |
|---|---|
| [`frontend/`](frontend/) | The app |
| [`backend/`](backend/) | The API, the minute-by-minute reminder job and the database schema |
| [`shared/`](shared/) | Schedule logic and API types used by both |
| [`scripts/`](scripts/) | Live check and the two-person account test |
| [`docs/`](docs/) | Design decisions, accounts spec and brand |

</details>

## Docs

| Read | For |
|---|---|
| [Design](docs/DESIGN.md) | Product decisions, the push system, privacy and motion |
| [Accounts](docs/ACCOUNTS.md) | Encryption, sync, caretakers, API and database |
| [Brand](docs/BRAND.md) | Voice, tone and accessibility rules |
| [Visual guidelines](docs/design/GUIDELINES.md) | Logo, color, type and status styles |

## Contributing

Bug reports and ideas are welcome in [Issues](https://github.com/takezo06/tabs-meds/issues). Please leave out real medication details. Code changes go on a branch and land on `main` through a pull request.

Tabs Meds helps you remember. It doesn't give medical advice, so ask your pharmacist or doctor about your meds.

## License

[AGPL-3.0](LICENSE). The typeface is Atkinson Hyperlegible Next, under the SIL Open Font License 1.1.
