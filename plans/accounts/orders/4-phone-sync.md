# Order 4: phone sync and merge (opus)

**Read:** contract sections 1, 3, 7, 8. `frontend/src/sync/pieces.ts`, `frontend/src/account/{store,api,tick}.ts`, `frontend/src/data/{meds,logs,snoozes,backup}.ts`, `frontend/src/domain/types.ts`, `frontend/src/test/{db,account}.ts`.
**Owns:** `frontend/src/sync/accountSync.ts`, `frontend/src/sync/merge.ts`, `frontend/src/sync/accountSync.test.ts`, `frontend/src/sync/merge.test.ts`.

**Goal:** `syncNow(now)`: this device and the online copy agree, nothing is lost, and the existing data functions stay untouched. They know nothing about sync: changes are found by comparing the tables with `syncPieces.base`, what both sides last agreed on.

**One run**
1. No account: `none`. State `signedOut` or `updateNeeded`: return it, no request.
2. Pull pages from the stored cursor until `more` is false. Ignore a piece whose version is at or below the stored one (my own put coming back, or a replay). `keyringVersion` above mine: `refreshKeyring()`. Open each piece with `openPiece`. `MissingKeyError`: refresh once and try again; still missing means stop, write nothing, leave the cursor, return `offline`. A piece whose key is present but which will not open or decode is skipped and logged by kind, its base kept, left out of step 4, and **never overwritten**. `NewerPieceError`: state `updateNeeded`, stop, write nothing.
3. Apply the whole pull, every page, in **one** Dexie transaction over `meds`, `doseLogs`, `snoozes`, `syncPieces` and `account`, the `meds` piece first. Today must never show a med before its logs: a taken dose would read Due now, and someone could take it twice. For each piece: build the local piece, `merge(base, local, remote, pending)`, write the result to the tables, store the **remote** as the new base with its version, drop `pending`. The final cursor moves in the same transaction. Decryption happens before it: awaiting crypto inside would end it.
   When the merge adds a med, also write that med's rows from every stored base into the tables, in the same transaction.
4. Build every local piece, all from one read. A day piece is the table rows **plus the base's rows whose med is in neither the tables nor the `meds` base**: this device has not received that med yet, so its logs are not deletions. (A med that is in the `meds` base but not in the tables was deleted here, and its logs go with it.) Put the pieces whose `encodePiece` differs from their base, with the base's version (0 when none). The `meds` piece goes first and **alone**; days follow only after it is accepted, at most 20 pieces and 200 kB per request. Store the text as `pending` before each request. `ok`: the sent text becomes the base with the new version and `pending` goes, whatever the tables hold by then. Not `ok`: `pending` goes, back to step 2. No answer: `pending` stays. At most 5 rounds, then `failed`; the next tick goes on.
5. When the pull or merge changed meds: `enqueue({ kind: 'putRules' }, now)`, so this phone's reminders follow a med added on another device. For every snooze the merge removes from the tables: `enqueue({ kind: 'deleteSnooze', … }, now)`, or this phone still rings for it.
6. Nothing to put: one empty put when `lastSyncAt` is over 10 minutes old, so caretakers see "Updated". Store `lastSyncAt = now` **only after a put the server accepted**, empty ones included. Set after every run, it would never get old and the empty put would never go out.

**The account can change under a run.** Sign-out, Delete all data and a new sign-in do not wait for the tick's lock. Every transaction that writes first reads `account` again and stops, writing nothing, unless `accountId` and `token` are those the run began with.

First run on a device with meds: no base, so the merge is a union and both sets stay (rule 12).

**`merge.ts`, pure, three-way, by key** (meds by id, logs by `medId|slotAt`, snoozes by id)
- Changed on one side only: that side wins, deletions included.
- Deleted on one side, changed on the other: the change wins.
- Both changed a med: field by field against the base; a field changed on both sides takes the remote value. `status` and `periods` together are **one** field: merged apart, a finished med could get an open period back and keep producing doses with no reminders.
- Both have a log for one slot: `taken` beats `skipped`; two `taken` keep the earlier `at`; still equal, the smaller id. Which device runs the merge must not matter: `merge(b, x, y)` and `merge(b, y, x)` agree for logs.
- No base and the same id on both sides: remote wins for meds, the log rule for logs.
- `pending`, per key: when the remote value of a key equals the one in `pending` (absent equals absent), the lost put did arrive, so `pending`'s value is the base for that key. Without this, Taken, a lost answer, then Undo would come back as Taken.
- After a merge, a log or snooze whose med is not in the tables stays in the base but is not written to the tables (steps 3 and 4 bring it back or keep it).
- `[medId+slotAt]` is unique in `doseLogs`: delete the losing log before adding the winner.
- A snooze whose slot now has a log is dropped.
- `timeZone` in the meds piece is `deviceTimeZone()` of the device that last changed the piece. A differing zone alone is a change only when the device is a phone holding `settings.device`: a laptop elsewhere must not flip it.

**Failures:** 401 sets state `signedOut` and deletes nothing. Offline or a 5xx: `offline`. One run at a time comes from the tick's lock; do not add another.

**Tests must prove** (with `fakeCrypto` and a small in-memory server as `FetchFn`, two databases simulated by saving and swapping table contents): two devices converge to equal tables after offline edits on both, for 200 seeded random sequences of add, edit, finish, delete, log, undo, snooze; a dose taken on A and skipped on B ends taken on both; a wiped server piece cannot delete local data; an undo right after a sync travels; a put refused by version merges and goes through; a crash between pull and put (throw in the fake) loses nothing on the next run; an unreadable piece is never overwritten; the first sign-in keeps both sets; a write by the person during a put is not lost; a day that arrives before its med keeps its logs online and shows them once the med arrives; a put whose answer is lost, then Undo, stays undone (and the reverse: an Undo whose answer is lost, then Taken, stays taken); sign-out, Delete all data, or signing in as someone else during a run writes nothing afterwards and uploads no deletions; a failed key refresh leaves the cursor, and the next run gets the piece; no moment shows a med without its pulled logs; finish on one device and a schedule edit on the other never leaves a finished med with an open period; with the app left open, an empty put goes out about every 10 minutes.
