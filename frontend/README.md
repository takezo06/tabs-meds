# frontend

The Tabs Meds PWA: React + Vite + TypeScript, mobile first, works offline.

| Folder | What's inside |
|---|---|
| `src/App.tsx` | App shell and the bottom tabs (People shows only when signed in) |
| `src/domain/` | Med and dose types, schedule and status logic (no UI) |
| `src/db/` | Local storage (IndexedDB via Dexie) |
| `src/notify/` | Reminder interface: in-app while open, web push when closed |
| `src/sync/` | API client and the outbox that sends rules and snoozes when online |
| `src/sw.ts`, `src/push/` | Service worker: turns a content-free ping into a notification; Taken and Snooze work without opening the app |
| `src/data/` | Reads and writes of meds, doses, snoozes and settings |
| `src/crypto/`, `src/account/` | Encryption, keys, sign-in and the account's regular sync |
| `src/people/` | Caretakers and the people you care for |
| `src/screens/`, `src/features/` | Screens and their parts |
| `src/features/commands/` | Command menu (Ctrl/⌘ K) and keyboard shortcuts |
| `src/ui/` | Shared pieces: sheet (swipe to close), toast, skeletons, screen cross-fade (`viewTransition.ts`) |
| `src/build/` | Build guard: a production build fails without a valid https `VITE_API_BASE` |
| `src/styles/tokens.css` | Colors, type sizes and spacing. Change brand values here only. |
| `src/test/` | Unit test setup |
| `e2e/` | Phone-sized browser tests + accessibility checks |
| `e2e-live/` | Two people against the real Worker (`npm run test:accounts` at the root) |
| `public/` | Icons and static files |

## Keyboard shortcuts

On any device with a keyboard: **Ctrl+K** (**⌘K** on a Mac) opens the command menu; **G** then **T / M / H / P / S** goes to Today, Meds, History, People (signed in) or Settings; **N** opens Add a med. They are off while typing and inside dialogs. No key takes or snoozes a dose: in the menu, Take and Snooze run only when highlighted or pressed, after a short settle. On devices with a mouse or trackpad, Settings lists the shortcuts and the menu shows hints. Details: [docs/DESIGN.md](../docs/DESIGN.md) section 9.

## Run it

```bash
npm install                 # once, at the repo root
npm run dev                 # http://localhost:5173, in-app reminders only
npm test                    # unit tests (all workspaces)
npm run test:e2e            # phone-sized browser tests (builds first)
```

First time running e2e: `npx playwright install chromium` (on Linux CI: `npx playwright install --with-deps chromium`).

Without `VITE_API_BASE` the app is fully usable and reminds while it is open. To try closed-app reminders locally, run the Worker too:

```bash
cp backend/.dev.vars.example backend/.dev.vars      # once: the private key (npm run vapid -w backend)
npm run db:migrate:local -w backend
# APP_ORIGIN is the page origin below; VAPID_PUBLIC_KEY is the public half of the same key pair.
# Passed with --var: they override wrangler.toml's production values for this local run (.dev.vars only needs the private key).
(cd backend && npx wrangler dev --test-scheduled \
  --var APP_ORIGIN:http://localhost:4173 --var VAPID_PUBLIC_KEY:<public key>)   # http://localhost:8787
VITE_API_BASE=http://localhost:8787 npm run build -w frontend -- --mode localworker   # a non-production mode: the guard only checks production builds
npm run preview -w frontend                          # http://localhost:4173
curl "http://localhost:8787/__scheduled?cron=*+*+*+*+*"   # run the minute sweep by hand
```

Push delivery goes through the browser's push service (Google's for Chrome), so the machine needs internet even when everything else is local.

## Deploy (free: Cloudflare Pages + the Worker)

Logged in with `npx wrangler login`. Run the commands from the repo root unless a step says otherwise.

1. **Worker first**, following backend/README.md "Deploy (free tier)": create the D1 database (`npx wrangler d1 create tabs-meds`, then put its `database_id` in `backend/wrangler.toml`), make a key pair (`npm run vapid -w backend`), set the `VAPID_PRIVATE_KEY` secret (`npx wrangler secret put VAPID_PRIVATE_KEY`, in `backend/`) and `VAPID_PUBLIC_KEY`, apply the D1 migrations (`npm run db:migrate:remote -w backend`), and set `APP_ORIGIN = "https://tabs-meds.pages.dev"` in `backend/wrangler.toml`. Then `npm run deploy -w backend` and note its URL, `https://tabs-meds-api.<account>.workers.dev`.
2. **Pages project**, once: `npx wrangler pages project create tabs-meds --production-branch main`
3. **Build** against the Worker: `npm run build -w frontend`. The Worker's URL comes from `frontend/.env.production` (`VITE_API_BASE=…`, committed: it is public); if the Worker's address changes, edit that file. `VITE_API_BASE=https://tabs-meds-api.<account>.workers.dev npm run build -w frontend` still overrides it. A production build without a valid https `VITE_API_BASE` fails on purpose, so reminders can't ship switched off.
4. **Upload** to production: `npx wrangler pages deploy frontend/dist --project-name tabs-meds --branch main`. Without `--branch main`, a deploy from any other git branch is a preview at another address, which `APP_ORIGIN` does not allow. Then run `npm run check:live`: it must print PASS six times.
5. **Check on a phone**: open https://tabs-meds.pages.dev, install it (Add to Home Screen), add a med a few minutes ahead, turn on reminders, lock the phone and wait for the ping. Press **Taken** on the notification and see it on Today.

iPhone needs iOS 16.4 or later, and the app opened from the home screen: Safari tabs can't get web push. Every later deploy is steps 3 and 4, then `npm run check:live`. If the site moves to another address, change `APP_ORIGIN` and redeploy the Worker, or the browser blocks its requests.

Keep the VAPID key pair. A new pair makes every phone's subscription stale: their pings fail and the Worker drops them, while the app still says reminders are on. After changing it, everyone has to turn reminders on again.
