# backend

Cloudflare Worker for Tabs Meds push reminders (M2a, see `../docs/DESIGN.md` §6). Hono, D1 and Cron Triggers on the Workers **Free** plan.

Without an account the server stores only push subscriptions, reminder times and time zones. With one it also stores encrypted data it can't read (`../docs/DESIGN.md` §6.10). It never sees med names or doses, and its logs carry counts and error class names only.

## Layout

- `src/app.ts`, `src/routes/`, `src/http/`: the API (`/v1/health`, `/v1/vapid-public-key`, `/v1/devices` registration, subscription, rules, snoozes, delete)
- `src/routes/{accounts,sync,links,people,alerts}.ts`: accounts, encrypted sync, caretakers and alerts
- `src/push/`: VAPID JWT signing (WebCrypto) and content-free pings
- `src/cron/`: the minute sweep (`* * * * *`), the caretaker alerts (`*/5 * * * *`) and the daily purge (`0 3 * * *`)
- `src/db/`: D1 queries. `migrations/`: the schema
- `scripts/generate-vapid.ts`: prints a VAPID key pair

## Local development

```bash
cp backend/.dev.vars.example backend/.dev.vars   # never commit .dev.vars
npm run vapid -w backend                         # paste the private JWK into .dev.vars,
                                                 # the public key into VAPID_PUBLIC_KEY in wrangler.toml
npm run db:migrate:local -w backend
npm run dev -w backend                           # wrangler dev on http://localhost:8787
curl http://localhost:8787/v1/health             # {"ok":true}
```

To try the Cron jobs locally, start the dev server with `npx wrangler dev --test-scheduled` (in `backend/`), then:

```bash
curl "http://localhost:8787/__scheduled?cron=*+*+*+*+*"   # minute sweep
curl "http://localhost:8787/__scheduled?cron=0+3+*+*+*"   # daily purge
```

Tests: `npm test -w backend` (Vitest in the Workers runtime, with a local D1).

## Deploy (free tier)

All of these are free. Deploying needs the owner's Cloudflare account.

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

Once the app is deployed on Pages too (frontend/README.md "Deploy"), run `npm run check:live`. On a first deploy the Worker goes first, so checks 1 and 5 (the app's bundle and service worker) fail until then. It reads the Worker URL from `frontend/.env.production`; pass `-- --api <url>` (`npm run check:live -- --api https://tabs-meds-api.<account>.workers.dev`) only if that file is missing.

`VAPID_PRIVATE_KEY` is a Wrangler secret. It never goes in the repo, `wrangler.toml` or a committed fixture. If `VAPID_PUBLIC_KEY` is empty or does not match the private key, the sweep sends nothing and logs `{"sweep":{"error":"VapidConfigError"}}`.
