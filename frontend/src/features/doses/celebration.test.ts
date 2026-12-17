import { describe, expect, it } from 'vitest'
import { shouldCelebrate } from './celebration'

const TODAY = '2026-12-05'

describe('shouldCelebrate', () => {
  it('celebrates once every dose is done and at least one was taken', () => {
    expect(shouldCelebrate({ taken: 2, allDone: true }, null, TODAY)).toBe(true)
  })

  it('does not celebrate a day where every dose was skipped', () => {
    expect(shouldCelebrate({ taken: 0, allDone: true }, null, TODAY)).toBe(false)
  })

  it('does not celebrate before every dose is done', () => {
    expect(shouldCelebrate({ taken: 2, allDone: false }, null, TODAY)).toBe(false)
  })

  it('waits while the last celebrated day is still loading', () => {
    expect(shouldCelebrate({ taken: 2, allDone: true }, undefined, TODAY)).toBe(false)
  })

  it('celebrates at most once a day', () => {
    expect(shouldCelebrate({ taken: 2, allDone: true }, TODAY, TODAY)).toBe(false)
  })

  it('celebrates again on a new day', () => {
    expect(shouldCelebrate({ taken: 1, allDone: true }, '2026-12-04', TODAY)).toBe(true)
  })
})
