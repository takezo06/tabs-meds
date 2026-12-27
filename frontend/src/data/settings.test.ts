import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../db/db'
import { DEFAULT_SETTINGS, type Settings } from '../domain/types'
import { resetDb } from '../test/db'
import { getSetting, setSetting, useSetting } from './settings'

beforeEach(async () => {
  await resetDb()
})

const KEYS = Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]

// One value per setting that differs from its default.
const CHANGED: Settings = {
  theme: 'dark',
  timeFormat: '24h',
  missedReviewedUntil: Date.parse('2026-12-05T20:00:00+08:00'),
  remindersHiddenUntil: Date.parse('2026-12-06T08:00:00+08:00'),
  device: { deviceId: 'device-1', token: 'token-1', vapidKey: 'vapid-1' },
  rulesRevision: 7,
  lastTimeZone: 'Asia/Manila',
  accountOffered: true,
  sessionToEnd: 'token-2',
  celebratedOn: '2026-12-05',
}

describe('getSetting', () => {
  it.each(KEYS)('gives the default of %s when nothing is stored', async (key) => {
    expect(await getSetting(key)).toStrictEqual(DEFAULT_SETTINGS[key])
  })

  it('gives the stored value', async () => {
    await db.settings.put({ key: 'theme', value: 'dark' })

    expect(await getSetting('theme')).toBe('dark')
  })

  it('keeps the other settings at their defaults', async () => {
    await db.settings.put({ key: 'theme', value: 'dark' })

    expect(await getSetting('timeFormat')).toBe(DEFAULT_SETTINGS.timeFormat)
  })
})

describe('setSetting', () => {
  it.each(KEYS)('stores %s so getSetting reads it back', async (key) => {
    expect(CHANGED[key]).not.toStrictEqual(DEFAULT_SETTINGS[key]) // the sample really is a change

    await setSetting(key, CHANGED[key])

    expect(await getSetting(key)).toStrictEqual(CHANGED[key])
  })

  it('stores one { key, value } row per setting', async () => {
    await setSetting('theme', 'dark')

    expect(await db.settings.toArray()).toStrictEqual([{ key: 'theme', value: 'dark' }])
  })

  it('replaces the earlier value and leaves other settings alone', async () => {
    await setSetting('timeFormat', '12h')
    await setSetting('theme', 'dark')

    await setSetting('theme', 'light')

    expect(await db.settings.toArray()).toStrictEqual([
      { key: 'theme', value: 'light' },
      { key: 'timeFormat', value: '12h' },
    ])
  })

  it('can set a setting back to its null default', async () => {
    await setSetting('device', CHANGED.device)

    await setSetting('device', null)

    expect(await getSetting('device')).toBeNull()
  })
})

describe('useSetting', () => {
  it('gives the default while the stored value loads, then the stored value', async () => {
    await setSetting('theme', 'dark')

    const { result } = renderHook(() => useSetting('theme'))

    expect(result.current).toBe(DEFAULT_SETTINGS.theme)
    await waitFor(() => expect(result.current).toBe('dark'))
  })

  it('follows changes, and goes back to the default when the row is gone', async () => {
    const { result } = renderHook(() => useSetting('timeFormat'))

    await setSetting('timeFormat', '24h')
    await waitFor(() => expect(result.current).toBe('24h'))

    await setSetting('timeFormat', '12h')
    await waitFor(() => expect(result.current).toBe('12h'))

    await db.settings.delete('timeFormat')
    await waitFor(() => expect(result.current).toBe(DEFAULT_SETTINGS.timeFormat))
  })

  it('ignores writes to other settings', async () => {
    await setSetting('theme', 'dark')
    const { result } = renderHook(() => ({ theme: useSetting('theme'), timeFormat: useSetting('timeFormat') }))
    await waitFor(() => expect(result.current.theme).toBe('dark'))

    await setSetting('timeFormat', '24h')
    // Wait until the write has reached a live query, so every query had its chance to change.
    await waitFor(() => expect(result.current.timeFormat).toBe('24h'))

    expect(result.current.theme).toBe('dark')
  })

  it("never gives the previous setting's value after the key changes", async () => {
    await setSetting('theme', 'dark')
    await setSetting('timeFormat', '24h')
    const { result, rerender } = renderHook(({ key }) => useSetting(key), {
      initialProps: { key: 'theme' as 'theme' | 'timeFormat' },
    })
    await waitFor(() => expect(result.current).toBe('dark'))

    rerender({ key: 'timeFormat' })

    expect(result.current).not.toBe('dark')
    await waitFor(() => expect(result.current).toBe('24h'))
  })
})
