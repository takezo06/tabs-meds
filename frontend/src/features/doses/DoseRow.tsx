import { memo, type JSX } from 'react'
import { useSetting } from '../../data/settings'
import { showsSlotTime } from '../../domain/doses'
import { formatAmount, formatTime } from '../../text/format'
import type { Dose } from '../../domain/types'
import { Button } from '../../ui/Button'
import { MedIcon } from '../../ui/MedIcon'
import { SkeletonBlock } from '../../ui/Skeleton'
import { StatusChip } from '../../ui/StatusChip'
import './doses.css'

/**
 * One dose in a list (Today's "All doses", History's days): the med's icon, its name, the
 * amount and the time of the dose, and its status chip. A Taken chip says when it was taken (R18),
 * and the time of the dose then shows only when it differs enough to matter (showsSlotTime); the
 * other chips say only the word, the time being on the row already. The whole row is one button,
 * named by all of that, which opens the log sheet. Under large text the chip drops below the name.
 * Memoised: `onPress` gets the dose, so a screen can pass one stable function and a row renders again only when its own dose changes.
 */
export const DoseRow = memo(function DoseRow({
  dose,
  tz,
  onPress,
}: {
  dose: Dose
  tz: string
  onPress: (dose: Dose) => void
}): JSX.Element {
  const timeFormat = useSetting('timeFormat')
  const takenAt = dose.status === 'taken' && dose.log ? formatTime(dose.log.at, tz, timeFormat) : undefined
  return (
    <div className="dose-row">
      <Button variant="secondary" onPress={() => onPress(dose)}>
        <span className="dose-row-med">
          <MedIcon look={dose.med.look} label={null} />
          <span className="dose-row-text">
            <span className="dose-row-name" translate="no">{dose.med.name}</span>{' '}
            <span className="dose-row-meta">
              {formatAmount(dose.med.amount, dose.med.unit)}
              {showsSlotTime(dose, tz) ? ` · ${formatTime(dose.slotAt, tz, timeFormat)}` : null}
            </span>
          </span>
        </span>{' '}
        <StatusChip status={dose.status} time={takenAt} />
      </Button>
    </div>
  )
})

/**
 * A DoseRow while its data loads: the same containers and classes, so the row is as tall as the real
 * one, with blocks for the icon, the name, the amount and time, and the chip. A div, not a button:
 * the classes give it the button's box, and the group it sits in is hidden and never pressed.
 */
export function DoseRowSkeleton(): JSX.Element {
  return (
    <div className="dose-row">
      <div className="button button-secondary">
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
    </div>
  )
}
