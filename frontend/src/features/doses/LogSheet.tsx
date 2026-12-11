import { addDays, localToUtc, zonedParts } from '@tabs-meds/shared'
import { useRef, useState, type JSX } from 'react'
import { nowForEvent } from '../../clock'
import { copy } from '../../copy'
import { formatTime } from '../../domain/format'
import type { Dose, LocalTime } from '../../domain/types'
import { Button } from '../../ui/Button'
import { Sheet } from '../../ui/Sheet'
import { TimeInput } from '../../ui/TimeInput'
import { useDoseActions, type DoseData } from './actions'
import { useTodayDoses } from './useToday'
import './doses.css'

/**
 * Fixes a dose's log (Today's rows, History's days): "Metformin, 8:00 AM", then Taken at a time
 * (starting at now, or at the time a taken dose was taken), Skipped, and Clear when it is logged.
 * Each closes the sheet and shows a toast with Undo. Open while `dose` is set; `onClose` should clear it.
 * It acts on Today's data, or on `data` when given: the data of the screen it opens from, whose
 * logs cover the dose's day (History's past days), so the write stays guarded until it shows there (R87).
 */
export function LogSheet({ dose, onClose, data }: { dose: Dose | null; onClose: () => void; data?: DoseData }): JSX.Element {
  return data ? <SheetFor dose={dose} onClose={onClose} day={data} /> : <TodaySheet dose={dose} onClose={onClose} />
}

/** The sheet on Today's data. */
function TodaySheet({ dose, onClose }: { dose: Dose | null; onClose: () => void }): JSX.Element {
  const day = useTodayDoses()
  return <SheetFor dose={dose} onClose={onClose} day={day} />
}

function SheetFor({ dose, onClose, day }: { dose: Dose | null; onClose: () => void; day: DoseData }): JSX.Element {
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

function LogForm({ dose, day, onDone }: { dose: Dose; day: DoseData; onDone: () => void }): JSX.Element {
  const actions = useDoseActions(day)
  // A taken dose starts at the time it was taken, so Taken keeps it as it was (H); any other at now.
  const [time, setTime] = useState<LocalTime | null>(
    () => zonedParts(dose.log?.action === 'taken' ? dose.log.at : day.now, day.tz).time,
  )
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
    const at = takenAt(dose.slotAt, time, day.tz, nowForEvent()) // the time of the tap: day.now may be a tick old (R88)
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

const HOUR_MS = 60 * 60_000

/**
 * R17, R71: the instant a time of day picked for a dose means. Its readings are that time on the
 * dose's own date, the day before and the day after; one counts when it has passed and lies from
 * 12 hours before the slot to 24 hours after it. Of two that count (24 hours apart, one before the
 * slot and one after), the later one wins: a dose is logged late far more often than early, so
 * 9:00 PM for an 8:00 AM dose is that evening, not the evening before. 00:05 for last night's 23:30
 * dose is just after midnight. Null when none counts.
 */
function takenAt(slotAt: number, time: LocalTime, tz: string, now: number): number | null {
  const date = zonedParts(slotAt, tz).date
  const counted = [-1, 0, 1]
    .map((days) => localToUtc(addDays(date, days), time, tz))
    .filter((instant) => instant <= now && instant >= slotAt - 12 * HOUR_MS && instant <= slotAt + 24 * HOUR_MS)
  return counted.length === 0 ? null : Math.max(...counted)
}
