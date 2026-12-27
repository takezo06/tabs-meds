import { describe, expect, it } from 'vitest'
import { makeLog, makeMed, makeSnooze } from '../test/db'
import { dayPieceId, decodeDay, decodeMeds, emptyDay, encodePiece, isDayPieceId, NewerPieceError } from './pieces'

const zone = 'Asia/Manila'

describe('dayPieceId', () => {
  it('is the UTC date of the slot, not the local one', () => {
    expect(dayPieceId(Date.parse('2026-12-26T07:00:00+08:00'))).toBe('day-2026-12-25')
  })
  it('is told apart from the meds piece', () => {
    expect(isDayPieceId('day-2026-12-26')).toBe(true)
    expect(isDayPieceId('day-2026-02-30')).toBe(false)
    expect(isDayPieceId('meds')).toBe(false)
  })
})

describe('encodePiece', () => {
  it('gives the same text whatever the order of rows and keys', () => {
    const [a, b] = [makeMed({ id: 'a' }), makeMed({ id: 'b', note: 'after breakfast' })]
    const shuffled = Object.fromEntries(Object.entries(b).reverse()) as typeof b
    expect(encodePiece({ v: 1, timeZone: zone, meds: [shuffled, a] })).toBe(encodePiece({ v: 1, timeZone: zone, meds: [a, b] }))

    const logs = [makeLog({ medId: 'a', slotAt: 2 }), makeLog({ medId: 'a', slotAt: 1 }), makeLog({ medId: 'b', slotAt: 0 })]
    const snoozes = [makeSnooze({ id: 'y' }), makeSnooze({ id: 'x' })]
    expect(encodePiece({ v: 1, logs, snoozes })).toBe(
      encodePiece({ v: 1, logs: [...logs].reverse(), snoozes: [...snoozes].reverse() }),
    )
  })
  it('drops undefined, so a cleared note reads as no note', () => {
    const med = makeMed({ id: 'a' })
    expect(encodePiece({ v: 1, timeZone: zone, meds: [{ ...med, note: undefined }] })).toBe(encodePiece({ v: 1, timeZone: zone, meds: [med] }))
  })
  it('changes no row it is given', () => {
    const logs = [makeLog({ medId: 'b' }), makeLog({ medId: 'a' })]
    encodePiece({ v: 1, logs, snoozes: [] })
    expect(logs.map((log) => log.medId)).toEqual(['b', 'a'])
  })
})

describe('decode', () => {
  it('reads back what was encoded', () => {
    const meds = [makeMed({ id: 'a', look: { shape: 'round', color: 'white' } })]
    expect(decodeMeds(encodePiece({ v: 1, timeZone: zone, meds }))).toEqual({ v: 1, timeZone: zone, meds })
    const day = { v: 1 as const, logs: [makeLog()], snoozes: [makeSnooze()] }
    expect(decodeDay(encodePiece(day))).toEqual(day)
    expect(decodeDay(encodePiece(emptyDay()))).toEqual(emptyDay())
  })
  it('reads back a period the clock closed before it began', () => {
    const [period] = makeMed().periods
    const text = encodePiece({ v: 1, timeZone: zone, meds: [makeMed({ periods: [{ ...period, from: 100, to: 50 }] })] })
    expect(decodeMeds(text)?.meds[0].periods[0]).toMatchObject({ from: 100, to: 100 })
  })
  it('keeps a log whose med is not in this piece', () => {
    const logs = [makeLog({ medId: 'unknown here' })]
    expect(decodeDay(encodePiece({ v: 1, logs, snoozes: [] }))?.logs).toEqual(logs)
  })
  it.each(['', 'null', '[]', '{}', '{"v":"1"}', '{"v":0}', '{"v":1,"logs":[{}],"snoozes":[]}', '{"v":1,"meds":[],"timeZone":"Nowhere/Land"}'])(
    'gives null for %s',
    (text) => {
      expect(decodeMeds(text)).toBeNull()
      expect(decodeDay(text)).toBeNull()
    },
  )
  it('gives null for two logs of one slot, which the table could never hold', () => {
    const log = makeLog({ medId: 'a' })
    expect(decodeDay(JSON.stringify({ v: 1, logs: [log, { ...log, id: 'other' }], snoozes: [] }))).toBeNull()
  })
  it('throws for a piece from a newer app', () => {
    expect(() => decodeMeds('{"v":2}')).toThrow(NewerPieceError)
    expect(() => decodeDay('{"v":2}')).toThrow(NewerPieceError)
  })
})
