import { errorKind } from '@tabs-meds/shared'
import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState } from 'react'
import { getSetting, setSetting } from '../../data/settings'
import type { LocalDate } from '../../domain/types'
import { haptic } from '../../ui/haptics'

/**
 * Whether Today plays its "All done" seal now: every scheduled dose is taken or skipped, at
 * least one was taken (a day of skips is not celebrated), and it has not played today on this
 * device. `celebratedOn` is undefined while it loads: wait, never guess.
 */
export function shouldCelebrate(
  progress: { taken: number; allDone: boolean },
  celebratedOn: LocalDate | null | undefined,
  today: LocalDate,
): boolean {
  return progress.allDone && progress.taken > 0 && celebratedOn !== undefined && celebratedOn !== today
}

/**
 * True while this mount of Today plays the seal. It fires once a day (stored as celebratedOn, with
 * the done haptic) and ends for good on this mount when the day stops being all done (an Undo), so
 * taking the dose again shows All done without playing it again.
 */
export function useDayCelebration(today: LocalDate, progress: { taken: number; allDone: boolean }): boolean {
  const stored = useLiveQuery(() => getSetting('celebratedOn'), [])
  const [seal, setSeal] = useState<{ day: LocalDate; on: boolean } | null>(null)
  if (seal === null || seal.day !== today) {
    if (shouldCelebrate(progress, stored, today)) setSeal({ day: today, on: true })
  } else if (seal.on && !progress.allDone) {
    setSeal({ day: today, on: false })
  }

  const firing = seal !== null && seal.on && seal.day === today
  const firedDay = firing ? seal.day : null
  useEffect(() => {
    if (firedDay === null) return
    haptic('done')
    setSetting('celebratedOn', firedDay).catch((error: unknown) => {
      console.warn('Storing the celebrated day failed:', errorKind(error))
    })
  }, [firedDay])

  return firing && progress.allDone
}
