import { renderHook, waitFor } from '@testing-library/react'
import { LIMITS, validateRules } from '@tabs-meds/shared'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../db/db'
import { COLORS, DEFAULT_SETTINGS, SHAPES, UNITS, type Settings } from '../domain/types'
import { makeLog, makeMed, makeSnooze, resetDb } from '../test/db'
import { makeBackup, parseBackup, replaceAllData, type BackupFile } from './backup'
import { getSetting, setSetting, useSetting } from './settings'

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
  // built from it would silently stop. Each case is checked against validateRules itself,
  // on the rule the phone would send for that period.
  describe('a schedule is held to what the reminder server accepts', () => {
    /** Does a restore accept a med whose only period is `p`? */
    const accepts = (p: Json): boolean => parseBackup(fileWithMed({ periods: [p] })).ok

    /** The reminder rule for a period: its schedule with its dates (as-needed sends none). */
    const ruleOf = (p: Json): unknown => ({
      ...(p.schedule as object),
      startDate: p.startDate,
      ...(p.endDate === undefined ? {} : { endDate: p.endDate }),
    })

    /** A restore takes the period exactly when the server takes its rule, and both are as `ok` says. */
    function expectPeriod(p: Json, ok: boolean): void {
      expect(accepts(p), 'restore').toBe(ok)
      expect(validateRules([ruleOf(p)]).ok, 'server').toBe(ok)
    }

    const daily = (times: unknown): Json => scheduled({ kind: 'daily', times })
    const weekdays = (days: unknown, times: unknown = ['08:00']): Json => scheduled({ kind: 'weekdays', days, times })
    const interval = (everyHours: unknown, startTime: unknown = '08:00'): Json => scheduled({ kind: 'interval', everyHours, startTime })

    /** n times that differ, n <= 24. */
    const times = (n: number): string[] => Array.from({ length: n }, (_, hour) => `${String(hour).padStart(2, '0')}:00`)
    const pad = (n: number, width: number): string => String(n).padStart(width, '0')

    describe('"HH:MM" is a real 24-hour time from 00:00 to 23:59', () => {
      const cases: [unknown, boolean][] = [
        ['00:00', true],
        ['08:05', true],
        ['12:59', true],
        ['19:30', true],
        ['23:59', true],
        ['24:00', false],
        ['25:00', false],
        ['12:60', false],
        ['99:99', false],
        ['8:00', false],
        ['08:0', false],
        ['0800', false],
        ['08.00', false],
        ['08:00:00', false],
        [' 08:00', false],
        ['08:00 ', false],
        ['08:00\n', false],
        ['08:00 PM', false],
        ['', false],
        ['８:００', false], // full-width digits
        [800, false],
        [null, false],
        [['08:00'], false],
      ]

      it.each(cases)('a daily time of %j: ok is %s', (time, ok) => {
        expectPeriod(daily([time]), ok)
      })

      it.each(cases)('a weekdays time of %j: ok is %s', (time, ok) => {
        expectPeriod(weekdays([1], [time]), ok)
      })

      it.each(cases)('an interval startTime of %j: ok is %s', (time, ok) => {
        expectPeriod(interval(8, time), ok)
      })

      it('takes a later bad time in the list', () => {
        expectPeriod(daily(['08:00', '20:00', '24:00']), false)
      })

      it('takes exactly the times from 00:00 to 23:59, as validateRules does', () => {
        let accepted = 0
        for (let hour = 0; hour <= 30; hour++) {
          for (let minute = 0; minute <= 70; minute++) {
            const p = daily([`${pad(hour, 2)}:${pad(minute, 2)}`])
            expect(accepts(p), `${hour}:${minute}`).toBe(validateRules([ruleOf(p)]).ok)
            if (accepts(p)) accepted++
          }
        }
        expect(accepted).toBe(24 * 60)
      })

      it('treats a missing startTime as bad', () => {
        expectPeriod(scheduled({ kind: 'interval', everyHours: 8 }), false)
      })
    })

    describe('times has 1 to LIMITS.maxTimesPerRule entries', () => {
      // The server counts duplicate times toward the limit but does not refuse them.
      const cases: { label: string; value: unknown; ok: boolean }[] = [
        { label: 'one time', value: ['08:00'], ok: true },
        { label: 'the most times allowed', value: times(LIMITS.maxTimesPerRule), ok: true },
        { label: 'the same time twice', value: ['08:00', '08:00'], ok: true },
        { label: 'no times', value: [], ok: false },
        { label: 'one time too many', value: [...times(LIMITS.maxTimesPerRule), '08:30'], ok: false },
        { label: 'a time that is not in a list', value: '08:00', ok: false },
        { label: 'null', value: null, ok: false },
        { label: 'an object', value: { 0: '08:00' }, ok: false },
        { label: 'no times key', value: undefined, ok: false },
      ]

      it.each(cases)('daily with $label: ok is $ok', ({ value, ok }) => {
        expectPeriod(daily(value), ok)
      })

      it.each(cases)('weekdays with $label: ok is $ok', ({ value, ok }) => {
        expectPeriod(scheduled({ kind: 'weekdays', days: [1], times: value }), ok)
      })
    })

    describe('days has 1 to 7 entries, each an integer from 0 to 6', () => {
      // Likewise for days: the server limits the entries to 7 but does not refuse a repeated day.
      const cases: { label: string; value: unknown; ok: boolean }[] = [
        { label: 'Sunday', value: [0], ok: true },
        { label: 'Saturday', value: [6], ok: true },
        { label: 'Monday to Friday', value: [1, 2, 3, 4, 5], ok: true },
        { label: 'every day', value: [0, 1, 2, 3, 4, 5, 6], ok: true },
        { label: 'the same day seven times', value: [1, 1, 1, 1, 1, 1, 1], ok: true },
        { label: 'no days', value: [], ok: false },
        { label: 'eight entries', value: [0, 1, 2, 3, 4, 5, 6, 0], ok: false },
        { label: 'day 7', value: [7], ok: false },
        { label: 'day -1', value: [-1], ok: false },
        { label: 'day 1.5', value: [1.5], ok: false },
        { label: 'a day in text', value: ['1'], ok: false },
        { label: 'a null day', value: [null], ok: false },
        { label: 'one bad day among good ones', value: [1, 3, 7], ok: false },
        { label: 'days that is not a list', value: '1', ok: false },
        { label: 'null', value: null, ok: false },
        { label: 'no days key', value: undefined, ok: false },
      ]

      it.each(cases)('$label: ok is $ok', ({ value, ok }) => {
        expectPeriod(weekdays(value), ok)
      })

      it('takes exactly the integers from 0 to 6, as validateRules does', () => {
        for (let day = -3; day <= 10; day++) {
          const p = weekdays([day])
          expect(accepts(p), `day ${day}`).toBe(validateRules([ruleOf(p)]).ok)
        }
      })
    })

    describe('everyHours is an integer from LIMITS.minEveryHours to LIMITS.maxEveryHours', () => {
      const cases: [unknown, boolean][] = [
        [1, true],
        [8, true],
        [LIMITS.minEveryHours, true],
        [LIMITS.maxEveryHours, true],
        [0, false],
        [LIMITS.maxEveryHours + 1, false],
        [-1, false],
        [1.5, false],
        [8.0001, false],
        ['8', false],
        [null, false],
        [undefined, false],
        [[8], false],
      ]

      it.each(cases)('everyHours %j: ok is %s', (everyHours, ok) => {
        expectPeriod(interval(everyHours), ok)
      })

      it('takes exactly the integers from 1 to 24, as validateRules does', () => {
        for (let hours = -2; hours <= 30; hours++) {
          const p = interval(hours)
          expect(accepts(p), `every ${hours} h`).toBe(validateRules([ruleOf(p)]).ok)
        }
      })
    })

    describe('a date is a real calendar date', () => {
      const cases: [string, boolean][] = [
        ['2026-12-01', true],
        ['2026-12-31', true],
        ['2026-01-31', true],
        ['2026-02-28', true],
        ['2026-04-30', true],
        ['2028-02-29', true], // a leap year
        ['2000-02-29', true], // a leap century
        ['2026-02-29', false],
        ['2027-02-29', false],
        ['1900-02-29', false], // not a leap century
        ['2100-02-29', false],
        ['2026-02-30', false],
        ['2026-04-31', false],
        ['2026-06-31', false],
        ['2026-09-31', false],
        ['2026-11-31', false],
        ['2026-13-01', false],
        ['2026-00-10', false],
        ['2026-12-00', false],
        ['2026-12-32', false],
        ['2026-1-1', false],
        ['26-12-01', false],
        ['2026/12/01', false],
        ['20261201', false],
        ['2026-12-01T00:00', false],
        [' 2026-12-01', false],
        ['2026-12-01 ', false],
        ['2026-12-01\n', false],
        ['', false],
        ['tomorrow', false],
      ]

      it.each(cases)('a startDate of %j: ok is %s', (date, ok) => {
        expectPeriod(period({ startDate: date }), ok)
      })

      it.each(cases)('an endDate of %j: ok is %s', (date, ok) => {
        expectPeriod(period({ startDate: '1900-01-01', endDate: date }), ok)
      })

      it('rejects a date that is not text', () => {
        expectPeriod(period({ startDate: 20261201 }), false)
        expectPeriod(period({ startDate: null }), false)
        expectPeriod(period({ startDate: undefined }), false)
        expectPeriod(period({ endDate: 20261231 }), false)
        expectPeriod(period({ endDate: null }), false)
      })

      it('takes exactly the dates validateRules takes, leap years included', () => {
        const isLeap = (year: number): boolean => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
        const years = [0, 1, 1900, 2000, 2023, 2024, 2026, 2100, 9999]
        let accepted = 0
        for (const year of years) {
          for (let month = 0; month <= 13; month++) {
            for (let day = 0; day <= 32; day++) {
              const date = `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`
              const p = period({ startDate: date })
              expect(accepts(p), date).toBe(validateRules([ruleOf(p)]).ok)
              if (accepts(p)) accepted++
            }
          }
        }
        expect(accepted).toBe(years.reduce((days, year) => days + (isLeap(year) ? 366 : 365), 0))
      })
    })

    describe('endDate is optional and not before startDate', () => {
      // endDate is inclusive, so it may equal the startDate.
      it.each([
        { label: 'no endDate', endDate: undefined, ok: true },
        { label: 'an endDate after the startDate', endDate: '2026-12-31', ok: true },
        { label: 'an endDate the day after', endDate: '2026-12-02', ok: true },
        { label: 'an endDate on the startDate', endDate: '2026-12-01', ok: true },
        { label: 'an endDate the day before', endDate: '2026-11-30', ok: false },
        { label: 'an endDate a year before', endDate: '2025-12-01', ok: false },
      ])('$label: ok is $ok', ({ endDate, ok }) => {
        expectPeriod(period({ endDate }), ok)
      })

      it('rejects an endDate that is not a date even when it sorts after the startDate', () => {
        expectPeriod(period({ endDate: '2026-12-99' }), false)
      })
    })

    describe('kind is daily, weekdays or interval (or as-needed, which sends no rule)', () => {
      it.each([['monthly'], ['DAILY'], [''], [null], [7]])('rejects the kind %j', (kind) => {
        expectPeriod(scheduled({ kind, times: ['08:00'], days: [1], everyHours: 8, startTime: '08:00' }), false)
      })

      it('accepts each real kind', () => {
        expectPeriod(daily(['08:00']), true)
        expectPeriod(weekdays([1]), true)
        expectPeriod(interval(8), true)
        expect(accepts(scheduled({ kind: 'asNeeded' }))).toBe(true)
      })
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
