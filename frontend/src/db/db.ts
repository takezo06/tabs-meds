import Dexie, { type Table } from 'dexie'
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
