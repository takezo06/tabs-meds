import { errorKind } from '@tabs-meds/shared'
import { useEffect, useEffectEvent, useState } from 'react'
import { deviceTimeZone, useNow } from '../../clock'
import { finishEndedCourses } from '../../data/meds'
import { todayDate } from '../../domain/doses'
import { useNotifier } from '../../notify/notifier'
import { notifyInOrder, type NotifierCall } from '../../notify/calls'

/**
 * Finishes every course that ended before today (DESIGN.md §4 "Course ending"): on app start,
 * each time the page becomes visible, and when the date changes. Their snoozes are cancelled
 * with the notifier, and the schedule resynced when a course ended. No toast: the last dose's
 * toast already said it. `onChecked` runs after each check, for what must wait for it.
 * Mounted once in App; it draws nothing.
 */
export function EndedCourses({ onChecked }: { onChecked?: () => void }): null {
  const now = useNow()
  const tz = deviceTimeZone()
  const today = todayDate(now, tz)
  const notifier = useNotifier()
  const [shows, setShows] = useState(0) // how many times the page came back into view

  useEffect(() => {
    // The clock refreshes on the same event, so the check that follows reads the time of the return.
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') setShows((count) => count + 1)
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => document.removeEventListener('visibilitychange', onVisibilityChange)
  }, [])

  const check = useEffectEvent(async () => {
    let ended: Awaited<ReturnType<typeof finishEndedCourses>>
    try {
      ended = await finishEndedCourses(now, tz)
    } catch (error) {
      // R85: it runs in the background, so no toast; logged by kind only. The next check tries again.
      console.error('Finishing ended courses failed:', errorKind(error))
      onChecked?.()
      return
    }
    const { names, cancelled } = ended
    onChecked?.()
    // R81: the notifier hears of it after, and never holds up the app.
    void notifyInOrder([
      ...cancelled.map((snooze): NotifierCall => ({ kind: 'cancelSnooze', run: () => notifier.cancelSnooze(snooze.id) })),
      ...(names.length > 0 ? [{ kind: 'syncSchedule', run: () => notifier.syncSchedule() } satisfies NotifierCall] : []),
    ])
  })

  useEffect(() => {
    void check()
  }, [today, shows])

  return null
}
