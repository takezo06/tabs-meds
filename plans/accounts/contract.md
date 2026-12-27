# Accounts contract (frozen)

Every builder reads this file and its own order in `orders/`. Nothing else is required reading, except the files the order names. The lead writes everything marked **lead** before any builder starts, so every import below already exists and typechecks. Builders replace the bodies of their own stubs. A builder who thinks the contract is wrong stops and reports; it never edits a file it does not own.

## 1. Product rules (settled with the owner)

1. The account is optional. Without one the app works exactly as today.
2. End to end encrypted. The server can never read med names, amounts, doses or history.
3. Username and password. No email, no Google. Email reset waits until the owner has a domain.
4. A recovery code is shown once at sign-up and the person confirms they saved it. It resets the password and unlocks the data. A signed-in device can also set a new password without the old one. Lose the password, the code and every signed-in device: the online copy is gone, meds on a phone stay.
5. One person watches another **one way**. A person who is watched and also watches back has two separate links. No feed, no likes, no public profile.
6. Words: "Your caretakers" (they see my meds) and "People you care for" (I see theirs). "Keeping tabs on" is allowed. Never "watcher", "follower", "friend" or "patient".
7. Finding someone: exact username only. No suggestions, no partial matches. Or a personal link or QR code that carries the username and a key fingerprint.
8. Either side can start. **The person being watched always approves**, and is told first that the caretaker will see all their meds and history. Nothing can be hidden from an approved caretaker.
9. Caretakers look only. No logging, no editing.
10. A caretaker sees today, with yesterday right below it, then older days. Seven days load first. Then a **Load more** button. After it is pressed once, more days load by themselves as the person scrolls near the end. Older days are fetched only when needed. Skeletons show while loading.
11. The People tab shows only when signed in. Search bar on top, then the people you care for with their latest med update, then your caretakers. Today stays only your own.
12. An account works on several devices. Signing in on a device that already has meds keeps both sets. Nothing is deleted silently.
13. The account offer shows once, on Today, when the device has at least one med. New people see it after their first med; existing people see it the next time they open the app. It stays available in Settings.
14. Alerts are opt in per caretaker, by the person being watched. The server learns only that a time slot is logged, never what. The alert goes out 60 to 65 minutes after the dose time and says "hasn't logged", never "missed".
15. Removing a caretaker cuts access at once and changes the encryption key.
16. Deleting an account erases the server copy and keeps the meds on the device.
17. Signed-in "Delete all data" erases this device and signs it out. The online copy stays. "Restore from file" while signed in replaces the meds on every device, and says so.

## 2. Encryption

WebCrypto only. No crypto dependency. Every binary value travels as base64url without padding (`toBase64Url` / `fromBase64Url` from `@tabs-meds/shared`).

| Name | What | Made from |
|---|---|---|
| password master | 32 bytes | PBKDF2-SHA-256, 600,000 iterations, salt = UTF-8 `tabs/1/salt/<username>` |
| recovery code | 125 random bits, Crockford base32, 5 groups of 5 | random |
| recovery master | 32 bytes | HKDF-SHA-256 of the code's 25 characters, salt as above, info `tabs/1/recovery` |
| authKey | 32 bytes, sent to the server | HKDF-SHA-256 of a master, info `tabs/1/auth` |
| wrapKey | 32 bytes, never leaves the device | HKDF-SHA-256 of a master, info `tabs/1/wrap` |
| account key | 32 random bytes | random, sealed once under the password wrapKey and once under the recovery wrapKey |
| identity | ECDH P-256 key pair | random, private key sealed under the account key |
| data keys | 32 random bytes per epoch | random, held in the keyring |
| keyring | JSON `{"v":1,"current":2,"keys":{"1":"..","2":".."}}` | sealed under the account key for me, and under a link key for each caretaker |
| link key | 32 bytes | HKDF-SHA-256 of ECDH(my private, their public), info `tabs/1/link` |

Username in every salt and context is the lowercase username. Usernames never change.

A password is normalized to Unicode NFC before it is stretched, so an accent typed on another keyboard still signs in. HKDF has an empty salt wherever the table names none. Both are fixed for good at release: changing either locks existing accounts out.

**Sealed format:** `1.<epoch>.<iv>.<ciphertext>`. AES-256-GCM, fresh random 12-byte IV per seal, 16-byte tag at the end of the ciphertext. Epoch is `0` for anything not sealed with a data key. The additional data is UTF-8 `1.<epoch>.<context>`, so a sealed value moved to another place fails to open.

| Sealed thing | Context |
|---|---|
| account key under password | `tabs/1/key/<username>/password` |
| account key under recovery | `tabs/1/key/<username>/recovery` |
| private key | `tabs/1/key/<username>/private` |
| my keyring | `tabs/1/key/<username>/keyring` |
| keyring for a caretaker | `tabs/1/grant/<owner accountId>/<caretaker accountId>` |
| piece | `tabs/1/piece/<owner accountId>/<pieceId>/<version>`, the version it will be stored as (`baseVersion + 1`) |

P-256 rather than X25519 because the app supports iOS 16.4 and older Chrome.

**Server storage of secrets:** `authKey` is already a stretched 256-bit value, so the server stores only its SHA-256 (`hashToken`). No password hashing on the Worker: the free plan gives 10 ms of CPU.

**Key checking:** `fingerprint(publicKey)` is base64url SHA-256. A personal link carries it in the URL fragment, which browsers never send to a server. When present it must match the key the server gives, or the app stops with `copy.people.keyMismatch`. Search by username trusts the server for the key, so both people can compare a 30-digit safety code. The first key seen for an account is pinned in `db.contacts`; a later different key is refused.

**What the server can see:** usernames, who is linked to whom, when devices sync, which UTC dates have entries, sizes, and (alerts on only) reminder times and which slots are logged. The privacy text says so in plain words.

**What a dishonest server could still do:** hold changes back, or show a new device or a caretaker an old copy. It cannot pass an old piece off as a new version, because the version is part of what is sealed, and a device ignores any version at or below the one it has.

## 3. Pieces

A piece is one encrypted JSON document. Two kinds:

- `meds`: `{"v":1,"timeZone":"Asia/Manila","meds":[Med,...]}`. Exactly one per account.
- `day-YYYY-MM-DD`: `{"v":1,"logs":[DoseLog,...],"snoozes":[Snooze,...]}`. The date is the **UTC** date of `slotAt`, so travel never moves an entry to another piece.

An emptied day keeps its piece with empty lists. Pieces are never deleted one by one. Rules the review added (order 8):

- Days go up before `meds`. The doses of a deleted med stay in their day pieces, encrypted, and nothing shows them: another device may be bringing that med back, and without its doses a taken one would read as due.
- A device gives its time zone once, and again only after it has moved. Two phones in two zones would otherwise overwrite each other for ever.
- An alert report carries `seq`, how far the device had pulled. The server refuses one that is behind.
- A keyring whose `current` epoch is lower than the stored one is refused, whatever version the server gives it.

`frontend/src/sync/pieces.ts` (**lead**) holds the codec:

```ts
export const MEDS_PIECE = 'meds'
export interface MedsPiece { v: 1; timeZone: string; meds: Med[] }
export interface DayPiece { v: 1; logs: DoseLog[]; snoozes: Snooze[] }
export function dayPieceId(slotAt: number): string                // 'day-2026-12-26', UTC
export function isDayPieceId(id: string): boolean
export function emptyDay(): DayPiece
/** Stable JSON: object keys sorted, undefined dropped, meds by id, logs by medId then slotAt, snoozes by id. */
export function encodePiece(piece: MedsPiece | DayPiece): string
/** Validated with parseBackup's readers. null when malformed. Throws NewerPieceError when v > 1. */
export function decodeMeds(json: string): MedsPiece | null
export function decodeDay(json: string): DayPiece | null
export class NewerPieceError extends Error {}
```

## 4. Shared types: `shared/src/accounts.ts` (**lead**)

```ts
export const ACCOUNT_LIMITS = {
  usernameMin: 3, usernameMax: 20,
  passwordMin: 10, passwordMax: 200,
  maxSyncBodyBytes: 262_144,
  maxPieceChars: 200_000,
  maxPiecesPerPut: 20,
  piecesPerPage: 50,
  maxPiecesPerAccount: 4_000,
  maxDaysPerRead: 9,      // 7 local days touch at most 9 UTC dates with the padding both sides need
  maxCaretakers: 10,      // active or pending, per watched person
  maxPeople: 10,          // active or pending, per caretaker
  maxAlertSlots: 60,
  alertDelayMs: 3_600_000,
} as const

export type Sealed = string
/** a-z first, then a-z 0-9 . _ ; no two separators in a row, none at the end; 3 to 20 characters. */
export function normalizeUsername(text: string): string            // trim, drop one leading '@', lowercase
export function isUsername(value: unknown): value is string        // of an already normalized value
export function isSealed(value: unknown, maxChars: number): value is Sealed
export function isPieceId(value: unknown): value is string         // 'meds' or 'day-' + a real calendar date

export interface Vault {
  accountId: string; username: string; publicKey: string
  wrappedKey: Sealed; sealedPrivateKey: Sealed; sealedKeyring: Sealed; keyringVersion: number
}
export interface CreateAccountRequest {
  username: string; authKey: string; recoveryAuthKey: string; publicKey: string
  wrappedKey: Sealed; recoveryWrappedKey: Sealed; sealedPrivateKey: Sealed; sealedKeyring: Sealed
}
export interface SessionResponse { token: string; vault: Vault }
export interface SignInRequest { username: string; authKey: string }
export interface RecoverRequest { username: string; recoveryAuthKey: string }   // the vault's wrappedKey is then the recovery one
export interface SetPasswordRequest { authKey: string; wrappedKey: Sealed }
export interface SetRecoveryRequest { recoveryAuthKey: string; recoveryWrappedKey: Sealed }

export interface Piece { id: string; version: number; sealed: Sealed; updatedAt: number }
/** `seq` goes up by one with every put that carries a piece: with `more` false, everything up to it has been pulled. */
export interface PullResponse { pieces: Piece[]; cursor: string; more: boolean; keyringVersion: number; seq: number }
export interface PutPiecesRequest { puts: { id: string; baseVersion: number; sealed: Sealed }[] }
export interface PutPiecesResponse { results: ({ id: string; ok: true; version: number } | { id: string; ok: false })[]; seq: number }

export type LinkRole = 'caretaker' | 'person'   // what the OTHER one is to me
export interface LinkView {
  linkId: string; role: LinkRole
  accountId: string; username: string; publicKey: string   // the other one's
  status: 'pending' | 'active'; startedBy: 'me' | 'them'
  alerts: boolean; createdAt: number
  sealedKeyring?: Sealed      // only when role is 'person' and status is 'active'
  lastSyncAt?: number | null  // only when role is 'person' and status is 'active'
}
export interface SearchResponse { accountId: string; username: string; publicKey: string }
export interface CreateLinkRequest { username: string; role: LinkRole; sealedKeyring?: Sealed; keyringVersion?: number }
export interface AcceptLinkRequest { sealedKeyring?: Sealed; keyringVersion?: number }
export interface RemoveCaretakerRequest {
  keyringVersion: number; sealedKeyring: Sealed
  grants: { linkId: string; sealedKeyring: Sealed }[]
}
export interface PersonPiecesResponse { meds: Piece | null; days: Piece[]; lastSyncAt: number | null }

export interface AlertSlot { slotAt: number; done: boolean; holdUntil?: number }
/** `seq`: how far the device had pulled. One that has not seen the newest doses is refused. */
export interface PutAlertsRequest { timeZone: string; rules: TimeRule[]; slots: AlertSlot[]; seq: number }
export interface SessionDeviceRequest { deviceId: string; deviceToken: string }
export interface TakeAlertsResponse { alerts: { linkId: string; username: string; slotAt: number }[] }
```

`ErrorCode` in `shared/src/api.ts` gains `'username_taken' | 'wrong_credentials' | 'conflict' | 'already_linked' | 'limit'`.

## 5. HTTP API

JSON in and out. `Authorization: Bearer <session token>` everywhere except the three marked public. Unknown body fields are a 400 `invalid_body`, as in the existing routes. Body limit 16 KB, except `PUT /v1/sync/pieces` at 256 KB. Every response that carries a token or a vault sends `Cache-Control: no-store`. Nothing logs a username, id, token or body.

| Route | Owner | Body → success | Errors besides 400 and 401 |
|---|---|---|---|
| `POST /v1/accounts` public | 2 | `CreateAccountRequest` → 201 `SessionResponse` | 409 `username_taken`, 429 |
| `POST /v1/sessions` public | 2 | `SignInRequest` → 201 `SessionResponse` | 401 `wrong_credentials` (same for unknown username), 429 |
| `POST /v1/recovery` public | 2 | `RecoverRequest` → 201 `SessionResponse` | 401 `wrong_credentials`, 429 |
| `GET /v1/account` | 2 | → 200 `Vault` | |
| `PUT /v1/account/password` | 2 | `SetPasswordRequest` → 204, ends every other session | |
| `PUT /v1/account/recovery` | 2 | `SetRecoveryRequest` → 204 | |
| `DELETE /v1/session` | 2 | → 204 | |
| `DELETE /v1/account` | 2 | → 204, everything about the account goes | |
| `GET /v1/sync?cursor=` | 3 | → 200 `PullResponse` | |
| `PUT /v1/sync/pieces` | 3 | `PutPiecesRequest` → 200 `PutPiecesResponse` | 409 `limit` |
| `GET /v1/people/search?username=` | 3 | → 200 `SearchResponse` | 404, 429 |
| `GET /v1/links` | 3 | → 200 `{ links: LinkView[] }` | |
| `POST /v1/links` | 3 | `CreateLinkRequest` → 201 `LinkView` | 404, 409 `already_linked`, `conflict`, `limit`, 429 |
| `POST /v1/links/:id/accept` | 3 | `AcceptLinkRequest` → 200 `LinkView` | 404, 409 `conflict` |
| `PUT /v1/links/:id/alerts` | 3 | `{ alerts: boolean }` → 204 | 404 |
| `POST /v1/links/:id/remove` | 3 | `RemoveCaretakerRequest` → 204 | 404, 409 `conflict` |
| `DELETE /v1/links/:id` | 3 | → 204 (cancel, decline, or a caretaker stops) | 404, 409 `conflict` for a watched person's active caretaker: use remove |
| `GET /v1/people/:linkId/pieces?from=&to=&meds=1` | 3 | → 200 `PersonPiecesResponse` | 404 unless I am the active caretaker |
| `PUT /v1/alerts` | 7 | `PutAlertsRequest` → 204 | 409 `conflict` when `seq` is behind the account's |
| `PUT /v1/session/device` | 7 | `SessionDeviceRequest` → 204 | 404 |
| `POST /v1/alerts/inbox/take` | 7 | → 200 `TakeAlertsResponse` | |

Another account's id is always 404, never 403, so responses never reveal what exists.

## 6. Database: `backend/migrations/0002_accounts.sql` (**lead**)

```sql
CREATE TABLE accounts (
  id                   TEXT PRIMARY KEY,
  username             TEXT NOT NULL UNIQUE,      -- normalized
  auth_hash            TEXT NOT NULL,             -- hex SHA-256 of authKey
  recovery_hash        TEXT NOT NULL,
  public_key           TEXT NOT NULL,
  wrapped_key          TEXT NOT NULL,
  recovery_wrapped_key TEXT NOT NULL,
  sealed_private_key   TEXT NOT NULL,
  sealed_keyring       TEXT NOT NULL,
  keyring_version      INTEGER NOT NULL DEFAULT 1,
  seq                  INTEGER NOT NULL DEFAULT 0,
  created_at           INTEGER NOT NULL,
  last_sync_at         INTEGER
);
CREATE TABLE sessions (
  token_hash   TEXT PRIMARY KEY,
  account_id   TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  device_id    TEXT REFERENCES devices(id) ON DELETE SET NULL,
  created_at   INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);
CREATE INDEX sessions_account ON sessions(account_id);
CREATE INDEX sessions_device ON sessions(device_id) WHERE device_id IS NOT NULL;
CREATE TABLE pieces (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  id         TEXT NOT NULL,
  version    INTEGER NOT NULL,
  seq        INTEGER NOT NULL,
  sealed     TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, id)
) WITHOUT ROWID;
CREATE INDEX pieces_seq ON pieces(account_id, seq, id);
CREATE TABLE links (
  id             TEXT PRIMARY KEY,
  owner_id       TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,   -- the person being watched
  caretaker_id   TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  started_by     TEXT NOT NULL CHECK (started_by IN ('owner','caretaker')),
  status         TEXT NOT NULL CHECK (status IN ('pending','active')),
  sealed_keyring TEXT,
  alerts         INTEGER NOT NULL DEFAULT 0,
  created_at     INTEGER NOT NULL,
  UNIQUE (owner_id, caretaker_id),
  CHECK (owner_id <> caretaker_id)
);
CREATE INDEX links_caretaker ON links(caretaker_id);
CREATE TABLE alert_state (
  account_id    TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  revision      INTEGER NOT NULL,          -- the server's own counter, +1 per PUT
  time_zone     TEXT NOT NULL,
  rules_json    TEXT NOT NULL,
  slots_json    TEXT NOT NULL,
  next_slot_at  INTEGER,
  next_check_at INTEGER
);
CREATE INDEX alert_state_check ON alert_state(next_check_at) WHERE next_check_at IS NOT NULL;
CREATE TABLE alert_inbox (
  device_id  TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  link_id    TEXT NOT NULL REFERENCES links(id) ON DELETE CASCADE,
  slot_at    INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (device_id, link_id, slot_at)
) WITHOUT ROWID;
```

## 7. What the lead writes before the swarm starts

Backend: the migration; `Env` gains `AUTH_LIMITER` and `SEARCH_LIMITER` (10 per 60 s each); `wrangler.toml` gains both and the cron `*/5 * * * *`; `app.ts` mounts every route file and applies the 256 KB limit to `/v1/sync/pieces` only; `cron/scheduled.ts` sends `*/5 * * * *` to `runAlerts` and adds sessions unseen for 180 days to the purge; `apiError` accepts 409; `http/session.ts` (`requireSession`, sets `c.var.account = { id, username }` and `c.var.sessionHash`, refreshes `last_seen_at` at most once an hour); `test/helpers/account.ts`:

```ts
export async function makeAccount(username?: string): Promise<{ id: string; username: string; token: string; publicKey: string }>
export async function makeLink(ownerId: string, caretakerId: string, o?: Partial<{ status: 'pending' | 'active'; startedBy: 'owner' | 'caretaker'; alerts: boolean; sealedKeyring: string | null }>): Promise<string>
export function api(path: string, o?: { token?: string; method?: string; body?: unknown }): Promise<Response>   // unique IP each call
```

They insert rows straight into D1, so agents 2, 3 and 7 never need each other's routes.

Frontend, finished: `sync/pieces.ts`; `account/api.ts` (one typed function per route above, named below, on an exported `request` in `sync/api.ts` whose failures also carry `code?: string`); `account/store.ts`; `account/tick.ts`; Dexie version 3; routes `people`, `person` (`/people/:linkId`), `add` (`/add/:username`), `account` (`/account`, `/account/signin`, `/account/recover`); the People tab; the Settings sections; `App.tsx` mounting `<AccountOffer />`; `main.tsx` and `sw.ts` calling the tick; every word in `copy.ts` (sections `account`, `people`, `alerts`); `e2e/helpers.ts` at database version 30; the dependency `uqr` (MIT, no dependencies, QR as SVG, imported lazily).

Frontend, stubs that builders fill: every file listed under "Owns" in the orders, exporting the signatures below with `throw new Error('stub')` or `return null` bodies.

```ts
// account/store.ts (lead, finished; the types live there)
export interface AccountRow {
  key: 'me'; accountId: string; username: string; token: string
  accountKey: string; publicKey: string; privateKey: string
  keyring: Keyring; keyringVersion: number
  cursor: string; lastSyncAt: number | null
  state: 'ok' | 'signedOut' | 'updateNeeded'      // signedOut: the server ended this session; meds stay
  deviceLinked: string | null                      // the push deviceId last sent to PUT /v1/session/device
  alertsSent: string | null                        // the last alert snapshot sent; null when no caretaker link has alerts on
  seen?: number                                    // the server's seq up to which this device has everything
  zoneClaimed?: string                             // the time zone this device last gave the meds piece
}
export interface Keyring { v: 1; current: number; keys: Record<string, string> }
/** base: encodePiece of what was last agreed, null before the first time (version 0). pending: a put sent whose answer is not known yet. */
export interface SyncPieceRow { id: string; version: number; base: string | null; pending?: string }
export interface ContactRow { accountId: string; publicKey: string; nickname?: string }
export const accountsEnabled: () => boolean                 // apiBase() !== ''
export function getAccount(): Promise<AccountRow | undefined>
export function patchAccount(patch: Partial<AccountRow>): Promise<void>       // no-op when signed out
export function useAccount(): AccountRow | null | undefined                   // undefined while loading, null when none
export function clearAccount(): Promise<void>                                 // account, syncPieces, links, contacts; never meds

// db/db.ts version 3 adds
//   account: 'key', syncPieces: 'id', links: 'linkId', contacts: 'accountId'
// account/returnTo.ts (lead, finished): someone who opens a personal link signed out comes back to it after signing in
export function personToAdd(): { username: string; fingerprint?: string } | null
export function openAccount(mode: 'create' | 'signin' | 'recover', person?: { username; fingerprint? } | null): void   // every link or button to an account screen
export function leaveAccount(): void                                          // after success: the person, else Settings

// text/ago.ts (lead, finished)
export function formatAgo(at: number, now: number): string                   // 'just now', '5 min ago', '2 hours ago'

// Settings gains accountOffered: boolean (default false) and sessionToEnd: string | null (default null)

// account/api.ts (lead, finished): all return Promise<ApiResult<T>> and take (…, f?: FetchFn) last
createAccount(body) signIn(body) recover(body) getVault(token) setPassword(token, body) setRecovery(token, body)
endSession(token) deleteAccount(token)
pull(token, cursor) putPieces(token, body)
searchPerson(token, username) listLinks(token) createLink(token, body) acceptLink(token, id, body)
setLinkAlerts(token, id, alerts) removeCaretaker(token, id, body) deleteLink(token, id)
personPieces(token, linkId, { from, to, meds })
putAlerts(token, body) putSessionDevice(token, body) takeAlerts(token)

// account/tick.ts (lead, finished): each step isolated, one run at a time across tabs and the worker (Web Lock)
// Steps: end `settings.sessionToEnd` if set (cleared on 2xx or 401), syncNow, refreshLinks, linkDevice, and reportAlerts ONLY when syncNow returned 'ok'.
export async function runAccountTick(now: number): Promise<void>
export function startAccountTick(): () => void                    // start, online, visible, every 60 s while visible, 2 s after a change to meds, doseLogs or snoozes. Once at page start it sets state 'updateNeeded' back to 'ok': the page may be the new version

// crypto/index.ts (agent 1)
export function deriveFromPassword(username: string, password: string): Promise<{ authKey: string; wrapKey: string }>
export function newRecoveryCode(): string                                    // 'K7QXM-2RT9V-…'
export function normalizeRecoveryCode(text: string): string | null           // accepts spaces, lowercase, O→0, I and L→1
export function deriveFromRecovery(username: string, code: string): Promise<{ authKey: string; wrapKey: string }>
export function newSecret(): string
export function newIdentity(): Promise<{ publicKey: string; privateKey: string }>
export function seal(key: string, context: string, text: string, epoch?: number): Promise<Sealed>
export function open(key: string, context: string, sealed: Sealed): Promise<string>   // throws OpenError
export function epochOf(sealed: Sealed): number
export function linkKey(myPrivateKey: string, theirPublicKey: string): Promise<string>
export function fingerprint(publicKey: string): Promise<string>
export function safetyCode(a: string, b: string): Promise<string>            // same either way round, '12345 67890 …' 6 groups
export class OpenError extends Error {}
export const contexts: { password(u): string; recovery(u): string; privateKey(u): string; keyring(u): string; grant(owner, caretaker): string; piece(owner, pieceId, version): string }

// account/keyring.ts (agent 1)
export function newKeyring(): Keyring
export function sealPiece(account: AccountRow, pieceId: string, version: number, json: string): Promise<Sealed>   // current epoch; version = baseVersion + 1
export function openPiece(ownerId: string, keyring: Keyring, piece: Piece): Promise<string>   // MissingKeyError when the keyring lacks its epoch, else OpenError
export class MissingKeyError extends Error {}
export function refreshKeyring(): Promise<AccountRow | null>                // GET vault, open, store
export function grantFor(account: AccountRow, caretaker: { accountId: string; publicKey: string }, keyring?: Keyring): Promise<Sealed>
export function openGrant(account: AccountRow, person: { accountId: string; publicKey: string; sealedKeyring: Sealed }): Promise<Keyring>
export function nextKeyring(keyring: Keyring): Keyring

// sync/accountSync.ts (agent 4)
export type SyncResult = 'ok' | 'none' | 'signedOut' | 'offline' | 'updateNeeded' | 'failed'
export function syncNow(now: number): Promise<SyncResult>                   // 'none' when no account

// account/session.ts (agent 5)
export type AuthFailure = 'taken' | 'wrong' | 'offline' | 'busy' | 'failed'
export interface SignUpDraft { username: string; code: string }              // agent 5 adds the fields it needs
export function prepareSignUp(username: string, password: string): Promise<SignUpDraft>   // makes keys and the code, sends nothing
export function finishSignUp(draft: SignUpDraft, now: number): Promise<{ ok: true } | { ok: false; reason: AuthFailure }>
export function signInWith(username: string, password: string, now: number): Promise<{ ok: true } | { ok: false; reason: AuthFailure }>
export function recoverWith(username: string, code: string, newPassword: string, now: number): Promise<{ ok: true } | { ok: false; reason: AuthFailure }>
export function changePassword(newPassword: string): Promise<{ ok: true } | { ok: false; reason: AuthFailure }>
export function replaceRecoveryCode(): Promise<{ ok: true; code: string } | { ok: false; reason: AuthFailure }>
export function signOut(): Promise<void>                                    // always works offline
export function deleteMyAccount(): Promise<{ ok: true } | { ok: false; reason: AuthFailure }>

// people/links.ts (agent 6)
export type LinkFailure = 'notFound' | 'already' | 'limit' | 'keyMismatch' | 'offline' | 'busy' | 'failed'
export function refreshLinks(): Promise<void>                               // writes db.links and pins contacts
export function useLinks(): LinkView[] | undefined
export function findPerson(username: string, expectedFingerprint?: string): Promise<{ ok: true; person: SearchResponse } | { ok: false; reason: LinkFailure }>
export function askToCareFor(person: SearchResponse): Promise<LinkOutcome>
export function askToBeMyCaretaker(person: SearchResponse): Promise<LinkOutcome>
export function acceptRequest(link: LinkView): Promise<LinkOutcome>
export function endLink(link: LinkView): Promise<LinkOutcome>               // cancel, decline, stop caring, or remove with a new key
export function setAlerts(link: LinkView, on: boolean): Promise<LinkOutcome>
export type LinkOutcome = { ok: true } | { ok: false; reason: LinkFailure }

// account/alertState.ts (agent 7)
export function linkDevice(): Promise<void>
export function reportAlerts(now: number): Promise<void>
// push/alerts.ts (agent 7)
export interface AlertNote { title: string; body: string; tag: string; url: `/people/${string}` }
export function takeAlertNotes(now: number): Promise<AlertNote[]>

// Components mounted by the lead
features/account/AccountOffer.tsx      export function AccountOffer(): JSX.Element | null     (agent 5)
features/account/AccountSetting.tsx    export function AccountSetting(): JSX.Element | null   (agent 5)
screens/Account.tsx                    export function AccountScreen({ mode }: { mode: 'create' | 'signin' | 'recover' }): JSX.Element  (agent 5)
screens/People.tsx                     export function PeopleScreen(): JSX.Element             (agent 6)
screens/Person.tsx                     export function PersonScreen({ linkId }: { linkId: string }): JSX.Element  (agent 6)
screens/AddPerson.tsx                  export function AddPersonScreen({ username }: { username: string }): JSX.Element  (agent 6)
```

`frontend/src/test/account.ts` (**lead**): `seedAccount(overrides?)` writes a signed-in row, `makeLinkView(overrides?)`, `fakeCrypto` and `fakeKeyring`, drop-ins for `crypto/` and `account/keyring.ts` that seal as readable text, and `textOf(sealed)` to read it. **Agents 4 to 7 mock both in their tests**, as the comment at the top of that file shows: the real ones are being written at the same time. A test that needs accounts on calls `vi.stubEnv('VITE_API_BASE', 'https://api.test')`; the default test and e2e builds have no server. An e2e spec sets `localStorage['tabs-e2e-api-base']` in `page.addInitScript`, as `e2e/reminders.spec.ts` does, and mocks the API with `page.route`. The `seed` helper marks the offer as already shown unless told otherwise.

## 8. Rules for every builder

- Work in the shared worktree on `features/accounts`; the lead turns each order into its own branch and pull request. Edit only the files under "Owns". Never run `git commit`, `git stash`, `git checkout`, `npm install`, a build, or e2e. The lead does those.
- Test first, then code. Run only your own test files: `npx vitest run <files>` in the package you work in. Before reporting, run `npx tsc -b` (frontend) or `npx tsc --noEmit -p .` (backend, shared) and fix errors **in your files**; ignore errors in files you don't own, others are mid-edit. Frontend: `npx oxlint <your files>`.
- Seven agents share this machine: run only your own test files, one run at a time, never the whole suite and never watch mode.
- TypeScript strict, no `any`, no new dependency. Match the comment style of the neighbouring files: say why, not what.
- Time comes from arguments, `useNow()` or `nowForEvent()`. Never `Date.now()` in a component.
- Never log a username, med, id, key, token or body. Log `errorKind(error)` only.
- Every word shown comes from `copy.ts`. A missing string is a contract problem: report it.
- Code the service worker runs (`crypto/`, `account/*.ts`, `sync/*`, `people/links.ts`, `push/*`) uses no DOM and no React outside hooks named `use…`.
- **Report** in this shape and nothing else, at most 150 words: files changed; tests run and their result; anything in your order not done; contract problems.
