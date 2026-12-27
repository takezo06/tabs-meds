# Order 0: lead (before and after the swarm)

## Before: make seven independent jobs

1. Branch `features/accounts` from `origin/main` in this worktree. Record the baseline: main chunk, `sw.js` and CSS gzip sizes, unit test counts, all green.
2. Write everything contract section 7 marks **lead**, finished parts with tests, and every builder stub.
   - `apiBase()` empty (the normal e2e build and phase 1 builds) means `accountsEnabled()` is false: no offer, no People tab, no Settings section, no tick. Existing specs stay untouched by accounts.
   - Tab order: Today, Meds, History, People, Settings. `index.css`: the grid takes its column count from the number of tabs; with five tabs that no longer fit, wrap to 3 + 2 with every tab still at least 48 px, and no clipping at 200 % text. Lucide `users` icon.
   - Shortcut `G` then `P` goes to People, only while signed in. Add it to `keys.ts`, `useShortcuts.ts`, `commands.ts` and the Settings list.
   - Settings: `<AccountSetting />` sits first, above Reminders. Delete all data calls `signOut()` first whenever an account row exists, in **every** state (`signedOut` and `updateNeeded` too), so no sync base outlives the data (rule 17). The privacy and data notes change by whether the person is signed in.
   - `sw.ts`: on push, run `runAccountTick` for at most 4 s first (so a dose taken on another device is known), then show alert notes from `takeAlertNotes`, then the person's own reminder. If there is an alert and no own dose is due, show only the alert. Every push still shows at least one notification. After Taken or Snooze, run the tick again. After every tick in the worker call `flushOutbox(now)`: its own triggers exist only in a page, and a med pulled in while the app is closed needs its reminder. `noteData` accepts `/people/<uuid>` as a url.
   - The tick queues nothing itself: `syncNow` calls `enqueue({ kind: 'putRules' }, now)` when meds changed (order 4).
3. Copy, all of it, in BRAND.md's voice. No em dashes, no exclamation marks, no "they missed". Use the wording in the canvas and in the orders exactly.
4. Gate: `npm run lint && npm run typecheck && npm test`. Commit as the contract commit and push `features/accounts`. Builders start from it.

## During

Dispatch orders 1 to 7 in one message, all in parallel. Each builder gets this and nothing more: the absolute worktree path, `plans/accounts/contract.md`, its order file, and for 5 and 6 the instruction to load the `apple-design` and `no-ai-slop` skills and to keep to the brand kit. Orders 1 to 4 run on `opus`, 5 to 7 on `sonnet`.

While they run, the lead writes `scripts/e2e-accounts.mjs` and `frontend/e2e-live/accounts.spec.ts` (below). A failed order goes back once to the same agent with only the failing output. After a second failure the lead fixes it.

## After

1. Gate again, then one branch and one pull request per order. Each branch starts at the contract commit and holds only the files that order owns, added by name:

   | Order | Branch |
   |---|---|
   | 1 | `accounts-1-encryption` |
   | 2 | `accounts-2-server` |
   | 3 | `accounts-3-sync-links` |
   | 4 | `accounts-4-phone-sync` |
   | 5 | `accounts-5-account-ui` (on top of 1: its browser tests use the real encryption) |
   | 6 | `accounts-6-people` (on top of 1, for the same reason) |
   | 7 | `accounts-7-alerts` |
   | 8 | `accounts-8-review` (all seven merged, then the review fixes, the live journey and the docs) |

   Each pull request targets `features/accounts`, not `main`: alone, a task still leans on the others' stubs, so `main` never gets half of the feature. One last pull request takes `features/accounts` to `main`. The owner merges all of them. The lead tests everything joined in the shared worktree before that.
2. **Live journey**, against the real Worker on local D1 (`wrangler dev --test-scheduled`, throwaway VAPID keys, build mode `localworker`), two browser contexts, Ana and Ben:
   Ana adds Metformin → the offer shows once → creates an account → confirms the code → Ben signs up from Ana's personal link → asks to care for Ana → Ana is told what he will see and approves → Ben sees today and yesterday → Ana takes a dose → Ben sees Taken within 60 s → Load more fetches older days (assert one request, and none before the press) → Ana signs in on a second context that already has Vitamin D and both meds show in both → Ana removes Ben → Ben's next read is a 404 and his screen says so → Ana recovers with the code after signing out everywhere.
   Then read the local D1 file and assert that `Metformin` appears nowhere in it.
3. Full `npm run test:e2e`, `npm run build`, `npm run check:bundle -w backend`. Main chunk may grow by at most 25 kB gzip, `sw.js` by at most 12 kB; `uqr` must be its own chunk.
4. Send order 8 (review) to a fresh agent. Fix what it finds, test first.
5. Look at every new screen in Chrome at 390 px, light and dark, 200 % text.
6. Docs: `DESIGN.md` (M3 row, privacy model, sections 6.10 accounts and 6.11 alerts, the sixth server fact list), `BRAND.md` (keeping tabs on is allowed, account and caretaker lines, caregiver mode done), `README.md`, `frontend/README.md`, `backend/README.md`. `check-live.mjs` gains one check: `GET /v1/account` without a token is a 401.
7. `graphify update .`

The lead pushes the branches and opens the pull requests (asked for by the owner). Merging and deploying are the owner's. Deploy order: `npm run db:migrate:remote -w backend`, `npm run deploy -w backend`, then the Pages build and deploy, then `npm run check:live`. Old app versions keep working against the new Worker.
