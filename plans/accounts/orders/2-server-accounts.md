# Order 2: server accounts and sign-in (opus)

**Read:** contract sections 1, 4, 5, 6, 8. `backend/src/routes/devices.ts` (style), `backend/src/http/*.ts`, `backend/test/helpers/account.ts`.
**Owns:** `backend/src/routes/accounts.ts` (exports `accounts`, `sessions`, `recovery`, `account`, `session` as mounted in `app.ts`), `backend/src/db/accounts.ts`, `backend/test/api/accounts.test.ts`, `backend/test/api/sessions.test.ts`.

**Goal:** the eight routes contract section 5 gives to owner 2.

**Details**
- Validate everything: `isUsername(normalizeUsername(x))`; `authKey` and `recoveryAuthKey` are base64url of exactly 32 bytes; `publicKey` is base64url of exactly 65 bytes starting with `0x04`; sealed values pass `isSealed(value, 4096)`.
- Store `hashToken(authKey)`, never the key. The token is `newToken()`, stored hashed. Tokens appear in one response only.
- Sign-up is one `db.batch`: account and session. A taken username is found by the UNIQUE constraint, not by a check first, so two sign-ups at once cannot both win. Answer 409 `username_taken`.
- Sign-in and recovery: look up by username **and** hash in one query, so an unknown username and a wrong password give the same 401 `wrong_credentials`, message included. Run the same hash work in both cases.
- `AUTH_LIMITER` on all three public routes, twice: key `ip:<CF-Connecting-IP>`, then for sign-in and recovery key `user:<username>`. 429 `rate_limited`.
- `POST /v1/recovery` returns the vault with `wrappedKey` set to the recovery-wrapped one.
- `PUT /v1/account/password` replaces `auth_hash` and `wrapped_key` and deletes every session but this one, in one batch.
- `DELETE /v1/account`: turn off alerts and remove everything through the cascades. Assert the cascades in a test (accounts, sessions, pieces, links both ways, alert_state, alert_inbox). Push devices stay: reminders keep working without an account.
- Do not add a route that says whether a username is free.

**Tests must prove:** each success and each listed error; no response or `console.log` carries a hash or another person's data; two parallel sign-ups for one username give one 201 and one 409; a session from before a password change is 401 after it, the current one still works; recovery signs in and the old password still works until a new one is set; `Cache-Control: no-store` on every vault and token; unknown body fields are refused.
