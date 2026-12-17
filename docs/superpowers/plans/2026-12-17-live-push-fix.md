# Live push fix Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Also use superpowers:systematic-debugging for Task 1 and Task 4: evidence before fixes. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Closed-app reminders work on the live app (`https://tabs-meds.pages.dev`) on Android Chrome and on an installed iPhone app, and a build that can't reach the backend can never ship again.

**Architecture:** No design change. The live frontend was built without `VITE_API_BASE`, so `apiBase()` is `''`, `useNotifier()` returns `inAppNotifier` (`frontend/src/notify/notifier.ts:34`), and every phone reports reminders as "unsupported". The fix is to point the production build at the Worker, add a guard that fails a production build missing that URL, check that the live Worker itself is healthy, and then confirm delivery on real phones.

**Tech Stack:** Vite env files, Wrangler 4, Playwright, `curl`, `wrangler tail`.

**Spec:** [DESIGN.md](../../DESIGN.md) §6 and §6.9, [frontend/README.md](../../../frontend/README.md) "Deploy", [backend/README.md](../../../backend/README.md) "Deploy (free tier)".

## Evidence so far (2026-12-17, read-only checks of the live site)

- `https://tabs-meds.pages.dev/assets/index-YL5sPUj2.js` contains `function ee(){return``}`: `apiBase()` compiled to an empty string.
- `GET https://tabs-meds.pages.dev/v1/vapid-public-key` → `200 text/html` (the app shell, not the API).
- The live `sw.js` does have the `push` and `notificationclick` handlers, so the service worker is not the first suspect.
- Unknown until Task 1: the Worker's URL, whether it is deployed, whether `VAPID_PRIVATE_KEY` is set and pairs with `VAPID_PUBLIC_KEY` in `backend/wrangler.toml`, whether D1 is migrated, whether the Cron runs.

## Global Constraints

- Free plan only. No new services or dependencies.
- The Worker URL is public (it's in every request the app makes), so it may be committed. `VAPID_PRIVATE_KEY`, tokens and push endpoints are never committed, printed in full, or put in a log or report.
- Deploys touch the owner's Cloudflare account: the agents prepare the exact commands, and **the owner runs them** (or explicitly approves each one in the session).
- No frontend behaviour or copy changes beyond what this plan names.
- Every task ends green: `npm run lint && npm run typecheck && npm test` at the root.

## Review Focus

1. **The build guard must not break local dev, unit tests, CI or the e2e build.** Only `vite build` in production mode needs a URL; `vite`, `vitest` and `--mode e2e` keep working without it. Pinned in Task 2.
2. **A wrong (not just missing) URL**, such as a typo or `http://localhost:8787` left in a production build, must also fail the guard. Pinned in Task 2.
3. **Phones that already "turned on" nothing:** after the fix, Settings and the Today line must offer **Turn on** on a phone that used the broken build. No stale state should claim they're on. Pinned in Task 4.
4. **CORS:** the Worker's `APP_ORIGIN` must be exactly `https://tabs-meds.pages.dev` (no trailing slash). A preflight from that origin must succeed, and a request from any other origin must not. Pinned in Task 1.
5. **iPhone:** push only works in the installed app (Home Screen) on iOS 16.4+, and Apple's push service rejects VAPID JWTs whose `sub` it dislikes. A 403 `BadJwtToken` shows up only in `wrangler tail`. Pinned in Task 4.

---

## Swarm layout

```
Task 1 (lead + owner: live Worker check) ──┬── Task 2 (agent A: build guard)      ─┐
                                           └── Task 3 (agent B: live smoke script) ─┴── owner redeploys ── Task 4 (lead + owner: real phones) ── PR
```

- Branch: `fix/live-push` from `main`. Agents A and B each work in their own worktree (`.worktrees/fix-a`, `.worktrees/fix-b`, created outside the sandbox) and touch different files.
- Tasks 2 and 3 can start as soon as Task 1 has the Worker URL.
- Finish: `gh pr create --base main --head fix/live-push`. The owner merges.

---

## Task 1: Check the live Worker (lead, with the owner)

**Files:** none (findings go in the PR description).

- [x] **Step 1: Find the Worker URL.** The owner runs, in `backend/`: `npx wrangler deployments list` and `npx wrangler whoami` (the account's `workers.dev` subdomain). URL = `https://tabs-meds-api.<subdomain>.workers.dev`. If there are no deployments, the Worker was never deployed: the owner follows backend/README.md "Deploy (free tier)" first.
- [x] **Step 2: Health and key.** `curl -s $API/v1/health` → `{"ok":true}`. `curl -s $API/v1/vapid-public-key` → `{"key":"BJb3xe…"}`, equal to `VAPID_PUBLIC_KEY` in `backend/wrangler.toml`.
- [x] **Step 3: Secret and database.** The owner runs `npx wrangler secret list` (expect `VAPID_PRIVATE_KEY` listed) and `npx wrangler d1 migrations list tabs-meds --remote` (expect no pending migrations). The private key itself is never shown.
- [x] **Step 4: Key pair matches.** If there's any doubt that the secret pairs with the public key (for example, the keys were regenerated), the owner regenerates **both** with `npm run vapid -w backend`, puts the new private key in the secret and the new public key in `wrangler.toml`, then redeploys. Matching can't be checked without exposing the secret, so regenerating is the safe path.
- [x] **Step 5: CORS (Review Focus 4).**
  ```bash
  curl -si -X OPTIONS $API/v1/devices -H 'Origin: https://tabs-meds.pages.dev' -H 'Access-Control-Request-Method: POST' | grep -i access-control-allow-origin   # echoes the origin
  curl -si -X OPTIONS $API/v1/devices -H 'Origin: https://evil.example' -H 'Access-Control-Request-Method: POST' | grep -ci access-control-allow-origin   # 0
  ```
- [x] **Step 6: Cron.** The owner runs `npx wrangler tail --format pretty` for 2 minutes and expects a `{"sweep":{...}}` line every minute. No line means the Cron triggers aren't registered: redeploy the Worker.
- [x] **Step 7: Record the results.** Write down the URL and a pass/fail for each step for the PR. Any failure is fixed here (owner commands) before Task 4.

## Task 2: Production build guard and the production URL (agent A)

**Files:**
- Create: `frontend/.env.production` (`VITE_API_BASE=<Worker URL from Task 1>`)
- Modify: `frontend/vite.config.ts` (the guard)
- Modify: `frontend/README.md` ("Deploy" step 3: the URL now comes from `.env.production`; `VITE_API_BASE=… npm run build` still overrides it)
- Test: `frontend/src/build/apiBaseGuard.test.ts`, with the guard extracted to `frontend/src/build/apiBaseGuard.ts`

**Interfaces:**
- Produces: `export function checkApiBase(mode: string, command: 'build' | 'serve', value: string | undefined): string | null`, which returns an error message, or `null` when OK. Called from `defineConfig(({ mode, command }) => …)` with `loadEnv(mode, cwd, 'VITE_')`; a non-null result `throw`s, so the build fails.

- [x] **Step 1: Write the failing tests**
```ts
it.each([
  ['production build, unset', 'production', 'build', undefined],
  ['production build, empty', 'production', 'build', '  '],
  ['production build, localhost', 'production', 'build', 'http://localhost:8787'],
  ['production build, not https', 'production', 'build', 'http://tabs-meds-api.x.workers.dev'],
  ['production build, not a URL', 'production', 'build', 'tabs-meds-api'],
])('%s → error', (_l, mode, cmd, v) => { expect(checkApiBase(mode, cmd as 'build', v)).toMatch(/VITE_API_BASE/) })
it.each([
  ['production build, https', 'production', 'build', 'https://tabs-meds-api.x.workers.dev'],
  ['dev server, unset', 'development', 'serve', undefined],
  ['e2e build, unset', 'e2e', 'build', undefined],
  ['e2e build, localhost', 'e2e', 'build', 'http://localhost:8787'],
])('%s → ok', (_l, mode, cmd, v) => { expect(checkApiBase(mode, cmd as 'build', v)).toBeNull() })
```
- [x] **Step 2: Run and see them fail.** Run: `npm test -w frontend -- src/build`. Expected: FAIL (module not found).
- [x] **Step 3: Implement** `checkApiBase` and wire it into `vite.config.ts`. Only `mode === 'production' && command === 'build'` is checked. A valid value parses with `new URL`, uses `https:` and has a hostname that isn't `localhost` or `127.0.0.1`.
- [x] **Step 4: Prove the guard end to end.**
  Run: `mv frontend/.env.production $TMPDIR/ && npm run build -w frontend; echo "exit $?"; mv $TMPDIR/.env.production frontend/`. Expected: a non-zero exit and a message naming `VITE_API_BASE`.
  Run: `npm run build -w frontend && grep -l "workers.dev" frontend/dist/assets/*.js`. Expected: one match (the URL is in the bundle).
  Run: `npm run test:e2e -w frontend`. Expected: PASS (the e2e build is unaffected; Review Focus 1).
- [x] **Step 5: Commit**
```bash
git add frontend/.env.production frontend/vite.config.ts frontend/src/build frontend/README.md
git commit -m "fix(frontend): production build targets the Worker and fails without a valid VITE_API_BASE"
```

## Task 3: Live smoke check script (agent B)

A repeatable check that the owner, or CI on demand, can run after any deploy. It catches this bug, and a broken Worker, in seconds.

**Files:**
- Create: `scripts/check-live.mjs` (Node 22, no dependencies)
- Modify: root `package.json`: add `"check:live": "node scripts/check-live.mjs"`
- Modify: `frontend/README.md`, `backend/README.md`: one line after the deploy steps: "Then run `npm run check:live`."

**Interfaces:**
- Produces: `node scripts/check-live.mjs [--app https://tabs-meds.pages.dev] [--api <url>]`. `--api` defaults to the value in `frontend/.env.production`. It prints one `PASS`/`FAIL` line per check and exits 1 if any check fails.

Checks, in order:
1. The app's `index.html` loads, and its main bundle contains the `--api` URL (catches today's bug).
2. `GET $API/v1/health` → `{"ok":true}`.
3. `GET $API/v1/vapid-public-key` → `key` equals `VAPID_PUBLIC_KEY` in `backend/wrangler.toml`.
4. A CORS preflight from the app origin echoes it; one from `https://evil.example` doesn't.
5. `GET $APP/sw.js` is JavaScript and contains `addEventListener("push"` or `` addEventListener(`push` ``.

- [x] **Step 1: Write the script with a `--self-test` flag** that runs checks 1–5 against a local fake (a `node:http` server on a random port, serving a tiny `index.html`, a bundle, `/v1/health`, `/v1/vapid-public-key`, CORS and `sw.js`). The self-test must report one PASS for each check, then flip each fake answer and report that check as FAIL.
- [x] **Step 2: Run it.** Run: `node scripts/check-live.mjs --self-test`. Expected: all expected PASS/FAIL lines and exit 0.
- [x] **Step 3: Run it against the live site** (read-only GETs and OPTIONS). Run: `npm run check:live`. Expected now, before the redeploy: check 1 FAILS and the rest PASS (if Task 1 passed). Record the output.
- [x] **Step 4: Commit** — `git commit -m "chore: npm run check:live verifies the deployed app and Worker"`

## Owner: redeploy (after Tasks 2 and 3 are merged into `fix/live-push`)

```bash
npm run build -w frontend
npx wrangler pages deploy frontend/dist --project-name tabs-meds
npm run check:live     # every check PASS
```

## Task 4: Real phones (lead, with the owner)

**Files:** possibly `frontend/src/notify/webPush.ts` or `backend/src/push/*`, but only if a step below finds a second bug. Any such fix is test-first, in the owning area, and in its own commit.

- [ ] **Step 1: Watch the server.** The owner runs `npx wrangler tail --format pretty` in `backend/` for the whole task.
- [ ] **Step 2: Android (Chrome).** Open the app, which loads the new service worker. Settings → Reminders should say **Off** with **Turn on**, not "not supported" (Review Focus 3). Add a med 3 minutes ahead and turn reminders on. Expect `POST /v1/devices` 201 and `PUT …/rules` 200 in tail. Lock the phone. At the minute: a notification with **Taken** / **Snooze 10 min**. Tap Taken, open the app, and the dose is logged.
- [ ] **Step 3: iPhone (iOS 16.4+).** In Safari: Share → Add to Home Screen. Open **Tabs** from the Home Screen (not Safari), add a med 3 minutes ahead, turn reminders on and close the app. At the minute: a notification. Tap it and the app opens on Today.
- [ ] **Step 4: If a phone gets nothing,** read the sweep line in tail. `sent: 1`: the push service accepted it, so suspect the phone: notification settings, Focus or battery saver, then the service worker. `removed: 1` or failures: the push service rejected it, so run `sendPing` locally against the endpoint class (FCM `fcm.googleapis.com`, Apple `web.push.apple.com`) and read the status and body. For Apple 403 `BadJwtToken`, check the JWT `sub` (`https://tabsmeds.app`), `aud` = endpoint origin and `exp` ≤ 24 h (Review Focus 5). Fix the root cause with a failing test first (superpowers:systematic-debugging).
- [ ] **Step 5: Snooze and the in-app path.** Snooze from the Android notification. A second ping should arrive 10 minutes later, and tail should show the snooze.
- [ ] **Step 6: PR.** `gh pr create --base main --head fix/live-push`, with the Task 1 results, the `check:live` output before and after, and what happened on each phone.
