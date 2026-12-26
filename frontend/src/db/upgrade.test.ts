import Dexie from 'dexie'
import { expect, it } from 'vitest'
import { makeLog, makeMed } from '../test/db'
import { db } from './db'

// The live app has version 2 databases on people's phones: opening one with this version must keep every row.
it('a version 2 database keeps its rows when it becomes version 3', async () => {
  const old = new Dexie('tabs-meds')
  old.version(2).stores({
    meds: 'id, status',
    doseLogs: 'id, &[medId+slotAt], medId, slotAt',
    snoozes: 'id, medId, fireAt',
    settings: 'key',
    outbox: '++id, kind, nextAttemptAt',
  })
  const med = makeMed()
  const log = makeLog({ medId: med.id })
  await old.table('meds').add(med)
  await old.table('doseLogs').add(log)
  await old.table('settings').add({ key: 'theme', value: 'dark' })
  old.close()

  await db.open()

  expect(db.verno).toBe(3)
  expect(await db.meds.toArray()).toEqual([med])
  expect(await db.doseLogs.toArray()).toEqual([log])
  expect(await db.settings.toArray()).toEqual([{ key: 'theme', value: 'dark' }])
  expect(await db.account.count()).toBe(0)
})
