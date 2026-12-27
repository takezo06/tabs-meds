import { describe, expect, it } from 'vitest'
import { directionOf, type Route } from './router'

const cases: [Route, Route, 'forward' | 'back'][] = [
  [{ name: 'today' }, { name: 'history' }, 'forward'],
  [{ name: 'settings' }, { name: 'meds' }, 'back'],
  [{ name: 'settings' }, { name: 'medNew' }, 'forward'],
  [{ name: 'medEdit', id: 'a' }, { name: 'meds' }, 'back'],
  // People sits between History and Settings.
  [{ name: 'history' }, { name: 'people' }, 'forward'],
  [{ name: 'settings' }, { name: 'people' }, 'back'],
  [{ name: 'people' }, { name: 'today' }, 'back'],
  // Back to a tab further right is still a way out.
  [{ name: 'missed' }, { name: 'settings' }, 'back'],
  [{ name: 'medNew' }, { name: 'reminders' }, 'forward'],
]

describe('directionOf', () => {
  it.each(cases)('%o to %o goes %s', (from, to, way) => {
    expect(directionOf(from, to)).toBe(way)
  })
})
