import { describe, expect, it } from 'vitest'
import { copy } from './copy'
import type { DoseStatus } from './domain/types'

describe('copy', () => {
  it('has one section per owner, in the agreed order', () => {
    expect(Object.keys(copy)).toEqual([
      'common',
      'nav',
      'status',
      'format',
      'today',
      'missed',
      'meds',
      'history',
      'settings',
      'reminders',
      'push',
    ])
  })

  it('has the word for every dose status', () => {
    const words: Record<DoseStatus, string> = copy.status
    expect(words).toEqual({ taken: 'Taken', due: 'Due now', later: 'Later', missed: 'Missed', skipped: 'Skipped' })
  })

  it('has no em dashes', () => {
    const texts: string[] = []
    const collect = (value: unknown) => {
      if (typeof value === 'string' || typeof value === 'function') texts.push(String(value))
      else if (typeof value === 'object' && value !== null) Object.values(value).forEach(collect)
    }
    collect(copy)

    expect(texts.filter((text) => text.includes('—'))).toEqual([])
  })
})
