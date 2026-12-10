import { db } from '../db/db'
import type { DoseLog, Med, Snooze } from '../domain/types'

// Test helpers. The factories only build objects; nothing is written until a test does.
// Overrides are shallow: a field you pass replaces the default whole.

/** 08:00 on 2026-12-01 in Asia/Manila (the zone tests run in): makeMed's first dose. */
const FIRST_SLOT = Date.parse('2026-12-01T08:00:00+08:00')
const SNOOZE_MS = 10 * 60_000

/** Empties every table, so a test starts from a blank database. */
export async function resetDb(): Promise<void> {
  await Promise.all(db.tables.map((table) => table.clear()))
}

/** An active Metformin, 1 tablet, daily at 08:00 from 2026-12-01, with a fresh id. */
export function makeMed(overrides: Partial<Med> = {}): Med {
  return {
    id: crypto.randomUUID(),
    name: 'Metformin',
    amount: 1,
    unit: 'tablet',
    periods: [{ schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-12-01', from: 0 }],
    status: 'active',
    createdAt: 0,
    ...overrides,
  }
}

/** A dose taken on time: `slotAt` defaults to makeMed's first dose and `at` to `slotAt`. */
export function makeLog(overrides: Partial<DoseLog> = {}): DoseLog {
  const slotAt = overrides.slotAt ?? FIRST_SLOT
  return { id: crypto.randomUUID(), medId: crypto.randomUUID(), slotAt, action: 'taken', at: slotAt, ...overrides }
}

/** A dose snoozed for 10 minutes: `fireAt` defaults to `slotAt` + 10 min. */
export function makeSnooze(overrides: Partial<Snooze> = {}): Snooze {
  const slotAt = overrides.slotAt ?? FIRST_SLOT
  return { id: crypto.randomUUID(), medId: crypto.randomUUID(), slotAt, fireAt: slotAt + SNOOZE_MS, ...overrides }
}
