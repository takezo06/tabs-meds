import Dexie, { type EntityTable } from 'dexie'
import type { DoseLog, Med, OutboxItem } from '../domain/types'

// Local-first store. The device is the source of truth (docs/DESIGN.md).
export const db = new Dexie('tabs-meds') as Dexie & {
  meds: EntityTable<Med, 'id'>
  doseLogs: EntityTable<DoseLog, 'id'>
  outbox: EntityTable<OutboxItem, 'id'>
}

db.version(1).stores({
  meds: 'id, status',
  // One log per scheduled slot: [medId+slotAt] is unique. As-needed logs use slotAt = takenAt.
  doseLogs: 'id, &[medId+slotAt], medId, slotAt',
  outbox: '++id, createdAt',
})
