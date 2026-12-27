import { describe, expect, it } from 'vitest'
import { copy } from './copy'
import copySource from './copy.ts?raw'
import type { DoseStatus } from './domain/types'

const NBSP = String.fromCharCode(0xa0)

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
      'commands',
      'account',
      'people',
      'alerts',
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

  it('writes non-breaking spaces as escapes, so the source shows where they are', () => {
    expect(copySource.includes(NBSP), 'a raw non-breaking space in copy.ts').toBe(false)
    expect(copy.today.snooze).toBe(`Snooze 10${NBSP}min`)
    expect(copy.today.next('8:00 AM')).toBe(`Next${NBSP}· 8:00 AM`)
  })
})
