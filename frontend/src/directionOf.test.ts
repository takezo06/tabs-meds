import { describe, expect, it } from 'vitest'
import { directionOf, type Route } from './router'

const cases: [Route, Route, 'forward' | 'back' | 'tab'][] = [
  [{ name: 'today' }, { name: 'history' }, 'tab'],
  [{ name: 'settings' }, { name: 'meds' }, 'tab'],
  [{ name: 'settings' }, { name: 'medNew' }, 'forward'],
  [{ name: 'medEdit', id: 'a' }, { name: 'meds' }, 'back'],
  [{ name: 'history' }, { name: 'people' }, 'tab'],
  [{ name: 'people' }, { name: 'today' }, 'tab'],
  [{ name: 'people' }, { name: 'person', linkId: 'a' }, 'forward'],
  [{ name: 'missed' }, { name: 'settings' }, 'back'],
  [{ name: 'medNew' }, { name: 'reminders' }, 'forward'],
]

describe('directionOf', () => {
  it.each(cases)('%o to %o goes %s', (from, to, way) => {
    expect(directionOf(from, to)).toBe(way)
  })
})
