import type { LocalDate, TimeRule } from './rules'

// Accounts, encrypted sync and caretakers: what the app and the Worker say to each other
// (plans/accounts/contract.md). Every `Sealed` value was encrypted on a phone; the Worker checks
// its shape and can never open it.

/** A real "YYYY-MM-DD" date: 2026-02-30 is not one. */
export function isRealDate(value: unknown): value is LocalDate {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const at = Date.parse(`${value}T00:00:00Z`)
  return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === value
}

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
export function normalizeUsername(text: string): string {
  return text.trim().replace(/^@/, '').toLowerCase()
}
/** Of an already normalized value. */
export function isUsername(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= ACCOUNT_LIMITS.usernameMin &&
    value.length <= ACCOUNT_LIMITS.usernameMax &&
    /^[a-z][a-z0-9]*(?:[._][a-z0-9]+)*$/.test(value)
  )
}
/** The shape `1.<epoch>.<iv>.<ciphertext>` (12-byte IV, at least the 16-byte tag). Says nothing about whether it opens. */
export function isSealed(value: unknown, maxChars: number): value is Sealed {
  return (
    typeof value === 'string' &&
    value.length <= maxChars &&
    /^1\.(?:0|[1-9]\d{0,8})\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,}$/.test(value)
  )
}
/** 'meds', or 'day-' and a real calendar date. */
export function isPieceId(value: unknown): value is string {
  if (typeof value !== 'string') return false
  return value === 'meds' || (value.startsWith('day-') && isRealDate(value.slice(4)))
}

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
