import { fromBase64Url, type Piece, type Sealed } from '@tabs-meds/shared'
import { contexts, epochOf, linkKey, newSecret, open, OpenError, seal } from '../crypto'
import { db } from '../db/db'
import { getVault } from './api'
import { getAccount, type AccountRow, type Keyring } from './store'

// The data keys that seal every piece, and how they reach a caretaker. Removing a caretaker starts
// a new epoch, so what is written afterwards is closed to them.
// No DOM APIs: the service worker imports this file.

/** The keyring has no key for the piece's epoch: fetch the keys again, the piece itself may be fine. */
export class MissingKeyError extends Error {
  override name = 'MissingKeyError'
}

export function newKeyring(): Keyring {
  return { v: 1, current: 1, keys: { '1': newSecret() } }
}

/** The next epoch. Every earlier key stays: older pieces are still sealed with it. */
export function nextKeyring(keyring: Keyring): Keyring {
  const current = keyring.current + 1
  return { v: 1, current, keys: { ...keyring.keys, [current]: newSecret() } }
}

/** `version` is the one the piece will be stored as (baseVersion + 1), so no old copy can pass for a newer one. */
export async function sealPiece(account: AccountRow, pieceId: string, version: number, json: string): Promise<Sealed> {
  const { current, keys } = account.keyring
  return seal(keys[current], contexts.piece(account.accountId, pieceId, version), json, current)
}

/** Throws MissingKeyError when the keyring lacks the piece's epoch, OpenError when the piece is damaged. */
export async function openPiece(ownerId: string, keyring: Keyring, piece: Piece): Promise<string> {
  const key: string | undefined = keyring.keys[epochOf(piece.sealed)]
  if (key === undefined) throw new MissingKeyError('no key for this epoch')
  return open(key, contexts.piece(ownerId, piece.id, piece.version), piece.sealed)
}

/**
 * Fetches my keyring again, after another device changed it. Resolves to the row as stored, or to
 * null when the keys could not be fetched or opened; the stored keyring is then left as it was.
 */
export async function refreshKeyring(): Promise<AccountRow | null> {
  const account = await getAccount()
  if (!account) return null
  const result = await getVault(account.token)
  if (!result.ok) {
    if (result.status === 401) await changeSame(account, () => ({ state: 'signedOut' }))
    return null
  }
  const { sealedKeyring, keyringVersion } = result.data
  let keyring: Keyring
  try {
    keyring = parseKeyring(await open(account.accountKey, contexts.keyring(account.username), sealedKeyring))
  } catch (error) {
    if (error instanceof OpenError) return null
    throw error
  }
  // An answer older than what is stored (this device changed the key meanwhile, or the server
  // replayed one) must not bring a removed caretaker's key back into use. The version alone is the
  // server's word; the epoch inside is mine, and it only ever goes up.
  return changeSame(account, (stored) =>
    keyringVersion < stored.keyringVersion || keyring.current < stored.keyring.current ? {} : { keyring, keyringVersion },
  )
}

/** Changes the row only if it is still the same session: someone may have signed out or in while a request ran. */
function changeSame(account: AccountRow, change: (stored: AccountRow) => Partial<AccountRow>): Promise<AccountRow | null> {
  return db.transaction('rw', db.account, async () => {
    const stored = await getAccount()
    if (!stored || stored.token !== account.token) return null
    const next = { ...stored, ...change(stored) }
    await db.account.put(next)
    return next
  })
}

/** My keyring (or the one about to replace it), sealed so that only this caretaker can open it. */
export async function grantFor(
  account: AccountRow,
  caretaker: { accountId: string; publicKey: string },
  keyring: Keyring = account.keyring,
): Promise<Sealed> {
  const key = await linkKey(account.privateKey, caretaker.publicKey)
  return seal(key, contexts.grant(account.accountId, caretaker.accountId), JSON.stringify(keyring))
}

/** The keyring of someone I care for. Throws OpenError when it was not sealed by them for me. */
export async function openGrant(
  account: AccountRow,
  person: { accountId: string; publicKey: string; sealedKeyring: Sealed },
): Promise<Keyring> {
  const key = await linkKey(account.privateKey, person.publicKey)
  return parseKeyring(await open(key, contexts.grant(person.accountId, account.accountId), person.sealedKeyring))
}

/** Checked even though it was authenticated: the other side may run another version of the app. */
function parseKeyring(json: string): Keyring {
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch {
    throw new OpenError('malformed keyring')
  }
  if (!isKeyring(value)) throw new OpenError('malformed keyring')
  return value
}

function isKeyring(value: unknown): value is Keyring {
  if (typeof value !== 'object' || value === null) return false
  const { v, current, keys } = value as Record<string, unknown>
  if (v !== 1 || !Number.isInteger(current) || typeof keys !== 'object' || keys === null) return false
  return (
    Object.hasOwn(keys, String(current)) &&
    Object.entries(keys).every(([epoch, key]) => /^[1-9]\d{0,8}$/.test(epoch) && isDataKey(key))
  )
}

function isDataKey(key: unknown): boolean {
  return typeof key === 'string' && /^[\w-]{43}$/.test(key) && fromBase64Url(key).length === 32
}
