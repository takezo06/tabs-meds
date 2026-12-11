import { renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeSnooze } from '../test/db'
import { inAppNotifier, pickNotifier, useNotifier } from './notifier'
import { webPushNotifier } from './webPush'

const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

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
})

describe('pickNotifier (R95)', () => {
  it('without a server, stays in-app even where the browser has push', () => {
    vi.stubEnv('VITE_API_BASE', '')
    vi.stubGlobal('PushManager', class {})
    expect(pickNotifier()).toBe(inAppNotifier)
  })

  it('with a server, picks web push where the browser has PushManager', () => {
    vi.stubEnv('VITE_API_BASE', 'https://api.test')
    vi.stubGlobal('PushManager', class {})
    expect(pickNotifier()).toBe(webPushNotifier)
  })

  it('with a server, picks web push on an iPhone Safari tab (no PushManager), so it can say needsInstall', () => {
    vi.stubEnv('VITE_API_BASE', 'https://api.test')
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(IPHONE_SAFARI)
    expect('PushManager' in window).toBe(false)
    expect(pickNotifier()).toBe(webPushNotifier)
  })

  it('with a server, stays in-app where the browser has no push and is not an iPhone tab', () => {
    vi.stubEnv('VITE_API_BASE', 'https://api.test')
    expect(pickNotifier()).toBe(inAppNotifier)
  })
})

describe('useNotifier', () => {
  it('is the in-app notifier in tests (no server), and the same object for the whole page load', () => {
    const { result, rerender } = renderHook(() => useNotifier())
    expect(result.current).toBe(inAppNotifier)

    // Decided once: a server and push appearing later do not switch it.
    vi.stubEnv('VITE_API_BASE', 'https://api.test')
    vi.stubGlobal('PushManager', class {})
    rerender()
    expect(result.current).toBe(inAppNotifier)
    expect(renderHook(() => useNotifier()).result.current).toBe(inAppNotifier)
  })
})
