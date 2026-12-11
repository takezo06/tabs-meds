import { useEffect, useRef } from 'react'
import { navigate, useRoute } from '../../router'
import { loaded, missedNow, useMissedInputs } from './useMissed'

/**
 * Opens the missed-dose screen from Today when a dose of the last 24 hours was missed: on app
 * start, and each time the page becomes visible after being hidden, never on a tick of the clock
 * and never from another screen (not mid-way through adding a med). Each time it waits for the
 * ended-course check that goes with it (`checks`, App's count of finished checks), so a course
 * that ended yesterday is finished first and its misses are not asked about (R54).
 * Mounted once in App; it draws nothing.
 */
export function MissedRedirect({ checks }: { checks: number }): null {
  const route = useRoute()
  // The raw inputs only: the missed doses are worked out when a look is owed, not on every tick (H).
  const inputs = useMissedInputs()
  // The check count after which a look is owed: 0 on start (the first check), the count at the
  // moment the page came back afterwards. null: no look owed.
  const owedAfter = useRef<number | null>(0)
  const latestChecks = useRef(checks)

  useEffect(() => {
    latestChecks.current = checks
  })

  useEffect(() => {
    // The ended-course check this return starts finishes after this, so the look waits for it.
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') owedAfter.current = latestChecks.current
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => document.removeEventListener('visibilitychange', onVisibilityChange)
  }, [])

  useEffect(() => {
    const after = owedAfter.current
    if (after === null || checks <= after || !loaded(inputs)) return
    owedAfter.current = null
    if (route.name === 'today' && missedNow(inputs).length > 0) navigate({ name: 'missed' })
  }, [checks, inputs, route])

  return null
}
