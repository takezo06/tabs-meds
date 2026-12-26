import type { Piece, Sealed } from '@tabs-meds/shared'
import type { AccountRow, Keyring } from './store'

// Stub: order 1 (plans/accounts/orders/1-encryption.md).

/** The keyring has no key for the piece's epoch: fetch the keys again, the piece itself may be fine. */
export class MissingKeyError extends Error {
  override name = 'MissingKeyError'
}
export function newKeyring(): Keyring {
  throw new Error('stub')
}
export function sealPiece(_account: AccountRow, _pieceId: string, _version: number, _json: string): Promise<Sealed> {
  throw new Error('stub')
}
export function openPiece(_ownerId: string, _keyring: Keyring, _piece: Piece): Promise<string> {
  throw new Error('stub')
}
export function refreshKeyring(): Promise<AccountRow | null> {
  throw new Error('stub')
}
export function grantFor(_account: AccountRow, _caretaker: { accountId: string; publicKey: string }, _keyring?: Keyring): Promise<Sealed> {
  throw new Error('stub')
}
export function openGrant(_account: AccountRow, _person: { accountId: string; publicKey: string; sealedKeyring: Sealed }): Promise<Keyring> {
  throw new Error('stub')
}
export function nextKeyring(_keyring: Keyring): Keyring {
  throw new Error('stub')
}
