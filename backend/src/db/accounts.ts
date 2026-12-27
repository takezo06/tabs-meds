import type { Sealed, Vault } from '@tabs-meds/shared'

/** The two secrets that open an account. Each has its own hash and its own wrapping of the account key. */
export type Credential = 'password' | 'recovery'

interface VaultRow {
  id: string
  username: string
  public_key: string
  wrapped_key: string
  sealed_private_key: string
  sealed_keyring: string
  keyring_version: number
}

// Column names only, never input: safe to place in the SQL text below.
const HASH_COLUMN: Record<Credential, string> = { password: 'auth_hash', recovery: 'recovery_hash' }
const WRAPPED_COLUMN: Record<Credential, string> = { password: 'wrapped_key', recovery: 'recovery_wrapped_key' }

/** Names its columns, so no hash and no second wrapped key ever leaves the database by accident. */
const vaultColumns = (credential: Credential) =>
  `id, username, public_key, ${WRAPPED_COLUMN[credential]} AS wrapped_key, sealed_private_key, sealed_keyring, keyring_version`

function toVault(row: VaultRow): Vault {
  return {
    accountId: row.id,
    username: row.username,
    publicKey: row.public_key,
    wrappedKey: row.wrapped_key,
    sealedPrivateKey: row.sealed_private_key,
    sealedKeyring: row.sealed_keyring,
    keyringVersion: row.keyring_version,
  }
}

export interface NewAccount {
  id: string
  username: string
  authHash: string
  recoveryHash: string
  publicKey: string
  wrappedKey: Sealed
  recoveryWrappedKey: Sealed
  sealedPrivateKey: Sealed
  sealedKeyring: Sealed
  sessionHash: string
  nowMs: number
}

/**
 * Creates the account and its first session in one batch, which D1 runs as one transaction. Returns
 * false when the username is taken. The UNIQUE constraint decides that, so two sign-ups at once
 * cannot both win.
 */
export async function insertAccount(db: D1Database, a: NewAccount): Promise<boolean> {
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO accounts (id, username, auth_hash, recovery_hash, public_key, wrapped_key, recovery_wrapped_key,
                                 sealed_private_key, sealed_keyring, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          a.id, a.username, a.authHash, a.recoveryHash, a.publicKey, a.wrappedKey, a.recoveryWrappedKey,
          a.sealedPrivateKey, a.sealedKeyring, a.nowMs,
        ),
      db
        .prepare('INSERT INTO sessions (token_hash, account_id, created_at, last_seen_at) VALUES (?, ?, ?, ?)')
        .bind(a.sessionHash, a.id, a.nowMs, a.nowMs),
    ])
    return true
  } catch (err) {
    if (err instanceof Error && err.message.includes('UNIQUE constraint failed: accounts.username')) return false
    throw err
  }
}

/**
 * Starts a session when the username and the hash belong together, and returns the vault with the
 * account key wrapped for that credential. Null when they don't, whichever of the two is wrong. The
 * check is part of the INSERT, so a password change landing at the same moment cannot leave behind a
 * session made with the old password.
 */
export async function insertSession(
  db: D1Database,
  credential: Credential,
  s: { username: string; hash: string; sessionHash: string; nowMs: number },
): Promise<Vault | null> {
  const match = `username = ? AND ${HASH_COLUMN[credential]} = ?`
  const [, found] = await db.batch<VaultRow>([
    db
      .prepare(`INSERT INTO sessions (token_hash, account_id, created_at, last_seen_at) SELECT ?, id, ?, ? FROM accounts WHERE ${match}`)
      .bind(s.sessionHash, s.nowMs, s.nowMs, s.username, s.hash),
    db.prepare(`SELECT ${vaultColumns(credential)} FROM accounts WHERE ${match}`).bind(s.username, s.hash),
  ])
  const row = found?.results[0]
  return row ? toVault(row) : null
}

/** The account's vault, with the account key wrapped for the password. Null when the account is gone. */
export async function findVault(db: D1Database, id: string): Promise<Vault | null> {
  const row = await db.prepare(`SELECT ${vaultColumns('password')} FROM accounts WHERE id = ?`).bind(id).first<VaultRow>()
  return row ? toVault(row) : null
}

/**
 * Sets a new password and ends every session but this one, in one batch. Both statements need this
 * session to still exist: of two sessions changing the password at once, the first ends the second,
 * which then changes nothing. Returns whether the password was set.
 */
export async function updatePassword(
  db: D1Database,
  id: string,
  p: { sessionHash: string; authHash: string; wrappedKey: Sealed },
): Promise<boolean> {
  const alive = 'EXISTS (SELECT 1 FROM sessions WHERE token_hash = ?)'
  const [updated] = await db.batch([
    db.prepare(`UPDATE accounts SET auth_hash = ?, wrapped_key = ? WHERE id = ? AND ${alive}`).bind(p.authHash, p.wrappedKey, id, p.sessionHash),
    db.prepare(`DELETE FROM sessions WHERE account_id = ? AND token_hash <> ? AND ${alive}`).bind(id, p.sessionHash, p.sessionHash),
  ])
  return (updated?.meta.changes ?? 0) > 0
}

/** Replaces the recovery code's hash and wrapped key. Sessions stay. */
export async function updateRecovery(db: D1Database, id: string, r: { recoveryHash: string; recoveryWrappedKey: Sealed }): Promise<void> {
  await db
    .prepare('UPDATE accounts SET recovery_hash = ?, recovery_wrapped_key = ? WHERE id = ?')
    .bind(r.recoveryHash, r.recoveryWrappedKey, id)
    .run()
}

export async function deleteSession(db: D1Database, sessionHash: string): Promise<void> {
  await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(sessionHash).run()
}

/**
 * Deletes the account. The cascades take its sessions, pieces, links both ways, alert state (so no
 * more alerts go out) and the alerts waiting in any inbox. Phones registered for reminders stay.
 */
export async function deleteAccount(db: D1Database, id: string): Promise<void> {
  await db.prepare('DELETE FROM accounts WHERE id = ?').bind(id).run()
}
