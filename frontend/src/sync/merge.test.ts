import { describe, expect, it } from 'vitest'
import type { DoseLog, Snooze } from '../domain/types'
import { makeLog, makeMed, makeSnooze } from '../test/db'
import { mergeDay, mergeMeds } from './merge'
import type { DayPiece } from './pieces'

const SLOT = Date.parse('2026-12-01T00:00:00Z')
const day = (logs: DoseLog[] = [], snoozes: Snooze[] = []): DayPiece => ({ v: 1, logs, snoozes })
const log = (id: string, overrides: Partial<DoseLog> = {}) => makeLog({ id, medId: 'm', slotAt: SLOT, ...overrides })
const open = { schedule: { kind: 'daily' as const, times: ['08:00'] }, startDate: '2026-12-01', from: 0 }

describe('mergeMeds', () => {
  const med = makeMed({ id: 'm', name: 'A', note: 'n' })

  it('keeps both sets when there is no base, and the remote one for the same id', () => {
    const other = makeMed({ id: 'o' })
    expect(mergeMeds(null, [med, other], [{ ...med, name: 'B' }])).toEqual([{ ...med, name: 'B' }, other])
  })

  it('takes a change or a deletion made on one side only', () => {
    const renamed = { ...med, name: 'B' }
    expect(mergeMeds([med], [renamed], [med])).toEqual([renamed])
    expect(mergeMeds([med], [med], [renamed])).toEqual([renamed])
    expect(mergeMeds([med], [], [med])).toEqual([])
    expect(mergeMeds([med], [med], [])).toEqual([])
  })

  it('lets a change win over a deletion', () => {
    const renamed = { ...med, name: 'B' }
    expect(mergeMeds([med], [], [renamed])).toEqual([renamed])
    expect(mergeMeds([med], [renamed], [])).toEqual([renamed])
  })

  it('merges field by field, the remote winning a field both changed', () => {
    const { note: _note, ...noNote } = med
    expect(mergeMeds([med], [{ ...noNote, name: 'mine' }], [{ ...med, name: 'theirs', amount: 2 }])).toEqual([
      { ...noNote, name: 'theirs', amount: 2 },
    ])
  })

  it('never gives a finished med an open period', () => {
    const finished = { ...med, status: 'finished' as const, periods: [{ ...open, to: 50 }] }
    const edited = { ...med, periods: [{ ...open, to: 40 }, { ...open, from: 40 }] }
    expect(mergeMeds([med], [finished], [edited])).toEqual([edited])
    expect(mergeMeds([med], [edited], [finished])).toEqual([finished])
  })

  it('takes a put that arrived as the base', () => {
    const sent = { ...med, name: 'B' }
    expect(mergeMeds([med], [med], [sent], [sent])).toEqual([med]) // changed back since
    expect(mergeMeds([med], [med], [{ ...sent, amount: 2 }], [sent])).toEqual([{ ...med, amount: 2 }])
    expect(mergeMeds(null, [], [sent], [sent])).toEqual([]) // deleted since
    expect(mergeMeds([med], [med], [], [])).toEqual([med]) // deleted, then the deletion undone
  })
})

describe('mergeDay', () => {
  it('prefers taken, then the earlier time, then the smaller id, whichever side asks', () => {
    const cases: [DoseLog, DoseLog][] = [
      [log('b', { action: 'taken', at: 9 }), log('a', { action: 'skipped', at: 1 })],
      [log('b', { at: 1 }), log('a', { at: 2 })],
      [log('a', { at: 1 }), log('b', { at: 1 })],
    ]
    for (const [winner, loser] of cases) {
      expect(mergeDay(null, day([winner]), day([loser])).logs).toEqual([winner])
      expect(mergeDay(null, day([loser]), day([winner])).logs).toEqual([winner])
    }
  })

  it('agrees both ways round for every mix of base and sides', () => {
    const values = [undefined, log('a', { at: 5 }), log('b', { at: 3 }), log('c', { at: 3 }), log('d', { action: 'skipped' })]
    const one = (value: DoseLog | undefined) => day(value ? [value] : [])
    for (const b of values) {
      for (const x of values) {
        for (const y of values) expect(mergeDay(one(b), one(x), one(y))).toEqual(mergeDay(one(b), one(y), one(x)))
      }
    }
  })

  it('lets an undo travel, and a change win over it', () => {
    const taken = log('a')
    const skipped = log('b', { action: 'skipped' })
    expect(mergeDay(day([taken]), day(), day([taken])).logs).toEqual([])
    expect(mergeDay(day([taken]), day([taken]), day()).logs).toEqual([])
    expect(mergeDay(day([taken]), day(), day([skipped])).logs).toEqual([skipped])
    expect(mergeDay(day([taken]), day([skipped]), day([taken])).logs).toEqual([skipped])
  })

  it('takes a put that arrived as the base', () => {
    const taken = log('a')
    expect(mergeDay(null, day(), day([taken]), day([taken])).logs).toEqual([]) // Taken arrived, then Undo
    expect(mergeDay(day([taken]), day([taken]), day(), day()).logs).toEqual([taken]) // Undo arrived, then Taken again
  })

  it('drops a snooze whose dose is logged', () => {
    const snooze = makeSnooze({ medId: 'm', slotAt: SLOT })
    const other = makeSnooze({ medId: 'm', slotAt: SLOT + 1 })
    expect(mergeDay(null, day([], [snooze, other]), day([log('a')])).snoozes).toEqual([other])
  })

  it('does not take rows that went with a med for undone ones when the med stays', () => {
    const taken = log('a')
    const revived = new Set(['m'])
    const none = new Set<string>()
    expect(mergeDay(day([taken]), day(), day([taken]), undefined, { here: revived, there: none }).logs).toEqual([taken])
    expect(mergeDay(day([taken]), day([taken]), day(), undefined, { here: none, there: revived }).logs).toEqual([taken])
    // A real undo by the side that has the med still counts.
    expect(mergeDay(day([taken]), day(), day([taken]), undefined, { here: none, there: revived }).logs).toEqual([])
  })
})
