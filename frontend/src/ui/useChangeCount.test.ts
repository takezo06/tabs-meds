import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useChangeCount } from './useChangeCount'

describe('useChangeCount', () => {
  it('is 0 on mount, so nothing animates on first render', () => {
    const { result } = renderHook(({ value }) => useChangeCount(value), { initialProps: { value: 'due' } })

    expect(result.current).toBe(0)
  })

  it('stays the same while the value does', () => {
    const { result, rerender } = renderHook(({ value }) => useChangeCount(value), { initialProps: { value: 'due' } })

    rerender({ value: 'due' })

    expect(result.current).toBe(0)
  })

  it('goes up by one on each change', () => {
    const { result, rerender } = renderHook(({ value }) => useChangeCount(value), { initialProps: { value: 'due' } })

    rerender({ value: 'taken' })
    expect(result.current).toBe(1)

    rerender({ value: 'taken' })
    expect(result.current).toBe(1)

    rerender({ value: 'due' })
    expect(result.current).toBe(2)
  })
})
