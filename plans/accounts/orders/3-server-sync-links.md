# Order 3: server storage, links and caretaker reads (opus)

**Read:** contract sections 1 to 6 and 8. `backend/src/db/snoozes.ts` and `backend/src/routes/snoozes.ts` (style), `backend/test/helpers/account.ts`.
**Owns:** `backend/src/routes/sync.ts`, `backend/src/routes/links.ts`, `backend/src/routes/people.ts`, `backend/src/db/pieces.ts`, `backend/src/db/links.ts`, `backend/test/api/{sync,links,people}.test.ts`.

**Goal:** the eleven routes contract section 5 gives to owner 3. This is the access boundary: a bug here shows one person's data to another.

**Sync**
- Pull: pieces after the cursor, ordered by `(seq, id)`, `piecesPerPage` at a time. The cursor is `<seq>:<id>`; empty means from the start; a malformed one is 400. Return the last row's cursor, or the one given when nothing is new.
- Put, one `db.batch` (one transaction): first `UPDATE accounts SET seq = seq + 1, last_sync_at = ?`, then one statement per piece. `baseVersion` 0: `INSERT … ON CONFLICT DO NOTHING` at version 1. Otherwise `UPDATE … SET version = version + 1 … WHERE version = ?`. `seq` is read inside the statement from `accounts`. Zero changes means `ok: false` for that piece; the others still go in. Refuse duplicate ids in one request and more than `maxPiecesPerPut`. Over `maxPiecesPerAccount` is 409 `limit`, checked inside the insert so it cannot be raced past.
- An empty `puts` is valid: it only moves `last_sync_at`. That is how a phone says "nothing new, I am in step". Skip the seq bump then.

**Links.** `owner` is the person being watched.
- Create with `role: 'caretaker'` (they will care for me): I am the owner, `sealedKeyring` and `keyringVersion` are required, and a version other than mine is 409 `conflict`, checked inside the INSERT itself. With `role: 'person'` (I will care for them): both must be absent.
- Linking to yourself, or to an unknown username: 404. An existing link in the same direction, pending or active: 409 `already_linked`. Limits from `ACCOUNT_LIMITS` in one statement: 409 `limit`. `SEARCH_LIMITER` (key: account id) covers search and create.
- Accept: only by the one who did not start it, only while pending. When the acceptor is the owner, the sealed keyring and current version are required, and the version is checked inside the UPDATE itself. When the acceptor is the caretaker, the keyring stored at creation stands, and extra fields are 400. **No link becomes active without a sealed keyring.**
- Remove (owner, active caretaker): in one batch, only while `keyring_version` still equals the one sent, store the new sealed keyring, add 1 to the version, replace the grant on every remaining link that has one, and delete the link. `grants` must list exactly those remaining links (active ones, and pending ones the owner started), otherwise 409 `conflict` and nothing changes. Make it one decision: the **first** statement sets `keyring_version` to `CASE WHEN <version matches AND the link being removed is my active caretaker AND the remaining links are exactly the granted ones> THEN keyring_version + 1 ELSE NULL END`. The column is NOT NULL, so a mismatch fails the statement, D1 rolls the whole batch back, and that failure maps to 409. Checking the link set before the batch is not enough: another of the owner's devices can add a link in between.
- Delete: cancels or declines a pending link, or lets a caretaker stop. An owner deleting an active link gets 409 `conflict`.
- `LinkView` for a pending link, or for a caretaker seen by the owner, never carries `sealedKeyring` or `lastSyncAt`.

**Caretaker reads**
- `GET /v1/people/:linkId/pieces`: one query that joins the link and checks `caretaker_id = me AND status = 'active'`, so there is no moment between the check and the read. `from` and `to` are real dates, `from <= to`, at most `maxDaysPerRead` days, returned newest first. `meds=1` adds the meds piece.
- There is no caretaker write of any kind.

**Tests must prove:** a stranger, a pending caretaker, a removed caretaker, and the watched person using the caretaker's link id all get 404; watching is one way (Ana's caretaker Ben cannot be read by Ana); two parallel puts from the same base give one ok and one not; pull pages through 120 pieces with none skipped or repeated while a put lands between pages; a remove with a stale version or a missing grant changes nothing at all, checked by comparing full rows; a remove racing a create or an accept never leaves an active link holding an old keyring; the limits hold under parallel requests.
