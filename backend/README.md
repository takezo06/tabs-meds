# backend

Cloudflare Worker for Tabs Meds. Arrives in **M2** (see `../docs/DESIGN.md`).

Planned contents:

- `src/index.ts`: Worker API (register a push subscription, update reminder times, snooze)
- `src/cron.ts`: per-minute Cron Trigger that sends content-free push pings
- `migrations/`: D1 (SQLite) schema
- `wrangler.toml`: Cloudflare config. Secrets (the VAPID private key) go in `wrangler secret`, never in the repo.

The server only ever stores push subscriptions, reminder times and time zones. It never sees med names or doses.
