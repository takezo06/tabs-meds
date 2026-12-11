import { useEffect, useEffectEvent, useState } from 'react'
import { deviceTimeZone, useNow } from '../../clock'
import { finishEndedCourses } from '../../data/meds'
import { todayDate } from '../../domain/doses'
import { useNotifier } from '../../notify/notifier'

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
    const { names, cancelled } = await finishEndedCourses(now, tz)
    for (const snooze of cancelled) await notifier.cancelSnooze(snooze.id)
    if (names.length > 0) await notifier.syncSchedule()
    onChecked?.()
  })

  useEffect(() => {
    void check()
  }, [today, shows])

  return null
}
