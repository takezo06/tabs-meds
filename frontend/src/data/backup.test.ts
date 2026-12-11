import { renderHook, waitFor } from '@testing-library/react'
import { LIMITS, validateRules } from '@tabs-meds/shared'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../db/db'
import { COLORS, DEFAULT_SETTINGS, SHAPES, UNITS, type SchedulePeriod, type Settings } from '../domain/types'
import { makeLog, makeMed, makeSnooze, resetDb } from '../test/db'
import { makeBackup, parseBackup, replaceAllData, type BackupFile } from './backup'
import { clearLog, logAsNeeded, logDose } from './logs'
import { addMed, deleteMed, finishEndedCourses, finishMed, restartMed, updateMed, type MedInput } from './meds'
import { getSetting, setSetting, useSetting } from './settings'
import { snoozeDose } from './snoozes'

const at = (iso: string): number => Date.parse(iso)
const byId = <T extends { id: string }>(rows: T[]): T[] => [...rows].sort((a, b) => a.id.localeCompare(b.id))

// Instants on the wall clock of Asia/Manila (+08:00), the zone tests run in.
const NOW = at('2026-12-09T09:00:00+08:00') // when the backup is made
const SLOT = at('2026-12-05T08:00:00+08:00')
const DAY = 86_400_000

beforeEach(async () => {
  await resetDb()
})

// ---------------------------------------------------------------- the phone's data

/** One of every kind of row, so a round trip has something to lose. */
function sampleRows() {
  const metformin = makeMed({
    id: 'med-daily',
    name: 'Metformin',
    amount: 0.5,
    note: 'after breakfast',
    look: { shape: 'round', color: 'white' },
    createdAt: 1,
  })
  const alendronate = makeMed({
    id: 'med-weekdays',
    name: 'Alendronate',
    createdAt: 2,
    periods: [
      { schedule: { kind: 'weekdays', days: [1, 4], times: ['07:00', '19:30'] }, startDate: '2026-11-01', endDate: '2026-12-31', from: 0 },
    ],
  })
  const course = makeMed({
    id: 'med-finished',
    name: 'Amoxicillin',
    unit: 'capsule',
    status: 'finished',
    createdAt: 3,
    periods: [
      {
        schedule: { kind: 'interval', everyHours: 8, startTime: '06:00' },
        startDate: '2026-11-20',
        endDate: '2026-11-27',
        from: 0,
        to: at('2026-11-27T20:00:00+08:00'),
      },
      { schedule: { kind: 'daily', times: ['09:00'] }, startDate: '2026-11-28', from: at('2026-11-27T20:00:00+08:00'), to: at('2026-12-01T00:00:00+08:00') },
    ],
  })
  const inhaler = makeMed({
    id: 'med-as-needed',
    name: 'Salbutamol',
    unit: 'puff',
    look: { shape: 'inhaler', color: 'blue' },
    createdAt: 4,
    periods: [{ schedule: { kind: 'asNeeded' }, startDate: '2026-12-01', from: 0 }],
  })
  const puffAt = at('2026-12-06T14:12:00+08:00')
  return {
    meds: [metformin, alendronate, course, inhaler],
    doseLogs: [
      makeLog({ id: 'log-taken', medId: metformin.id, slotAt: SLOT }),
      makeLog({ id: 'log-skipped', medId: metformin.id, slotAt: SLOT + DAY, action: 'skipped', at: SLOT + DAY + 60_000 }),
      makeLog({ id: 'log-as-needed', medId: inhaler.id, slotAt: puffAt, at: puffAt }),
    ],
    snoozes: [
      makeSnooze({ id: 'snooze-1', medId: alendronate.id, slotAt: SLOT }),
      makeSnooze({ id: 'snooze-2', medId: alendronate.id, slotAt: SLOT, fireAt: SLOT + 20 * 60_000 }),
    ],
  }
}

async function seed(rows = sampleRows()): Promise<ReturnType<typeof sampleRows>> {
  await db.meds.bulkAdd(rows.meds)
  await db.doseLogs.bulkAdd(rows.doseLogs)
  await db.snoozes.bulkAdd(rows.snoozes)
  return rows
}

/** This phone's registration with the reminder server. No backup carries it, and no restore or wipe may touch it. */
const REGISTRATION: { key: keyof Settings; value: unknown }[] = [
  { key: 'device', value: { deviceId: 'device-1', token: 'secret-token', vapidKey: 'vapid-1' } },
  { key: 'rulesRevision', value: 7 },
  { key: 'lastTimeZone', value: 'Asia/Manila' },
]

async function seedRegistration(): Promise<void> {
  await db.settings.bulkPut(REGISTRATION)
  await db.outbox.add({ kind: 'putRules', createdAt: 1, attempts: 2, nextAttemptAt: 3 })
}

/** Every row of every table, to compare a whole database before and after. */
async function tables() {
  return {
    meds: await db.meds.toArray(),
    doseLogs: await db.doseLogs.toArray(),
    snoozes: await db.snoozes.toArray(),
    settings: await db.settings.toArray(),
    outbox: await db.outbox.toArray(),
  }
}

// ---------------------------------------------------------------- a backup file, as text

type Json = Record<string, unknown>

// Builders for a file's parts, each with a `patch` laid over a good one. A field a patch
// sets to undefined is left out of the file. JSON.stringify writes an infinite number as
// null, so a patch uses INFINITE and file() turns it into 1e999, which JSON.parse reads as Infinity.
const INFINITE = '<infinite>'

const period = (patch: Json = {}): Json => ({
  schedule: { kind: 'daily', times: ['08:00'] },
  startDate: '2026-12-01',
  from: 0,
  ...patch,
})
const scheduled = (schedule: unknown, patch: Json = {}): Json => period({ schedule, ...patch })
const med = (patch: Json = {}): Json => ({
  id: 'med-1',
  name: 'Metformin',
  amount: 1,
  unit: 'tablet',
  periods: [period()],
  status: 'active',
  createdAt: 0,
  ...patch,
})
const log = (patch: Json = {}): Json => ({ id: 'log-1', medId: 'med-1', slotAt: SLOT, action: 'taken', at: SLOT, ...patch })
const snooze = (patch: Json = {}): Json => ({ id: 'snooze-1', medId: 'med-1', slotAt: SLOT, fireAt: SLOT + 600_000, ...patch })

/** A good backup file with a med, a log and a snooze, with `patch` laid over its top level. */
function file(patch: Json = {}): string {
  return JSON.stringify({
    app: 'tabs-meds',
    version: 1,
    exportedAt: NOW,
    meds: [med()],
    doseLogs: [log()],
    snoozes: [snooze()],
    settings: { theme: 'light', timeFormat: '12h' },
    ...patch,
  }).replaceAll(`"${INFINITE}"`, '1e999')
}

const fileWithMed = (patch: Json): string => file({ meds: [med(patch)] })
const fileWithLog = (patch: Json): string => file({ doseLogs: [log(patch)] })
const fileWithSnooze = (patch: Json): string => file({ snoozes: [snooze(patch)] })

/** The backup inside a file that must be good. */
function backupOf(text: string): BackupFile {
  const result = parseBackup(text)
  if (!result.ok) throw new Error(`expected a good backup file, got ${result.reason}`)
  return result.backup
}

/** What the Settings screen does with a chosen file: replace the data only when the file is good. */
async function restoreFile(text: string): Promise<ReturnType<typeof parseBackup>> {
  const result = parseBackup(text)
  if (result.ok) await replaceAllData(result.backup)
  return result
}

const INVALID = { ok: false, reason: 'invalid' } as const

// ---------------------------------------------------------------- makeBackup

describe('makeBackup', () => {
  it('holds the file envelope, every med, log and snooze, and the two display settings', async () => {
    const rows = await seed()
    await setSetting('theme', 'dark')
    await setSetting('timeFormat', '24h')

    const backup = await makeBackup(NOW)

    expect(backup).toStrictEqual({
      app: 'tabs-meds',
      version: 1,
      exportedAt: NOW,
      meds: byId(rows.meds),
      doseLogs: byId(rows.doseLogs),
      snoozes: byId(rows.snoozes),
      settings: { theme: 'dark', timeFormat: '24h' },
    })
  })

  it('uses the default display settings when none are stored', async () => {
    const { settings } = await makeBackup(NOW)

    expect(settings).toStrictEqual({ theme: DEFAULT_SETTINGS.theme, timeFormat: DEFAULT_SETTINGS.timeFormat })
  })

  it('is empty for an empty database', async () => {
    const { meds, doseLogs, snoozes } = await makeBackup(NOW)

    expect([meds, doseLogs, snoozes]).toStrictEqual([[], [], []])
  })

  it("leaves out this phone's registration, rules revision, time zone, reminder notes and outbox", async () => {
    await seed()
    await seedRegistration()
    await setSetting('missedReviewedUntil', NOW)
    await setSetting('remindersHiddenUntil', NOW)

    const text = JSON.stringify(await makeBackup(NOW))

    const written = JSON.parse(text) as Json
    expect(Object.keys(written)).toStrictEqual(['app', 'version', 'exportedAt', 'meds', 'doseLogs', 'snoozes', 'settings'])
    expect(Object.keys(written.settings as Json)).toStrictEqual(['theme', 'timeFormat'])
    expect(text).not.toContain('secret-token')
  })

  // A phone can hold rows that parseBackup would refuse, so one file from it would never restore.
  // makeBackup leaves them out or sets them right, and the file always restores.
  it('leaves out the logs and snoozes of a med that is gone', async () => {
    const rows = await seed()
    await db.doseLogs.add(makeLog({ medId: 'deleted-med', slotAt: SLOT }))
    await db.snoozes.add(makeSnooze({ medId: 'deleted-med', slotAt: SLOT }))

    const backup = await makeBackup(NOW)

    expect(backup.doseLogs).toStrictEqual(byId(rows.doseLogs))
    expect(backup.snoozes).toStrictEqual(byId(rows.snoozes))
  })

  it('writes a period that ends before it starts as ending where it starts, and does not change the stored one', async () => {
    const inverted: SchedulePeriod = { schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-12-01', from: 5000, to: 1000 }
    const open: SchedulePeriod = { schedule: { kind: 'daily', times: ['09:00'] }, startDate: '2026-12-10', from: 6000 }
    const med = makeMed({ periods: [inverted, open] })
    await db.meds.add(med)

    const backup = await makeBackup(NOW)

    expect(backup.meds[0].periods).toStrictEqual([{ ...inverted, to: 5000 }, open])
    expect(await db.meds.get(med.id)).toStrictEqual(med)
  })

  it('leaves a period that ends where it starts, or later, as it is', async () => {
    const empty: SchedulePeriod = { schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-12-01', from: 5000, to: 5000 }
    const closed: SchedulePeriod = { schedule: { kind: 'daily', times: ['09:00'] }, startDate: '2026-12-02', from: 5000, to: 9000 }
    await db.meds.add(makeMed({ periods: [empty, closed] }))

    const { meds } = await makeBackup(NOW)

    expect(meds[0].periods).toStrictEqual([empty, closed])
  })
})

describe('a backup and restore round trip', () => {
  const ADDED = at('2026-12-01T09:00:00+08:00')
  const DAILY: MedInput = { name: 'Metformin', amount: 1, unit: 'tablet', schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-12-01' }

  // An orphan is a log or snooze whose med is gone; an inverted period ends before it starts.

  /** The backup of the tables as they are is a file a restore takes, and restoring it gives back `expected`. */
  async function expectRestoresTo(expected: ReturnType<typeof sampleRows>): Promise<void> {
    const backup = backupOf(JSON.stringify(await makeBackup(NOW)))
    await resetDb()
    await replaceAllData(backup)
    expect({ meds: await db.meds.toArray(), doseLogs: await db.doseLogs.toArray(), snoozes: await db.snoozes.toArray() }).toStrictEqual(expected)
  }

  it('restores no orphan log, orphan snooze or inverted period from tables that had them', async () => {
    const rows = await seed()
    const inverted = makeMed({
      id: 'med-inverted',
      periods: [{ schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-12-01', from: 5000, to: 1000 }],
    })
    await db.meds.add(inverted)
    await db.doseLogs.add(makeLog({ medId: 'deleted-med', slotAt: SLOT }))
    await db.snoozes.add(makeSnooze({ medId: 'deleted-med', slotAt: SLOT }))

    await expectRestoresTo({
      meds: byId([...rows.meds, { ...inverted, periods: [{ ...inverted.periods[0], to: 5000 }] }]),
      doseLogs: byId(rows.doseLogs),
      snoozes: byId(rows.snoozes),
    })
  })

  it('restores after a log was cleared, its med deleted and the clear undone', async () => {
    const med = await addMed(DAILY, ADDED)
    await logDose(med.id, SLOT, 'taken', SLOT)
    const undo = await clearLog(med.id, SLOT)
    await deleteMed(med.id)
    await undo()

    expect(await db.doseLogs.count()).toBe(0) // the undo left no log without its med
    await expectRestoresTo({ meds: [], doseLogs: [], snoozes: [] })
  })

  it('restores after a med was finished while the clock read earlier than its period began', async () => {
    const med = await addMed(DAILY, SLOT)
    await finishMed(med.id, ADDED) // ADDED is earlier than SLOT

    const [stored] = await db.meds.toArray()
    expect(stored.periods[0].to).toBeGreaterThanOrEqual(stored.periods[0].from) // finishing left no period that ends before it starts
    await expectRestoresTo({ meds: [stored], doseLogs: [], snoozes: [] })
  })

  it('restores the same tables after a run of everything the data layer does', async () => {
    const metformin = await addMed(
      { ...DAILY, amount: 0.5, note: 'after breakfast', look: { shape: 'round', color: 'white' }, schedule: { kind: 'daily', times: ['08:00', '20:00'] } },
      ADDED,
    )
    const alendronate = await addMed(
      { name: 'Alendronate', amount: 1, unit: 'tablet', schedule: { kind: 'weekdays', days: [1, 4], times: ['07:00'] }, startDate: '2026-12-01', endDate: '2026-12-31' },
      ADDED,
    )
    const course = await addMed(
      { name: 'Amoxicillin', amount: 1, unit: 'capsule', schedule: { kind: 'interval', everyHours: 8, startTime: '06:00' }, startDate: '2026-12-01', endDate: '2026-12-04' },
      ADDED,
    )
    const inhaler = await addMed({ name: 'Salbutamol', amount: 2, unit: 'puff', schedule: { kind: 'asNeeded' }, startDate: '2026-12-01' }, ADDED)

    await updateMed(metformin.id, { ...DAILY, amount: 0.5, schedule: { kind: 'daily', times: ['09:00'] } }, at('2026-12-03T10:00:00+08:00'))
    await logDose(metformin.id, at('2026-12-01T08:00:00+08:00'), 'taken', at('2026-12-01T08:03:00+08:00'))
    await logDose(metformin.id, at('2026-12-01T20:00:00+08:00'), 'skipped', at('2026-12-01T20:10:00+08:00'))
    await logAsNeeded(inhaler.id, at('2026-12-02T14:12:00+08:00'))
    await snoozeDose(alendronate.id, at('2026-12-04T07:00:00+08:00'), at('2026-12-04T07:05:00+08:00'))
    await (await clearLog(metformin.id, at('2026-12-01T20:00:00+08:00')))() // a log cleared and put back
    await finishEndedCourses(at('2026-12-05T09:00:00+08:00'), 'Asia/Manila') // the course ended on the 4th
    await restartMed(course.id, at('2026-12-05T09:30:00+08:00'), 'Asia/Manila')
    await finishMed(course.id, at('2026-12-05T09:00:00+08:00')) // the clock reads earlier than the restart
    await (await deleteMed(inhaler.id)).undo()

    const before = { meds: await db.meds.toArray(), doseLogs: await db.doseLogs.toArray(), snoozes: await db.snoozes.toArray() }
    expect([before.meds.length, before.doseLogs.length, before.snoozes.length]).toStrictEqual([4, 3, 1])
    await expectRestoresTo(before)
  })
})

// ---------------------------------------------------------------- parseBackup

describe('parseBackup', () => {
  it('accepts what makeBackup wrote, and sums it up', async () => {
    await seed()
    await setSetting('theme', 'dark')
    const backup = await makeBackup(NOW)

    expect(parseBackup(JSON.stringify(backup))).toStrictEqual({
      ok: true,
      backup,
      summary: { meds: 4, logs: 3, exportedAt: NOW },
    })
  })

  it('accepts a file with no meds and no history', () => {
    const empty = file({ meds: [], doseLogs: [], snoozes: [] })

    expect(parseBackup(empty)).toMatchObject({ ok: true, summary: { meds: 0, logs: 0, exportedAt: NOW } })
  })

  it('gives clean copies that hold only the known fields', () => {
    const messy = JSON.stringify({
      app: 'tabs-meds',
      version: 1,
      exportedAt: NOW,
      outbox: [{ kind: 'putRules' }],
      rulesRevision: 9,
      meds: [
        {
          ...med({
            look: { shape: 'round', color: 'white', glow: true },
            periods: [period({ schedule: { kind: 'weekdays', days: [1], times: ['08:00'], loud: true }, endDate: '2026-12-31', to: 5, extra: 1 })],
          }),
          extra: 1,
        },
      ],
      doseLogs: [{ ...log(), extra: 1 }],
      snoozes: [{ ...snooze(), extra: 1 }],
      settings: { theme: 'light', timeFormat: '12h', device: { deviceId: 'd', token: 't', vapidKey: 'v' } },
      extra: 1,
    })

    const { backup } = parseBackup(messy) as { ok: true; backup: BackupFile }

    expect(backup).toStrictEqual({
      app: 'tabs-meds',
      version: 1,
      exportedAt: NOW,
      meds: [
        {
          id: 'med-1',
          name: 'Metformin',
          amount: 1,
          unit: 'tablet',
          look: { shape: 'round', color: 'white' },
          periods: [
            { schedule: { kind: 'weekdays', days: [1], times: ['08:00'] }, startDate: '2026-12-01', endDate: '2026-12-31', from: 0, to: 5 },
          ],
          status: 'active',
          createdAt: 0,
        },
      ],
      doseLogs: [{ id: 'log-1', medId: 'med-1', slotAt: SLOT, action: 'taken', at: SLOT }],
      snoozes: [{ id: 'snooze-1', medId: 'med-1', slotAt: SLOT, fireAt: SLOT + 600_000 }],
      settings: { theme: 'light', timeFormat: '12h' },
    })
  })

  describe('not_json', () => {
    it.each(['', 'not json', '{', '{"app": "tabs-meds", ', "{'app': 'tabs-meds'}", '<html></html>', 'undefined'])(
      'says the file is not JSON for %j',
      (text) => {
        expect(parseBackup(text)).toStrictEqual({ ok: false, reason: 'not_json' })
      },
    )
  })

  describe('not_tabs', () => {
    it.each([
      ['null', 'null'],
      ['an array', '[]'],
      ['a number', '42'],
      ['a string', '"tabs-meds"'],
      ['an empty object', '{}'],
      ['an array that holds a backup', `[${file()}]`],
      ['JSON of another app', JSON.stringify({ app: 'other-app', version: 1, meds: [], doseLogs: [], snoozes: [] })],
      ['JSON with no app', JSON.stringify({ version: 1, meds: [], doseLogs: [], snoozes: [] })],
      ['an app name in another case', file({ app: 'Tabs-Meds' })],
      ['another app at version 2', file({ app: 'other-app', version: 2 })],
    ])('says the file is not from Tabs Meds for %s', (_label, text) => {
      expect(parseBackup(text)).toStrictEqual({ ok: false, reason: 'not_tabs' })
    })
  })

  describe('newer_version', () => {
    it.each([
      ['version 2', file({ version: 2 })],
      ['version 3', file({ version: 3 })],
      ['version 99', file({ version: 99 })],
      ['version 2 of a layout this app cannot read', JSON.stringify({ app: 'tabs-meds', version: 2, entries: [] })],
    ])('says the file is from a newer app for %s', (_label, text) => {
      expect(parseBackup(text)).toStrictEqual({ ok: false, reason: 'newer_version' })
    })
  })

  describe('the envelope', () => {
    const cases: [string, Json][] = [
      ['no version', { version: undefined }],
      ['version 0', { version: 0 }],
      ['a negative version', { version: -1 }],
      ['a version in text', { version: '1' }],
      ['a null version', { version: null }],
      ['no exportedAt', { exportedAt: undefined }],
      ['an exportedAt in text', { exportedAt: '2026-12-09' }],
      ['a null exportedAt', { exportedAt: null }],
      ['an infinite exportedAt', { exportedAt: INFINITE }],
      ['no meds list', { meds: undefined }],
      ['meds that is not a list', { meds: {} }],
      ['no doseLogs list', { doseLogs: undefined }],
      ['doseLogs that is not a list', { doseLogs: 'none' }],
      ['no snoozes list', { snoozes: undefined }],
      ['snoozes that is not a list', { snoozes: null }],
      ['no settings', { settings: undefined }],
      ['settings that is not an object', { settings: [] }],
      ['an unknown theme', { settings: { theme: 'sepia', timeFormat: '12h' } }],
      ['no theme', { settings: { timeFormat: '12h' } }],
      ['an unknown time format', { settings: { theme: 'dark', timeFormat: '36h' } }],
      ['no time format', { settings: { theme: 'dark' } }],
    ]

    it.each(cases)('rejects a file with %s', (_label, patch) => {
      expect(parseBackup(file(patch))).toStrictEqual(INVALID)
    })

    it.each(['system', 'light', 'dark'])('accepts the theme %s', (theme) => {
      expect(parseBackup(file({ settings: { theme, timeFormat: '12h' } })).ok).toBe(true)
    })

    it.each(['device', '12h', '24h'])('accepts the time format %s', (timeFormat) => {
      expect(parseBackup(file({ settings: { theme: 'dark', timeFormat } })).ok).toBe(true)
    })
  })

  describe('a med', () => {
    const cases: [string, Json][] = [
      ['no id', { id: undefined }],
      ['an empty id', { id: '' }],
      ['an id that is a number', { id: 7 }],
      ['no name', { name: undefined }],
      ['an empty name', { name: '' }],
      ['a name that is a number', { name: 5 }],
      ['a name of only spaces', { name: '   ' }],
      ['a name of only a tab and a line break', { name: '\t\n' }],
      ['a name of only non-breaking spaces', { name: '\u00a0\u00a0' }],
      ['no amount', { amount: undefined }],
      ['an amount of 0', { amount: 0 }],
      ['a negative amount', { amount: -1 }],
      ['an amount in text', { amount: '1' }],
      ['a null amount', { amount: null }],
      ['an infinite amount', { amount: INFINITE }],
      ['no unit', { unit: undefined }],
      ['an unknown unit', { unit: 'pill' }],
      ['a unit that is a number', { unit: 1 }],
      ['a note that is a number', { note: 5 }],
      ['a null note', { note: null }],
      ['a look that is text', { look: 'round' }],
      ['a null look', { look: null }],
      ['a look with no color', { look: { shape: 'round' } }],
      ['a look with no shape', { look: { color: 'white' } }],
      ['an unknown shape', { look: { shape: 'cube', color: 'white' } }],
      ['an unknown color', { look: { shape: 'round', color: 'purple' } }],
      ['no periods', { periods: undefined }],
      ['an empty periods list', { periods: [] }],
      ['periods that is not a list', { periods: {} }],
      ['a period that is null', { periods: [null] }],
      ['a good period and a bad one', { periods: [period(), period({ from: 'then' })] }],
      ['no status', { status: undefined }],
      ['an unknown status', { status: 'paused' }],
      ['no createdAt', { createdAt: undefined }],
      ['a createdAt in text', { createdAt: 'today' }],
      ['an infinite createdAt', { createdAt: INFINITE }],
    ]

    it.each(cases)('rejects a med with %s', (_label, patch) => {
      expect(parseBackup(fileWithMed(patch))).toStrictEqual(INVALID)
    })

    it('rejects a med that is not an object', () => {
      expect(parseBackup(file({ meds: ['Metformin'] }))).toStrictEqual(INVALID)
    })

    it.each(UNITS)('accepts the unit %s', (unit) => {
      expect(parseBackup(fileWithMed({ unit })).ok).toBe(true)
    })

    it.each(SHAPES)('accepts the look shape %s', (shape) => {
      expect(parseBackup(fileWithMed({ look: { shape, color: 'white' } })).ok).toBe(true)
    })

    it.each(COLORS)('accepts the look color %s', (color) => {
      expect(parseBackup(fileWithMed({ look: { shape: 'round', color } })).ok).toBe(true)
    })

    it('accepts a name with spaces around its words, and keeps it as it is', () => {
      const result = parseBackup(fileWithMed({ name: '  Metformin  XR ' }))

      expect(result.ok && result.backup.meds[0].name).toBe('  Metformin  XR ')
    })

    it('accepts a med with no note and no look, an empty note, and a half amount', () => {
      expect(parseBackup(fileWithMed({ note: '', amount: 0.5 })).ok).toBe(true)
      expect(parseBackup(fileWithMed({ note: undefined, look: undefined })).ok).toBe(true)
    })

    it.each(['active', 'finished'])('accepts the status %s', (status) => {
      expect(parseBackup(fileWithMed({ status })).ok).toBe(true)
    })

    it('rejects two meds with the same id', () => {
      expect(parseBackup(file({ meds: [med(), med({ name: 'Amlodipine' })] }))).toStrictEqual(INVALID)
    })
  })

  describe('a period', () => {
    const cases: [string, Json][] = [
      ['no from', { from: undefined }],
      ['a from in text', { from: '0' }],
      ['an infinite from', { from: INFINITE }],
      ['a to in text', { to: '5' }],
      ['a null to', { to: null }],
      ['a to before from', { from: 10, to: 9 }],
      ['no startDate', { startDate: undefined }],
      ['a startDate that is a number', { startDate: 20261201 }],
      ['an endDate that is a number', { endDate: 20261231 }],
      ['a null endDate', { endDate: null }],
      ['no schedule', { schedule: undefined }],
      ['a schedule that is text', { schedule: 'daily' }],
      ['a schedule with no kind', { schedule: { times: ['08:00'] } }],
      ['an unknown schedule kind', { schedule: { kind: 'monthly', times: ['08:00'] } }],
      ['a schedule kind in another case', { schedule: { kind: 'Daily', times: ['08:00'] } }],
    ]

    it.each(cases)('rejects a period with %s', (_label, patch) => {
      expect(parseBackup(fileWithMed({ periods: [period(patch)] }))).toStrictEqual(INVALID)
    })

    it('accepts a to equal to or after from, and an endDate equal to the startDate', () => {
      expect(parseBackup(fileWithMed({ periods: [period({ from: 10, to: 10 })] })).ok).toBe(true)
      expect(parseBackup(fileWithMed({ periods: [period({ from: 10, to: 11 })] })).ok).toBe(true)
      expect(parseBackup(fileWithMed({ periods: [period({ endDate: '2026-12-01' })] })).ok).toBe(true)
    })

    it('accepts as-needed with nothing else, and drops fields it does not know', () => {
      const result = parseBackup(fileWithMed({ periods: [scheduled({ kind: 'asNeeded', times: ['08:00'] })] }))

      expect(result.ok && result.backup.meds[0].periods[0].schedule).toStrictEqual({ kind: 'asNeeded' })
    })
  })

  // A restored med must never carry a schedule the reminder server would reject: reminders
  // built from it would silently stop. parseBackup asks validateRules, the server's own check,
  // about the rule the phone would send for each period. These cases show the question is
  // asked about every kind and every field; what the server accepts is tested in shared.
  describe('a schedule is held to what the reminder server accepts', () => {
    /** The reminder rule for a timed period: its schedule with its dates. */
    const ruleOf = (p: Json): unknown => ({
      ...(p.schedule as object),
      startDate: p.startDate,
      ...(p.endDate === undefined ? {} : { endDate: p.endDate }),
    })

    /** A restore takes a timed period exactly when the server takes its rule, as `ok` says. */
    function expectPeriod(p: Json, ok: boolean): void {
      expect(parseBackup(fileWithMed({ periods: [p] })).ok, 'restore').toBe(ok)
      expect(validateRules([ruleOf(p)]).ok, 'server').toBe(ok)
    }

    /** n times that differ, n <= 24. */
    const times = (n: number): string[] => Array.from({ length: n }, (_, hour) => `${String(hour).padStart(2, '0')}:00`)
    const daily = (value: unknown): Json => scheduled({ kind: 'daily', times: value })
    const weekdays = (days: unknown, value: unknown = ['08:00']): Json => scheduled({ kind: 'weekdays', days, times: value })
    const interval = (everyHours: unknown, startTime: unknown = '08:00'): Json => scheduled({ kind: 'interval', everyHours, startTime })

    const cases: { label: string; period: Json; ok: boolean }[] = [
      { label: 'daily at the first and last minute of the day', period: daily(['00:00', '23:59']), ok: true },
      { label: 'daily with the most times a rule takes', period: daily(times(LIMITS.maxTimesPerRule)), ok: true },
      { label: 'daily with one time too many', period: daily([...times(LIMITS.maxTimesPerRule), '08:30']), ok: false },
      { label: 'daily at 24:00', period: daily(['24:00']), ok: false },
      { label: 'daily with a bad time after good ones', period: daily(['08:00', '20:00', '8:00']), ok: false },
      { label: 'daily with no times', period: daily([]), ok: false },
      { label: 'daily with no times key', period: daily(undefined), ok: false },
      { label: 'weekdays on Sunday and Saturday', period: weekdays([0, 6]), ok: true },
      { label: 'weekdays on day 7', period: weekdays([7]), ok: false },
      { label: 'weekdays on day 1.5', period: weekdays([1.5]), ok: false },
      { label: 'weekdays on no days', period: weekdays([]), ok: false },
      { label: 'weekdays on no days key', period: weekdays(undefined), ok: false },
      { label: 'weekdays with a bad time', period: weekdays([1], ['12:60']), ok: false },
      { label: 'weekdays with no times', period: weekdays([1], []), ok: false },
      { label: 'an interval of every 24 hours', period: interval(LIMITS.maxEveryHours), ok: true },
      { label: 'an interval of every 0 hours', period: interval(0), ok: false },
      { label: 'an interval of every 25 hours', period: interval(LIMITS.maxEveryHours + 1), ok: false },
      { label: 'an interval of every 1.5 hours', period: interval(1.5), ok: false },
      { label: 'an interval with no everyHours', period: interval(undefined), ok: false },
      { label: 'an interval starting at 24:00', period: interval(8, '24:00'), ok: false },
      { label: 'an interval with no startTime', period: scheduled({ kind: 'interval', everyHours: 8 }), ok: false },
      { label: 'the kind monthly', period: scheduled({ kind: 'monthly', times: ['08:00'] }), ok: false },
      { label: 'the kind DAILY', period: scheduled({ kind: 'DAILY', times: ['08:00'] }), ok: false },
      { label: 'a startDate of a leap day', period: period({ startDate: '2028-02-29' }), ok: true },
      { label: 'a startDate that is not a real day', period: period({ startDate: '2026-02-30' }), ok: false },
      { label: 'a startDate that is not padded', period: period({ startDate: '2026-12-1' }), ok: false },
      { label: 'no startDate', period: period({ startDate: undefined }), ok: false },
      { label: 'an endDate on the startDate', period: period({ endDate: '2026-12-01' }), ok: true },
      { label: 'an endDate that is not a real day', period: period({ endDate: '2026-12-99' }), ok: false },
      { label: 'an endDate before the startDate', period: period({ endDate: '2026-11-30' }), ok: false },
      { label: 'a null endDate', period: period({ endDate: null }), ok: false },
    ]

    it.each(cases)('$label: ok is $ok', ({ period: p, ok }) => {
      expectPeriod(p, ok)
    })

    // As-needed sends the server no rule, but its dates are still checked, the same way.
    it.each([
      { label: 'good dates', patch: { endDate: '2026-12-31' }, ok: true },
      { label: 'an endDate on the startDate', patch: { endDate: '2026-12-01' }, ok: true },
      { label: 'no endDate', patch: {}, ok: true },
      { label: 'a startDate that is not a real day', patch: { startDate: '2026-02-30' }, ok: false },
      { label: 'no startDate', patch: { startDate: undefined }, ok: false },
      { label: 'an endDate that is not a real day', patch: { endDate: '2026-12-99' }, ok: false },
      { label: 'an endDate before the startDate', patch: { endDate: '2026-11-30' }, ok: false },
      { label: 'a null endDate', patch: { endDate: null }, ok: false },
    ])('as-needed with $label: ok is $ok', ({ patch, ok }) => {
      const result = parseBackup(fileWithMed({ periods: [scheduled({ kind: 'asNeeded' }, patch)] }))

      expect(result.ok).toBe(ok)
    })

    it('keeps the dates of an as-needed period as they were', () => {
      const result = parseBackup(fileWithMed({ periods: [scheduled({ kind: 'asNeeded' }, { startDate: '2026-12-03', endDate: '2026-12-20' })] }))

      expect(result.ok && result.backup.meds[0].periods[0]).toStrictEqual({
        schedule: { kind: 'asNeeded' },
        startDate: '2026-12-03',
        endDate: '2026-12-20',
        from: 0,
      })
    })

    // A file may carry more than a kind uses (an app that wrote more); that is dropped, not refused.
    it.each([
      { label: 'daily', schedule: { kind: 'daily', times: ['08:00'], days: [1], loud: true }, clean: { kind: 'daily', times: ['08:00'] } },
      {
        label: 'weekdays',
        schedule: { kind: 'weekdays', days: [1], times: ['08:00'], everyHours: 8, loud: true },
        clean: { kind: 'weekdays', days: [1], times: ['08:00'] },
      },
      {
        label: 'interval',
        schedule: { kind: 'interval', everyHours: 8, startTime: '08:00', times: ['24:00'], loud: true },
        clean: { kind: 'interval', everyHours: 8, startTime: '08:00' },
      },
      { label: 'as-needed', schedule: { kind: 'asNeeded', times: ['24:00'], loud: true }, clean: { kind: 'asNeeded' } },
    ])('drops the fields a $label schedule does not use, instead of refusing the file', ({ schedule, clean }) => {
      const result = parseBackup(fileWithMed({ periods: [scheduled(schedule)] }))

      expect(result.ok && result.backup.meds[0].periods[0].schedule).toStrictEqual(clean)
    })

    it('checks every period of a med, not just the current one', () => {
      const bad = period({ schedule: { kind: 'daily', times: ['24:00'] }, to: 5 })
      const good = period({ from: 5 })

      expect(parseBackup(fileWithMed({ periods: [bad, good] }))).toStrictEqual(INVALID)
    })
  })

  describe('a dose log', () => {
    const cases: [string, Json][] = [
      ['no id', { id: undefined }],
      ['an empty id', { id: '' }],
      ['an id that is a number', { id: 3 }],
      ['no medId', { medId: undefined }],
      ['an empty medId', { medId: '' }],
      ['a medId that is no med in the file', { medId: 'someone-else' }],
      ['no slotAt', { slotAt: undefined }],
      ['a slotAt in text', { slotAt: 'morning' }],
      ['an infinite slotAt', { slotAt: INFINITE }],
      ['no action', { action: undefined }],
      ['an unknown action', { action: 'missed' }],
      ['an action in another case', { action: 'Taken' }],
      ['no at', { at: undefined }],
      ['an at in text', { at: 'noon' }],
      ['a null at', { at: null }],
      ['an infinite at', { at: INFINITE }],
    ]

    it.each(cases)('rejects a log with %s', (_label, patch) => {
      expect(parseBackup(fileWithLog(patch))).toStrictEqual(INVALID)
    })

    it('rejects a log that is not an object', () => {
      expect(parseBackup(file({ doseLogs: [null] }))).toStrictEqual(INVALID)
    })

    it.each(['taken', 'skipped'])('accepts the action %s', (action) => {
      expect(parseBackup(fileWithLog({ action })).ok).toBe(true)
    })

    it('rejects two logs for one med and slot, under different ids', () => {
      expect(parseBackup(file({ doseLogs: [log(), log({ id: 'log-2', at: SLOT + 1 })] }))).toStrictEqual(INVALID)
    })

    it('rejects two logs with the same id', () => {
      expect(parseBackup(file({ doseLogs: [log(), log({ slotAt: SLOT + DAY })] }))).toStrictEqual(INVALID)
    })

    it('accepts one slot logged for two meds, and one med logged at two slots', () => {
      const second = med({ id: 'med-2', name: 'Amlodipine' })
      const bothMeds = file({ meds: [med(), second], doseLogs: [log(), log({ id: 'log-2', medId: 'med-2' })] })
      const bothSlots = file({ doseLogs: [log(), log({ id: 'log-2', slotAt: SLOT + DAY })] })

      expect(parseBackup(bothMeds).ok).toBe(true)
      expect(parseBackup(bothSlots).ok).toBe(true)
    })
  })

  describe('a snooze', () => {
    const cases: [string, Json][] = [
      ['no id', { id: undefined }],
      ['an empty id', { id: '' }],
      ['an id that is a number', { id: 3 }],
      ['no medId', { medId: undefined }],
      ['a medId that is no med in the file', { medId: 'someone-else' }],
      ['no slotAt', { slotAt: undefined }],
      ['a slotAt in text', { slotAt: 'morning' }],
      ['an infinite slotAt', { slotAt: INFINITE }],
      ['no fireAt', { fireAt: undefined }],
      ['a fireAt in text', { fireAt: 'soon' }],
      ['a null fireAt', { fireAt: null }],
      ['an infinite fireAt', { fireAt: INFINITE }],
    ]

    it.each(cases)('rejects a snooze with %s', (_label, patch) => {
      expect(parseBackup(fileWithSnooze(patch))).toStrictEqual(INVALID)
    })

    it('rejects a snooze that is not an object', () => {
      expect(parseBackup(file({ snoozes: [7] }))).toStrictEqual(INVALID)
    })

    it('rejects two snoozes with the same id', () => {
      expect(parseBackup(file({ snoozes: [snooze(), snooze({ fireAt: SLOT + 1_200_000 })] }))).toStrictEqual(INVALID)
    })

    it('accepts a dose snoozed more than once, under different ids', () => {
      const twice = file({ snoozes: [snooze(), snooze({ id: 'snooze-2', fireAt: SLOT + 1_200_000 })] })

      expect(parseBackup(twice).ok).toBe(true)
    })
  })

  it('allows the same id in different tables (ids are unique per table)', () => {
    const same = file({ meds: [med({ id: 'x' })], doseLogs: [log({ id: 'x', medId: 'x' })], snoozes: [snooze({ id: 'x', medId: 'x' })] })

    expect(parseBackup(same).ok).toBe(true)
  })
})

// ---------------------------------------------------------------- restoring a bad file (Review Focus)

describe('restoring a file that is not a good backup', () => {
  it.each([
    ['invalid JSON', '{"app": "tabs-meds", "version": 1, ', 'not_json'],
    ["another app's JSON", JSON.stringify({ app: 'other-app', version: 1, meds: [], doseLogs: [], snoozes: [] }), 'not_tabs'],
    ['version 2', file({ version: 2 }), 'newer_version'],
    ['a med missing periods', fileWithMed({ periods: undefined }), 'invalid'],
    ['a med with a schedule the server would reject', fileWithMed({ periods: [period({ schedule: { kind: 'daily', times: ['24:00'] } })] }), 'invalid'],
    ['a log for a med that is not in the file', fileWithLog({ medId: 'someone-else' }), 'invalid'],
    ['two logs for one slot', file({ doseLogs: [log(), log({ id: 'log-2' })] }), 'invalid'],
  ] as const)('%s: says why, and changes nothing', async (_label, text, reason) => {
    await seed()
    await seedRegistration()
    await setSetting('theme', 'dark')
    const before = await tables()

    const result = await restoreFile(text)

    expect(result).toStrictEqual({ ok: false, reason })
    expect(await tables()).toStrictEqual(before)
  })
})

// ---------------------------------------------------------------- replaceAllData: restore

describe('replaceAllData with a backup (restore)', () => {
  it('replaces the meds, logs and snoozes with the file\'s, and sets the display settings', async () => {
    await seed()
    await setSetting('theme', 'dark')
    await setSetting('timeFormat', '24h')
    const backup = backupOf(file())

    await replaceAllData(backup)

    expect(await db.meds.toArray()).toStrictEqual(backup.meds)
    expect(await db.doseLogs.toArray()).toStrictEqual(backup.doseLogs)
    expect(await db.snoozes.toArray()).toStrictEqual(backup.snoozes)
    expect(await getSetting('theme')).toBe('light')
    expect(await getSetting('timeFormat')).toBe('12h')
  })

  it('reproduces identical tables from a backup of them, whatever the phone holds by then', async () => {
    await seed()
    await seedRegistration()
    await setSetting('theme', 'dark')
    await setSetting('timeFormat', '12h')
    const before = await tables()
    const backup = backupOf(JSON.stringify(await makeBackup(NOW)))
    // The data changes after the backup was made.
    await db.meds.delete('med-daily')
    await db.meds.add(makeMed({ name: 'Newcomer' }))
    await db.doseLogs.clear()
    await db.snoozes.add(makeSnooze())
    await setSetting('theme', 'light')

    await replaceAllData(backup)

    expect(await tables()).toStrictEqual(before)
  })

  it('fills an empty phone (a new one) with the backup, and sets up nothing else', async () => {
    const rows = await seed()
    await setSetting('theme', 'dark')
    await setSetting('timeFormat', '24h')
    const backup = backupOf(JSON.stringify(await makeBackup(NOW)))
    await resetDb()

    await replaceAllData(backup)

    expect(await db.meds.toArray()).toStrictEqual(byId(rows.meds))
    expect(await db.doseLogs.toArray()).toStrictEqual(byId(rows.doseLogs))
    expect(await db.snoozes.toArray()).toStrictEqual(byId(rows.snoozes))
    expect(await db.settings.toArray()).toStrictEqual([
      { key: 'theme', value: 'dark' },
      { key: 'timeFormat', value: '24h' },
    ])
    expect(await db.outbox.count()).toBe(0)
  })

  it("keeps this phone's registration, rules revision, time zone, reminder notes and outbox", async () => {
    await seed()
    await seedRegistration()
    await setSetting('missedReviewedUntil', NOW)
    await setSetting('remindersHiddenUntil', NOW + DAY)
    const kept = [...REGISTRATION, { key: 'missedReviewedUntil', value: NOW }, { key: 'remindersHiddenUntil', value: NOW + DAY }]
    const outbox = await db.outbox.toArray()

    await replaceAllData(backupOf(file()))

    const settings = await db.settings.toArray()
    for (const row of kept) expect(settings, row.key).toContainEqual(row)
    expect(await db.outbox.toArray()).toStrictEqual(outbox)
  })

  it('does not take a registration from the file', async () => {
    const withDevice = file({
      settings: { theme: 'light', timeFormat: '12h', device: { deviceId: 'x', token: 'x', vapidKey: 'x' }, rulesRevision: 99 },
      outbox: [{ kind: 'putRules' }],
    })

    await replaceAllData(backupOf(withDevice))

    expect(await getSetting('device')).toBeNull()
    expect(await getSetting('rulesRevision')).toBe(0)
    expect(await db.outbox.count()).toBe(0)
  })

  it('changes nothing when a write fails part-way, because it is all one transaction', async () => {
    await seed()
    await seedRegistration()
    await setSetting('theme', 'dark')
    const before = await tables()
    // Not a file parseBackup would give: two logs for one slot, which the unique index refuses after the tables were cleared.
    const broken: BackupFile = {
      ...backupOf(file()),
      doseLogs: [makeLog({ medId: 'med-1', slotAt: SLOT }), makeLog({ medId: 'med-1', slotAt: SLOT })],
    }

    await expect(replaceAllData(broken)).rejects.toThrow()

    expect(await tables()).toStrictEqual(before)
  })

  it('has an undo that puts the earlier tables back exactly', async () => {
    await seed()
    await seedRegistration()
    await setSetting('theme', 'dark')
    await setSetting('timeFormat', '24h')
    const before = await tables()
    const undo = await replaceAllData(backupOf(file()))
    expect(await tables()).not.toStrictEqual(before)

    await undo()

    expect(await tables()).toStrictEqual(before)
  })

  it('has an undo that deletes the setting rows the restore added, and puts back the ones it changed', async () => {
    await seed()
    await setSetting('theme', 'dark') // timeFormat has no row yet
    const undo = await replaceAllData(backupOf(file()))
    expect(await db.settings.toArray()).toStrictEqual([
      { key: 'theme', value: 'light' },
      { key: 'timeFormat', value: '12h' },
    ])

    await undo()

    expect(await db.settings.toArray()).toStrictEqual([{ key: 'theme', value: 'dark' }])
  })

  it('has an undo that also removes whatever was written since, so the data is exactly as it was', async () => {
    const rows = await seed()
    const undo = await replaceAllData(backupOf(file()))
    await db.doseLogs.add(makeLog({ medId: 'med-1', slotAt: SLOT + DAY }))

    await undo()

    expect(await db.meds.toArray()).toStrictEqual(byId(rows.meds))
    expect(await db.doseLogs.toArray()).toStrictEqual(byId(rows.doseLogs))
    expect(await db.snoozes.toArray()).toStrictEqual(byId(rows.snoozes))
  })

  it('has an undo that leaves the registration and reminder notes alone, even where they changed since', async () => {
    await seed()
    await seedRegistration()
    const undo = await replaceAllData(backupOf(file()))
    await setSetting('rulesRevision', 8) // the phone sent its new rules to the server
    await setSetting('missedReviewedUntil', NOW)

    await undo()

    expect(await getSetting('rulesRevision')).toBe(8)
    expect(await getSetting('missedReviewedUntil')).toBe(NOW)
  })
})

// ---------------------------------------------------------------- replaceAllData: wipe

describe('replaceAllData with null (wipe)', () => {
  it('clears the meds, logs and snoozes, and resets the display settings and reminder notes to their defaults', async () => {
    await seed()
    await setSetting('theme', 'dark')
    await setSetting('timeFormat', '24h')
    await setSetting('missedReviewedUntil', NOW)
    await setSetting('remindersHiddenUntil', NOW + DAY)

    await replaceAllData(null)

    expect(await db.meds.count()).toBe(0)
    expect(await db.doseLogs.count()).toBe(0)
    expect(await db.snoozes.count()).toBe(0)
    for (const key of ['theme', 'timeFormat', 'missedReviewedUntil', 'remindersHiddenUntil'] as const) {
      expect(await getSetting(key), key).toStrictEqual(DEFAULT_SETTINGS[key])
    }
  })

  it("keeps this phone's registration, rules revision, time zone and outbox", async () => {
    await seed()
    await seedRegistration()
    const outbox = await db.outbox.toArray()

    await replaceAllData(null)

    expect(await db.settings.toArray()).toStrictEqual(REGISTRATION.toSorted((a, b) => a.key.localeCompare(b.key)))
    expect(await db.outbox.toArray()).toStrictEqual(outbox)
  })

  it('has an undo that brings everything back (Review Focus)', async () => {
    await seed()
    await seedRegistration()
    await setSetting('theme', 'dark')
    await setSetting('timeFormat', '24h')
    await setSetting('missedReviewedUntil', NOW)
    await setSetting('remindersHiddenUntil', NOW + DAY)
    const before = await tables()
    const undo = await replaceAllData(null)

    await undo()

    expect(await tables()).toStrictEqual(before)
  })

  it('has an undo that leaves no setting rows behind where there were none', async () => {
    await seed()
    const undo = await replaceAllData(null)

    await undo()

    expect(await db.settings.count()).toBe(0)
    expect(await db.meds.count()).toBe(4)
  })

  it('is harmless on an empty database, and so is its undo', async () => {
    const undo = await replaceAllData(null)
    await undo()

    expect(await tables()).toStrictEqual({ meds: [], doseLogs: [], snoozes: [], settings: [], outbox: [] })
  })

  it('has an undo that leaves the registration alone, even where it changed since', async () => {
    await seed()
    await seedRegistration()
    const undo = await replaceAllData(null)
    await setSetting('rulesRevision', 8)

    await undo()

    expect(await getSetting('rulesRevision')).toBe(8)
  })
})

// ---------------------------------------------------------------- undo

describe('the undo of replaceAllData', () => {
  it('can be run twice (a double tap) and ends as it did the first time', async () => {
    await seed()
    await setSetting('theme', 'dark')
    const before = await tables()
    const undo = await replaceAllData(null)

    await undo()
    await undo()

    expect(await tables()).toStrictEqual(before)
  })

  it('can be run twice at once', async () => {
    await seed()
    const before = await tables()
    const undo = await replaceAllData(null)

    await Promise.all([undo(), undo()])

    expect(await tables()).toStrictEqual(before)
  })

  it('still brings the data back when the same wipe ran twice (a double tap on Delete all data)', async () => {
    await seed()
    await setSetting('theme', 'dark')
    const before = await tables()
    const firstUndo = await replaceAllData(null)
    await replaceAllData(null)

    await firstUndo()

    expect(await tables()).toStrictEqual(before)
  })

  it('makes a wipe and its undo show at once in useSetting', async () => {
    await setSetting('theme', 'dark')
    const { result } = renderHook(() => useSetting('theme'))
    await waitFor(() => expect(result.current).toBe('dark'))

    const undo = await replaceAllData(null)
    await waitFor(() => expect(result.current).toBe(DEFAULT_SETTINGS.theme))

    await undo()
    await waitFor(() => expect(result.current).toBe('dark'))
  })
})
