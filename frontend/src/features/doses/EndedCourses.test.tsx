import { act, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NowProvider } from '../../clock'
import { db } from '../../db/db'
import type { Med } from '../../domain/types'
import { inAppNotifier } from '../../notify/notifier'
import { makeMed, makeSnooze, resetDb } from '../../test/db'
import { EndedCourses } from './EndedCourses'

const NOW = Date.parse('2026-12-05T09:00:00+08:00')

const course = (name: string, endDate: string): Med =>
  makeMed({ name, periods: [{ schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-11-29', endDate, from: 0 }] })

beforeEach(async () => {
  await resetDb()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('EndedCourses', () => {
  it('finishes courses that ended before today on start, cancels their snoozes and resyncs, with no toast', async () => {
    const cancelSnooze = vi.spyOn(inAppNotifier, 'cancelSnooze')
    const syncSchedule = vi.spyOn(inAppNotifier, 'syncSchedule')
    const ended = course('Amoxicillin', '2026-12-04')
    const lastDay = course('Cefalexin', '2026-12-05')
    const snooze = makeSnooze({ medId: ended.id, slotAt: Date.parse('2026-12-04T08:00:00+08:00') })
    await db.meds.bulkAdd([ended, lastDay])
    await db.snoozes.add(snooze)
    const onChecked = vi.fn()

    render(
      <NowProvider value={NOW}>
        <EndedCourses onChecked={onChecked} />
      </NowProvider>,
    )

    await waitFor(() => expect(onChecked).toHaveBeenCalledTimes(1))
    expect((await db.meds.get(ended.id))?.status).toBe('finished')
    expect((await db.meds.get(lastDay.id))?.status).toBe('active')
    expect(cancelSnooze).toHaveBeenCalledWith(snooze.id)
    expect(syncSchedule).toHaveBeenCalledTimes(1)
    expect(document.querySelector('.toast[data-open]')).toBeNull()
  })

  it('checks again each time the page becomes visible, and leaves the schedule alone when nothing ended', async () => {
    const syncSchedule = vi.spyOn(inAppNotifier, 'syncSchedule')
    const onChecked = vi.fn()
    render(
      <NowProvider value={NOW}>
        <EndedCourses onChecked={onChecked} />
      </NowProvider>,
    )
    await waitFor(() => expect(onChecked).toHaveBeenCalledTimes(1))
    expect(syncSchedule).not.toHaveBeenCalled()

    const ended = course('Amoxicillin', '2026-12-03')
    await db.meds.add(ended)
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })

    await waitFor(() => expect(onChecked).toHaveBeenCalledTimes(2))
    expect((await db.meds.get(ended.id))?.status).toBe('finished')
    expect(syncSchedule).toHaveBeenCalledTimes(1)
  })
})
