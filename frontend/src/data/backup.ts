import { LIMITS } from '@tabs-meds/shared'
import { db } from '../db/db'
import {
  COLORS,
  SHAPES,
  UNITS,
  type DoseLog,
  type LocalDate,
  type LocalTime,
  type Med,
  type MedColor,
  type Schedule,
  type SchedulePeriod,
  type Settings,
  type Shape,
  type Snooze,
} from '../domain/types'
import { getSetting } from './settings'

// The backup file: the meds, dose logs and snoozes, and the two display settings.
// It never holds what belongs to this phone's registration with the reminder server
// (device, rulesRevision, lastTimeZone, the outbox), nor the two reminder notes.
// parseBackup checks a file by hand, field by field, before anything is written, and
// replaceAllData replaces the data in one transaction: a restore happens completely
// or not at all, and a file that is not a good backup changes nothing.
// No DOM APIs: the service worker imports this file (phase 2).

export interface BackupFile {
  app: 'tabs-meds'
  version: 1
  exportedAt: number
  meds: Med[]
  doseLogs: DoseLog[]
  snoozes: Snooze[]
  settings: Pick<Settings, 'theme' | 'timeFormat'>
}

/** Why a file is not a backup this app can restore. */
export type BackupFailure = 'not_json' | 'not_tabs' | 'newer_version' | 'invalid'

export type ParsedBackup =
  | { ok: true; backup: BackupFile; summary: { meds: number; logs: number; exportedAt: number } }
  | { ok: false; reason: BackupFailure }

/** A backup of this phone's data, made at `now`. It is one consistent read. */
export async function makeBackup(now: number): Promise<BackupFile> {
  return db.transaction('r', db.meds, db.doseLogs, db.snoozes, db.settings, async (): Promise<BackupFile> => ({
    app: 'tabs-meds',
    version: 1,
    exportedAt: now,
    meds: await db.meds.toArray(),
    doseLogs: await db.doseLogs.toArray(),
    snoozes: await db.snoozes.toArray(),
    settings: { theme: await getSetting('theme'), timeFormat: await getSetting('timeFormat') },
  }))
}

/**
 * Reads a backup file. A good file comes back as clean copies that hold only the
 * fields this app knows, with a summary for the "Restored 4 meds..." line. A bad
 * one says why: not JSON, not a Tabs Meds file, written by a newer version, or
 * invalid (anything else wrong with it). It has no side effects.
 *
 * A schedule is held to what the reminder server accepts (validateRules in
 * @tabs-meds/shared), so a restored med can never carry one that makes its
 * reminders silently stop.
 */
export function parseBackup(text: string): ParsedBackup {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return { ok: false, reason: 'not_json' }
  }
  if (!isRecord(data) || data.app !== 'tabs-meds') return { ok: false, reason: 'not_tabs' }
  if (typeof data.version === 'number' && data.version > 1) return { ok: false, reason: 'newer_version' }
  const backup = readBackup(data)
  if (backup === undefined) return { ok: false, reason: 'invalid' }
  return { ok: true, backup, summary: { meds: backup.meds.length, logs: backup.doseLogs.length, exportedAt: backup.exportedAt } }
}

/** The rows a replacement writes, or the snapshot an undo puts back. */
interface Contents {
  meds: Med[]
  doseLogs: DoseLog[]
  snoozes: Snooze[]
  settings: { key: keyof Settings; value: unknown }[]
}

/** The settings a restore sets. A wipe resets these and the two reminder notes. */
const RESTORED_SETTINGS: (keyof Settings)[] = ['theme', 'timeFormat']
const WIPED_SETTINGS: (keyof Settings)[] = [...RESTORED_SETTINGS, 'missedReviewedUntil', 'remindersHiddenUntil']

/**
 * Replaces the meds, logs and snoozes with the backup's, and sets its theme and
 * time format (a restore); or, with null, clears them and resets those two
 * settings and the two reminder notes to their defaults (a wipe). The device, the
 * rules revision, the last time zone and the outbox stay as they are.
 *
 * All in one transaction, so a write that fails leaves everything as it was. It
 * snapshots what it will change first, in memory, and returns an undo that puts
 * that snapshot back in one transaction, and deletes the setting rows that were
 * not there. The undo goes back to the snapshot whatever was written since, and
 * running it again does the same again.
 */
export async function replaceAllData(backup: BackupFile | null): Promise<() => Promise<void>> {
  const keys = backup === null ? WIPED_SETTINGS : RESTORED_SETTINGS
  const incoming: Contents =
    backup === null
      ? { meds: [], doseLogs: [], snoozes: [], settings: [] }
      : {
          meds: backup.meds,
          doseLogs: backup.doseLogs,
          snoozes: backup.snoozes,
          settings: [
            { key: 'theme', value: backup.settings.theme },
            { key: 'timeFormat', value: backup.settings.timeFormat },
          ],
        }
  return db.transaction('rw', db.meds, db.doseLogs, db.snoozes, db.settings, async () => {
    const before: Contents = {
      meds: await db.meds.toArray(),
      doseLogs: await db.doseLogs.toArray(),
      snoozes: await db.snoozes.toArray(),
      settings: (await db.settings.bulkGet(keys)).filter((row) => row !== undefined),
    }
    await write(keys, incoming)
    return () => db.transaction('rw', db.meds, db.doseLogs, db.snoozes, db.settings, () => write(keys, before))
  })
}

/**
 * Makes the three tables hold exactly `contents`, and the settings under `keys`
 * exactly its settings (a key it does not list has no row). Runs in the caller's transaction.
 */
async function write(keys: (keyof Settings)[], contents: Contents): Promise<void> {
  await db.meds.clear()
  await db.doseLogs.clear()
  await db.snoozes.clear()
  await db.settings.bulkDelete(keys)
  await db.meds.bulkAdd(contents.meds)
  await db.doseLogs.bulkAdd(contents.doseLogs)
  await db.snoozes.bulkAdd(contents.snoozes)
  await db.settings.bulkPut(contents.settings)
}

// ---------------------------------------------------------------- reading a file
// Each reader returns a clean copy of what it was given, or undefined when any
// field is wrong. A field that is optional (absent is fine) must still be right
// when it is there.

type Json = Record<string, unknown>

// Runtime lists of unions that types.ts only declares as types. UNITS, SHAPES and COLORS are imported from it.
const THEMES = ['system', 'light', 'dark'] as const satisfies readonly Settings['theme'][]
const TIME_FORMATS = ['device', '12h', '24h'] as const satisfies readonly Settings['timeFormat'][]
const STATUSES = ['active', 'finished'] as const satisfies readonly Med['status'][]
const ACTIONS = ['taken', 'skipped'] as const satisfies readonly DoseLog['action'][]

function readBackup(data: Json): BackupFile | undefined {
  const { version, exportedAt } = data
  if (version !== 1 || !isNumber(exportedAt)) return undefined
  const meds = readList(data.meds, readMed)
  const doseLogs = readList(data.doseLogs, readDoseLog)
  const snoozes = readList(data.snoozes, readSnooze)
  const settings = readSettings(data.settings)
  if (meds === undefined || doseLogs === undefined || snoozes === undefined || settings === undefined) return undefined
  if (!isConsistent(meds, doseLogs, snoozes)) return undefined
  return { app: 'tabs-meds', version: 1, exportedAt, meds, doseLogs, snoozes, settings }
}

function readSettings(value: unknown): BackupFile['settings'] | undefined {
  if (!isRecord(value)) return undefined
  const { theme, timeFormat } = value
  return isOneOf(THEMES, theme) && isOneOf(TIME_FORMATS, timeFormat) ? { theme, timeFormat } : undefined
}

function readMed(value: unknown): Med | undefined {
  if (!isRecord(value)) return undefined
  const { id, name, amount, unit, note, look, periods, status, createdAt } = value
  const clean = readList(periods, readPeriod)
  if (clean === undefined || clean.length === 0) return undefined // a med always has a period
  if (!isText(id) || !isText(name) || !isNumber(amount) || amount <= 0 || !isOneOf(UNITS, unit)) return undefined
  if (note !== undefined && typeof note !== 'string') return undefined
  if (look !== undefined && !isLook(look)) return undefined
  if (!isOneOf(STATUSES, status) || !isNumber(createdAt)) return undefined
  return {
    id,
    name,
    amount,
    unit,
    ...(note === undefined ? {} : { note }),
    ...(look === undefined ? {} : { look: { shape: look.shape, color: look.color } }),
    periods: clean,
    status,
    createdAt,
  }
}

function isLook(value: unknown): value is { shape: Shape; color: MedColor } {
  return isRecord(value) && isOneOf(SHAPES, value.shape) && isOneOf(COLORS, value.color)
}

function readPeriod(value: unknown): SchedulePeriod | undefined {
  if (!isRecord(value)) return undefined
  const { schedule, startDate, endDate, from, to } = value
  const clean = readSchedule(schedule)
  if (clean === undefined || !isNumber(from) || !isCalendarDate(startDate)) return undefined
  if (to !== undefined && (!isNumber(to) || to < from)) return undefined
  if (endDate !== undefined && (!isCalendarDate(endDate) || endDate < startDate)) return undefined
  return {
    schedule: clean,
    startDate,
    ...(endDate === undefined ? {} : { endDate }),
    from,
    ...(to === undefined ? {} : { to }),
  }
}

// The checks on times, days, dates and everyHours below are those validateRules makes on
// the rule built from a schedule (shared/src/validate.ts), so a schedule read here is one
// the server accepts. They are copied because validate.ts does not export them, and the
// limits come from LIMITS. backup.test.ts compares every case with validateRules itself,
// so a change on either side shows up there.

const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const DAYS_IN_WEEK = 7
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

function readSchedule(value: unknown): Schedule | undefined {
  if (!isRecord(value)) return undefined
  switch (value.kind) {
    case 'daily':
      return isTimes(value.times) ? { kind: 'daily', times: [...value.times] } : undefined
    case 'weekdays':
      return isDays(value.days) && isTimes(value.times)
        ? { kind: 'weekdays', days: [...value.days], times: [...value.times] }
        : undefined
    case 'interval':
      return isEveryHours(value.everyHours) && isLocalTime(value.startTime)
        ? { kind: 'interval', everyHours: value.everyHours, startTime: value.startTime }
        : undefined
    case 'asNeeded':
      return { kind: 'asNeeded' }
    default:
      return undefined
  }
}

/** "HH:MM", a real 24-hour time from 00:00 to 23:59. */
function isLocalTime(value: unknown): value is LocalTime {
  return typeof value === 'string' && TIME.test(value)
}

/** 1 to LIMITS.maxTimesPerRule times (duplicates count, and are allowed). */
function isTimes(value: unknown): value is LocalTime[] {
  return Array.isArray(value) && value.length >= 1 && value.length <= LIMITS.maxTimesPerRule && value.every(isLocalTime)
}

/** 1 to 7 weekdays, each an integer from 0 (Sunday) to 6. */
function isDays(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= DAYS_IN_WEEK &&
    value.every((day: unknown) => typeof day === 'number' && Number.isInteger(day) && day >= 0 && day < DAYS_IN_WEEK)
  )
}

/** An integer from LIMITS.minEveryHours to LIMITS.maxEveryHours. */
function isEveryHours(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= LIMITS.minEveryHours &&
    value <= LIMITS.maxEveryHours
  )
}

/** "YYYY-MM-DD", a real calendar date (February 29 only in leap years). */
function isCalendarDate(value: unknown): value is LocalDate {
  const match = typeof value === 'string' ? DATE.exec(value) : null
  if (match === null) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  return month >= 1 && month <= 12 && day >= 1 && day <= (month === 2 && leap ? 29 : DAYS_IN_MONTH[month - 1])
}

function readDoseLog(value: unknown): DoseLog | undefined {
  if (!isRecord(value)) return undefined
  const { id, medId, slotAt, action, at } = value
  if (!isText(id) || !isText(medId) || !isNumber(slotAt) || !isOneOf(ACTIONS, action) || !isNumber(at)) return undefined
  return { id, medId, slotAt, action, at }
}

function readSnooze(value: unknown): Snooze | undefined {
  if (!isRecord(value)) return undefined
  const { id, medId, slotAt, fireAt } = value
  if (!isText(id) || !isText(medId) || !isNumber(slotAt) || !isNumber(fireAt)) return undefined
  return { id, medId, slotAt, fireAt }
}

/**
 * What no single row can show: ids are unique within a table, every log and snooze
 * belongs to a med in the file, and no med has two logs for one slot (the unique index).
 */
function isConsistent(meds: Med[], doseLogs: DoseLog[], snoozes: Snooze[]): boolean {
  const medIds = new Set(meds.map((med) => med.id))
  if (medIds.size !== meds.length) return false
  if (new Set(doseLogs.map((log) => log.id)).size !== doseLogs.length) return false
  if (new Set(snoozes.map((snooze) => snooze.id)).size !== snoozes.length) return false
  if (![...doseLogs, ...snoozes].every(({ medId }) => medIds.has(medId))) return false
  const slots = new Map<string, Set<number>>()
  for (const { medId, slotAt } of doseLogs) {
    const taken = slots.get(medId) ?? new Set<number>()
    if (taken.has(slotAt)) return false
    slots.set(medId, taken.add(slotAt))
  }
  return true
}

/** Every item read, or undefined when `value` is not a list or any item is bad. */
function readList<T>(value: unknown, read: (item: unknown) => T | undefined): T[] | undefined {
  if (!Array.isArray(value)) return undefined
  const items: T[] = []
  for (const item of value) {
    const clean = read(item)
    if (clean === undefined) return undefined
    items.push(clean)
  }
  return items
}

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A finite number. */
function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** Text that is not empty. */
function isText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function isOneOf<T extends string>(list: readonly T[], value: unknown): value is T {
  return list.includes(value as T)
}
