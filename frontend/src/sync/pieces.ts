import { canonicalTimeZone, isPieceId } from '@tabs-meds/shared'
import { clampEnd, isRecord, readDoseLog, readList, readMed, readSnooze } from '../data/backup'
import type { DoseLog, Med, Snooze } from '../domain/types'

// The plain text of the encrypted pieces: one for the meds, one per UTC day of logs and snoozes
// (plans/accounts/contract.md, section 3). Two devices with the same rows write the same text, so
// "did anything change" is a comparison of strings. Pure; the service worker runs it.

export const MEDS_PIECE = 'meds'

export interface MedsPiece {
  v: 1
  timeZone: string
  meds: Med[]
}

export interface DayPiece {
  v: 1
  logs: DoseLog[]
  snoozes: Snooze[]
}

/** A newer app wrote this piece: this one must not touch it. */
export class NewerPieceError extends Error {
  override name = 'NewerPieceError'
}

/** 'day-2026-12-26', the UTC date of the slot, so travelling never moves an entry to another piece. */
export function dayPieceId(slotAt: number): string {
  return `day-${new Date(slotAt).toISOString().slice(0, 10)}`
}

export function isDayPieceId(id: string): boolean {
  return id !== MEDS_PIECE && isPieceId(id)
}

export function emptyDay(): DayPiece {
  return { v: 1, logs: [], snoozes: [] }
}

/**
 * Stable JSON: object keys sorted, undefined dropped, meds by id, logs by medId then slotAt,
 * snoozes by id. A period that ends before it starts is written as ending where it starts, as in a
 * backup file: the reader refuses it otherwise.
 */
export function encodePiece(piece: MedsPiece | DayPiece): string {
  if ('meds' in piece) {
    const meds = piece.meds.map((med) => ({ ...med, periods: med.periods.map(clampEnd) })).sort((a, b) => compare(a.id, b.id))
    return stableJson({ v: 1, timeZone: piece.timeZone, meds })
  }
  return stableJson({
    v: 1,
    logs: [...piece.logs].sort((a, b) => compare(a.medId, b.medId) || a.slotAt - b.slotAt),
    snoozes: [...piece.snoozes].sort((a, b) => compare(a.id, b.id)),
  })
}

/** The meds piece, or null when it is malformed. Throws NewerPieceError when a newer app wrote it. */
export function decodeMeds(json: string): MedsPiece | null {
  const data = parse(json)
  if (data === null) return null
  const timeZone = canonicalTimeZone(data.timeZone)
  const meds = readList(data.meds, readMed)
  if (!timeZone || meds === undefined || !unique(meds.map((med) => med.id))) return null
  return { v: 1, timeZone, meds }
}

/** A day piece, or null when it is malformed. Throws NewerPieceError when a newer app wrote it. */
export function decodeDay(json: string): DayPiece | null {
  const data = parse(json)
  if (data === null) return null
  const logs = readList(data.logs, readDoseLog)
  const snoozes = readList(data.snoozes, readSnooze)
  if (logs === undefined || snoozes === undefined) return null
  // The table takes one log per slot, so a piece with two could never be written.
  if (!unique(logs.map((log) => log.id)) || !unique(logs.map((log) => `${log.medId}|${log.slotAt}`))) return null
  if (!unique(snoozes.map((snooze) => snooze.id))) return null
  return { v: 1, logs, snoozes }
}

function parse(json: string): Record<string, unknown> | null {
  let data: unknown
  try {
    data = JSON.parse(json)
  } catch {
    return null
  }
  if (!isRecord(data) || typeof data.v !== 'number') return null
  if (data.v > 1) throw new NewerPieceError()
  return data.v === 1 ? data : null
}

const unique = (keys: string[]): boolean => new Set(keys).size === keys.length

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** JSON with every object's keys sorted, and keys set to undefined left out. */
function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    isRecord(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => compare(a, b))) : item,
  )
}
