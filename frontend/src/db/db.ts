import Dexie, { type Table } from 'dexie'
import type { LinkView } from '@tabs-meds/shared'
import type { AccountRow, ContactRow, SyncPieceRow } from '../account/store'
import type { DoseLog, Med, OutboxItem, Settings, Snooze } from '../domain/types'

// Local-first store. The device is the source of truth (docs/DESIGN.md).
// Plain Tables, so an insert needs the whole row: the app makes every id
// (crypto.randomUUID) except the outbox's auto-increment one, and each outbox
// kind keeps its own fields (EntityTable's insert type would cut the union down
// to the fields all kinds share).
export const db = new Dexie('tabs-meds') as Dexie & {
  meds: Table<Med, string>
  doseLogs: Table<DoseLog, string>
  snoozes: Table<Snooze, string>
  settings: Table<{ key: keyof Settings; value: unknown }, keyof Settings>
  outbox: Table<OutboxItem, number>
  account: Table<AccountRow, 'me'>
  syncPieces: Table<SyncPieceRow, string>
  links: Table<LinkView, string>
  contacts: Table<ContactRow, string>
}

// Nothing has shipped, so version 2 needs no upgrade from version 1.
db.version(2).stores({
  meds: 'id, status',
  // One log per scheduled slot: [medId+slotAt] is unique. As-needed logs use slotAt = at.
  doseLogs: 'id, &[medId+slotAt], medId, slotAt',
  snoozes: 'id, medId, fireAt',
  settings: 'key',
  outbox: '++id, kind, nextAttemptAt',
})

// Version 3 only adds tables, all empty until someone signs in, so there is nothing to upgrade.
db.version(3).stores({
  account: 'key', // at most one row
  syncPieces: 'id', // what this device and the online copy last agreed on (sync/accountSync.ts)
  links: 'linkId', // my caretakers and the people I care for, as the server last listed them
  contacts: 'accountId', // the first key seen for each person, and the name I gave them
})
