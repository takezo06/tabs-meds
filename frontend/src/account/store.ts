import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'

// The signed-in account on this device: one row, or none. The keys in it never leave the device
// readable; the browser's own storage keeps them, as it keeps the meds.
// No DOM APIs outside the hook: the service worker imports this file.

export { accountsEnabled } from './enabled'

/** The data keys, by epoch. A removed caretaker's epoch stays: older pieces are still sealed with it. */
export interface Keyring {
  v: 1
  current: number
  keys: Record<string, string>
}

export interface AccountRow {
  key: 'me'
  accountId: string
  username: string
  token: string
  accountKey: string
  publicKey: string
  privateKey: string
  keyring: Keyring
  keyringVersion: number
  cursor: string
  lastSyncAt: number | null // the last put the server accepted, empty ones included
  /** signedOut: the server ended this session; the meds stay. updateNeeded: a piece is from a newer app. */
  state: 'ok' | 'signedOut' | 'updateNeeded'
  deviceLinked: string | null // the push deviceId last sent to PUT /v1/session/device
  alertsSent: string | null // the last alert snapshot sent; null when no caretaker link has alerts on
}

/**
 * What this device and the online copy last agreed on, for one piece. `base` is encodePiece's text,
 * null before the first time (version 0). `pending` is a put sent whose answer is not known yet.
 */
export interface SyncPieceRow {
  id: string
  version: number
  base: string | null
  pending?: string
}

/** A person I am linked to: the first key seen for them (a later different one is refused), and my name for them. */
export interface ContactRow {
  accountId: string
  publicKey: string
  nickname?: string
}

export function getAccount(): Promise<AccountRow | undefined> {
  return db.account.get('me')
}

/** Changes some fields. Does nothing when signed out. */
export async function patchAccount(patch: Partial<AccountRow>): Promise<void> {
  await db.account.update('me', patch)
}

/** The account kept up to date: undefined while loading, null when there is none. */
export function useAccount(): AccountRow | null | undefined {
  return useLiveQuery(async () => (await getAccount()) ?? null)
}

/** Removes the account and everything kept for it, in one transaction. Never the meds, logs or snoozes. */
export async function clearAccount(): Promise<void> {
  await db.transaction('rw', db.account, db.syncPieces, db.links, db.contacts, async () => {
    await Promise.all([db.account.clear(), db.syncPieces.clear(), db.links.clear(), db.contacts.clear()])
  })
}
