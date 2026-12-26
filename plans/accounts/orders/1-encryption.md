# Order 1: encryption and keyring (opus)

**Read:** contract sections 2, 7, 8. `shared/src/encoding.ts`, `frontend/src/account/store.ts`, `frontend/src/account/api.ts`.
**Owns:** `frontend/src/crypto/index.ts`, `frontend/src/crypto/index.test.ts`, `frontend/src/crypto/recoveryCode.ts`, `frontend/src/crypto/recoveryCode.test.ts`, `frontend/src/account/keyring.ts`, `frontend/src/account/keyring.test.ts`.

**Goal:** every function in contract section 7 under `crypto/index.ts` and `account/keyring.ts`, exactly as signed there, on `globalThis.crypto.subtle` only.

**Details**
- `seal` makes a fresh random 12-byte IV every time. `open` checks the version, the four parts and the epoch, and throws `OpenError` for anything wrong, with a message that carries no data.
- PBKDF2 runs once per call and nothing caches the password or a master key. Never put a password, code or key in an error or a log.
- Recovery code alphabet: Crockford base32 `0123456789ABCDEFGHJKMNPQRSTVWXYZ`. 25 unbiased symbols (5 bits each from random bytes). `normalizeRecoveryCode` returns the dashed form or null.
- `newIdentity`: public key is the raw 65-byte point, private key is PKCS#8. `linkKey` rejects a public key that does not import.
- `safetyCode`: SHA-256 over the two raw keys in byte order, then 6 groups of 5 digits, each from 5 bytes modulo 100000.
- `grantFor` uses `linkKey(account.privateKey, caretaker.publicKey)` and context `grant(account.accountId, caretaker.accountId)`. `openGrant` mirrors it with the owner's id first. Both derive the same key.
- `nextKeyring` adds epoch `current + 1` with a new secret and keeps every earlier key: older pieces stay readable.
- `sealPiece` binds the version the piece will have (`baseVersion + 1`). `openPiece` uses `piece.version`. An epoch the keyring lacks throws `MissingKeyError`, so sync can tell "fetch my keys" from "damaged".
- `refreshKeyring` fetches the vault, opens the keyring with the stored account key and saves keyring and version. On 401 it sets `state: 'signedOut'` and returns null. A failure leaves the stored keyring as it was.

**Tests must prove:** fixed vectors for PBKDF2 and HKDF, computed in the test with `node:crypto`, so an accidental change of iterations, salt or info fails; the same password gives another authKey for another username; authKey never equals wrapKey; open fails with a wrong key, wrong context, changed epoch, a piece served under another version, or one flipped bit in the IV, the ciphertext and the tag; two seals of the same text differ; a grant opens for the caretaker, and not for a third identity nor with the two account ids swapped; the safety code is the same both ways round; 1,000 recovery codes are well formed and distinct; `normalizeRecoveryCode` accepts lowercase, spaces, `o`, `i`, `l`. Use the real 600,000 iterations in at most 3 derivations so the file stays under 10 s.
