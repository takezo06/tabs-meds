import type { JSX } from 'react'
import { copy } from '../../copy'
import type { Settings } from '../../domain/types'
import type { PersonRow } from '../../people/personData'
import { showsSlotTime } from '../../domain/doses'
import { formatAmount, formatTime } from '../../text/format'
import { IconClock } from '../../ui/icons'
import { MedIcon } from '../../ui/MedIcon'
import { SkeletonBlock } from '../../ui/Skeleton'
import { StatusChip } from '../../ui/StatusChip'
import '../doses/doses.css'
import '../../screens/history.css'

/**
 * One of their doses: a dose row that is no button, as nothing here can be pressed to log. A dose taken
 * near its time says only when it was taken (showsSlotTime), as on their own phone. A dose
 * with no log an hour on reads "Not logged", never "Missed": their phone may be offline.
 */
export function DoseLine({
  row: { dose, asNeeded },
  zone,
  timeFormat,
}: {
  row: PersonRow
  zone: string
  timeFormat: Settings['timeFormat']
}): JSX.Element {
  const takenAt = dose.status === 'taken' && dose.log ? formatTime(dose.log.at, zone, timeFormat) : undefined
  return (
    <div className="dose-row history-plain-row">
      <span className="dose-row-med">
        <MedIcon look={dose.med.look} label={null} />
        <span className="dose-row-text">
          <span className="dose-row-name" translate="no">
            {dose.med.name}
          </span>{' '}
          <span className="dose-row-meta">
            {formatAmount(dose.med.amount, dose.med.unit)}
            {asNeeded || showsSlotTime(dose, zone) ? (
              <>
                {' · '}
                <span className="history-nowrap">
                  {asNeeded ? copy.history.asNeeded : formatTime(dose.slotAt, zone, timeFormat)}
                </span>
              </>
            ) : null}
          </span>
        </span>
      </span>{' '}
      {dose.status === 'missed' ? (
        <span className="chip" data-status="due">
          <IconClock />
          <span className="chip-label">
            <span className="chip-word">{copy.people.notLogged}</span>
          </span>
        </span>
      ) : (
        <StatusChip status={dose.status} time={takenAt} />
      )}
    </div>
  )
}

/** A DoseLine while it loads: the same containers, so it is as tall. */
export function DoseLineSkeleton(): JSX.Element {
  return (
    <div className="dose-row history-plain-row">
      <span className="dose-row-med">
        <SkeletonBlock width="40px" height="40px" />
        <span className="dose-row-text">
          <span className="dose-row-name">
            <SkeletonBlock width="7rem" />
          </span>
          <span className="dose-row-meta">
            <SkeletonBlock width="10rem" />
          </span>
        </span>
      </span>
      <SkeletonBlock width="5.5rem" height="1.75rem" />
    </div>
  )
}
