import { addDays, localToUtc, zonedParts } from '@tabs-meds/shared'
import { useRef, useState, type JSX } from 'react'
import { copy } from '../../copy'
import { formatTime } from '../../domain/format'
import type { Dose, LocalTime } from '../../domain/types'
import { Button } from '../../ui/Button'
import { Sheet } from '../../ui/Sheet'
import { TimeInput } from '../../ui/TimeInput'
import { useDoseActions } from './actions'
import { useTodayDoses, type TodayData } from './useToday'
import './doses.css'

/**
 * Fixes a dose's log (Today's rows, History's days): "Metformin, 8:00 AM", then Taken at a time
 * (now, or the real time for a dose taken earlier), Skipped, and Clear when it is logged. Each
 * closes the sheet and shows a toast with Undo. Open while `dose` is set; `onClose` should clear it.
 */
export function LogSheet({ dose, onClose }: { dose: Dose | null; onClose: () => void }): JSX.Element {
  const day = useTodayDoses()
  // Kept while the sheet slides away, so its title and buttons don't vanish under it.
  const [shown, setShown] = useState(dose)
  if (dose !== null && dose !== shown) setShown(dose)
  const title = shown ? copy.today.sheetTitle(shown.med.name, formatTime(shown.slotAt, day.tz, day.timeFormat)) : ''

  return (
    <Sheet isOpen={dose !== null} onClose={onClose} title={title}>
      {shown ? <LogForm key={`${shown.med.id}|${shown.slotAt}`} dose={shown} day={day} onDone={onClose} /> : null}
    </Sheet>
  )
}

function LogForm({ dose, day, onDone }: { dose: Dose; day: TodayData; onDone: () => void }): JSX.Element {
  const actions = useDoseActions(day)
  const [time, setTime] = useState<LocalTime | null>(() => zonedParts(day.now, day.tz).time)
  const [error, setError] = useState<string | undefined>()
  const form = useRef<HTMLDivElement>(null)
  const hourCycle = day.timeFormat === '12h' ? 12 : day.timeFormat === '24h' ? 24 : undefined

  /** Shows what to fix under the field, and takes focus there, so a screen reader reads it with the field. */
  function fail(message: string) {
    setError(message)
    form.current?.querySelector<HTMLElement>('[role="spinbutton"]')?.focus()
  }

  function taken() {
    if (time === null) return fail(copy.today.enterTime)
    const at = takenAt(dose.slotAt, time, day.tz, day.now)
    if (at === null) return fail(copy.today.pickPast)
    onDone()
    void actions.log(dose, 'taken', at)
  }

  return (
    <div className="log-form" ref={form}>
      <TimeInput
        label={copy.today.takenAt}
        value={time}
        onChange={(next) => {
          setTime(next)
          setError(undefined)
        }}
        hourCycle={hourCycle}
        errorMessage={error}
      />
      <div className="log-actions">
        <Button variant="primary" size="large" onPress={taken}>
          {copy.today.markTaken}
        </Button>
        <Button
          variant="secondary"
          onPress={() => {
            onDone()
            void actions.log(dose, 'skipped', day.now)
          }}
        >
          {copy.today.markSkipped}
        </Button>
        {dose.log ? (
          <Button
            variant="danger"
            onPress={() => {
              onDone()
              void actions.clear(dose)
            }}
          >
            {copy.today.clear}
          </Button>
        ) : null}
      </div>
    </div>
  )
}

/**
 * R17: the instant a time of day picked for a dose means. Of that time on the dose's own date,
 * the day before and the day after, the one closest to the dose's slot among those that have
 * passed: 00:10 for last night's 23:30 dose is just after midnight. Null when none has passed.
 */
function takenAt(slotAt: number, time: LocalTime, tz: string, now: number): number | null {
  const date = zonedParts(slotAt, tz).date
  const passed = [-1, 0, 1].map((days) => localToUtc(addDays(date, days), time, tz)).filter((instant) => instant <= now)
  if (passed.length === 0) return null
  return passed.reduce((best, instant) => (Math.abs(instant - slotAt) < Math.abs(best - slotAt) ? instant : best))
}
