import { describe, expect, it } from 'vitest'
import * as shared from '../src/index'

describe('package index', () => {
  it('exports everything the backend imports', () => {
    for (const name of [
      'LIMITS',
      'canonicalTimeZone',
      'isValidTimeZone',
      'zonedParts',
      'localToUtc',
      'addDays',
      'weekdayOf',
      'slotsOnDate',
      'nextFireAfter',
      'validateRules',
    ] as const) {
      expect(shared[name], name).toBeDefined()
    }
  })

  it('validates a request body and schedules from it, as PUT rules does', () => {
    const body: unknown = JSON.parse(
      '{"timeZone":"asia/manila","rules":[{"kind":"daily","times":["21:00","08:00"],"startDate":"2026-12-01"}]}',
    )
    const { timeZone, rules } = body as { timeZone: unknown; rules: unknown }
    const canonical = shared.canonicalTimeZone(timeZone)
    const validated = shared.validateRules(rules)
    expect(canonical).toBe('Asia/Manila')
    if (canonical === null || !validated.ok) throw new Error('expected a valid body')
    expect(shared.nextFireAfter(validated.rules, canonical, Date.parse('2026-12-05T08:30:00+08:00'))).toBe(
      Date.parse('2026-12-05T21:00:00+08:00'),
    )
  })

  it('schedules nothing for an empty rule list', () => {
    const validated = shared.validateRules([])
    if (!validated.ok) throw new Error('expected an empty list to be valid')
    expect(shared.nextFireAfter(validated.rules, 'Asia/Manila', Date.now())).toBeNull()
  })
})
