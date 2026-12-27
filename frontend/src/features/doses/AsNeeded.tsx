import { addDays, DAY_MS } from '@tabs-meds/shared'
import { useId, type JSX } from 'react'
import { copy } from '../../copy'
import { isAsNeededLog, todayDate } from '../../domain/doses'
import { formatAmount, formatTime } from '../../text/format'
import type { Med } from '../../domain/types'
import { Button } from '../../ui/Button'
import { MedIcon } from '../../ui/MedIcon'
import type { DoseActions } from './actions'
import type { TodayData } from './useToday'
import './doses.css'

const WINDOW_MS = 2 * DAY_MS

/** Whether a med is taken as needed now: active, with an as-needed schedule. */
function isAsNeeded(med: Med): boolean {
  return med.status === 'active' && med.periods.at(-1)?.schedule.kind === 'asNeeded'
}

/**
 * The As needed section, only when there is such a med: each with Log a dose and when it was last
 * taken, today or yesterday. These doses are never counted and never missed.
 */
export function AsNeeded({ day, actions }: { day: TodayData; actions: DoseActions }): JSX.Element | null {
  const titleId = useId()
  const meds = day.meds.filter(isAsNeeded)
  if (meds.length === 0) return null

  return (
    <section className="today-section" aria-labelledby={titleId}>
      <h2 id={titleId} className="today-section-title">
        {copy.today.asNeeded}
      </h2>
      <ul className="as-needed-list list-card">
        {meds.map((med) => (
          <li key={med.id} className="as-needed">
            <div className="as-needed-med">
              <MedIcon look={med.look} label={null} />
              <div className="as-needed-text">
                <p className="as-needed-name" translate="no">{med.name}</p>
                <p className="as-needed-meta">{formatAmount(med.amount, med.unit)}</p>
                <LastTaken med={med} day={day} />
              </div>
            </div>
            <Button variant="secondary" onPress={() => void actions.asNeeded(med)} isDisabled={actions.isLoggingAsNeeded(med)}>
              {copy.today.logDose}{' '}
              <span className="visually-hidden">{med.name}</span>
            </Button>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** "Last taken 2:15 PM", or "Last taken yesterday, 2:15 PM"; nothing when it was longer ago. */
function LastTaken({ med, day }: { med: Med; day: TodayData }): JSX.Element | null {
  const last = day.logs
    .filter((log) => log.medId === med.id && log.action === 'taken' && isAsNeededLog(med, log))
    .filter((log) => log.at <= day.now && log.at > day.now - WINDOW_MS)
    .reduce<number | null>((latest, log) => (latest === null || log.at > latest ? log.at : latest), null)
  if (last === null) return null
  const time = formatTime(last, day.tz, day.timeFormat)
  const date = todayDate(last, day.tz)
  if (date === day.today) return <p className="as-needed-last">{copy.today.lastTaken(time)}</p>
  if (date === addDays(day.today, -1)) return <p className="as-needed-last">{copy.today.lastTakenYesterday(time)}</p>
  return null
}
