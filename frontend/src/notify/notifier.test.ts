import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { makeSnooze } from '../test/db'
import { inAppNotifier, useNotifier } from './notifier'

describe('inAppNotifier (phase 1)', () => {
  it('says closed-app reminders are unsupported, even when asked to enable them', async () => {
    expect(await inAppNotifier.state()).toBe('unsupported')
    expect(await inAppNotifier.enable()).toBe('unsupported')
  })

  it('accepts schedule and snooze changes without doing anything', async () => {
    await expect(inAppNotifier.syncSchedule()).resolves.toBeUndefined()
    await expect(inAppNotifier.snooze(makeSnooze())).resolves.toBeUndefined()
    await expect(inAppNotifier.cancelSnooze('snooze-1')).resolves.toBeUndefined()
  })

  it('is the notifier the app uses', () => {
    const { result } = renderHook(() => useNotifier())
    expect(result.current).toBe(inAppNotifier)
  })
})
