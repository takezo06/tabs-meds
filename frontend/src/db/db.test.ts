import { beforeEach, describe, expect, it } from 'vitest'
import { makeLog, makeMed, makeSnooze, resetDb } from '../test/db'
import { db } from './db'

describe('db', () => {
  beforeEach(async () => {
    await resetDb()
  })

  it('is Dexie version 3 with the contract tables and indexes', async () => {
    await db.open()

    expect(db.verno).toBe(3)
    const schema = Object.fromEntries(
      db.tables.map((table) => [
        table.name,
        [table.schema.primKey, ...table.schema.indexes].map((index) => index.src).join(', '),
      ]),
    )
    expect(schema).toEqual({
      meds: 'id, status',
      doseLogs: 'id, &[medId+slotAt], medId, slotAt',
      snoozes: 'id, medId, fireAt',
      settings: 'key',
      outbox: '++id, kind, nextAttemptAt',
      account: 'key',
      syncPieces: 'id',
      links: 'linkId',
      contacts: 'accountId',
    })
  })

  it('keeps one log per med and slot', async () => {
    const log = makeLog()
    await db.doseLogs.add(log)

    await expect(db.doseLogs.add(makeLog({ medId: log.medId, slotAt: log.slotAt }))).rejects.toMatchObject({
      name: 'ConstraintError',
    })
  })

  it('stores factory rows in every table, and resetDb clears them all', async () => {
    const med = makeMed()
    const log = makeLog({ medId: med.id })
    const snooze = makeSnooze({ medId: med.id })
    await db.meds.add(med)
    await db.doseLogs.add(log)
    await db.snoozes.add(snooze)
    await db.settings.put({ key: 'theme', value: 'dark' })
    // Each outbox kind keeps its own fields on insert (a union, not their common part).
    const outboxId = await db.outbox.add({
      kind: 'createSnooze',
      snoozeId: snooze.id,
      fireAt: snooze.fireAt,
      createdAt: 0,
      attempts: 0,
      nextAttemptAt: 0,
    })

    expect(await db.meds.get(med.id)).toEqual(med)
    expect(await db.doseLogs.get(log.id)).toEqual(log)
    expect(await db.snoozes.get(snooze.id)).toEqual(snooze)
    expect(await db.settings.get('theme')).toEqual({ key: 'theme', value: 'dark' })
    expect(await db.outbox.get(outboxId)).toMatchObject({ id: outboxId, kind: 'createSnooze', snoozeId: snooze.id })

    await resetDb()

    for (const table of db.tables) expect(await table.count(), table.name).toBe(0)
  })
})

describe('test factories', () => {
  it('build a fresh daily 08:00 med from 2026-12-01 unless told otherwise', () => {
    const first = makeMed()
    const second = makeMed({ name: 'Amlodipine' })

    expect(first).toEqual({
      id: first.id,
      name: 'Metformin',
      amount: 1,
      unit: 'tablet',
      periods: [{ schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-12-01', from: 0 }],
      status: 'active',
      createdAt: 0,
    })
    expect(second.name).toBe('Amlodipine')
    expect(second.id).not.toBe(first.id)
  })

  it('log a dose as taken on time, and snooze it for 10 minutes, from the slot given', () => {
    const slotAt = Date.parse('2026-12-05T21:00:00+08:00')

    expect(makeLog({ slotAt })).toMatchObject({ slotAt, action: 'taken', at: slotAt })
    expect(makeSnooze({ slotAt })).toMatchObject({ slotAt, fireAt: slotAt + 10 * 60_000 })
  })
})
