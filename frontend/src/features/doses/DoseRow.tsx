import type { JSX } from 'react'
import { useSetting } from '../../data/settings'
import { formatAmount, formatTime } from '../../domain/format'
import type { Dose } from '../../domain/types'
import { Button } from '../../ui/Button'
import { MedIcon } from '../../ui/MedIcon'
import { StatusChip } from '../../ui/StatusChip'
import './doses.css'

/**
 * One dose in a list (Today's "All doses today", History's days): the med's icon, its name, the
 * amount and the time of the dose, and its status chip. A Taken chip says when it was taken (R18);
 * the others say only the word, the time being on the row already. The whole row is one button,
 * named by all of that, which opens the log sheet. Under large text the chip drops below the name.
 */
export function DoseRow({ dose, tz, onPress }: { dose: Dose; tz: string; onPress: () => void }): JSX.Element {
  const timeFormat = useSetting('timeFormat')
  const takenAt = dose.status === 'taken' && dose.log ? formatTime(dose.log.at, tz, timeFormat) : undefined
  return (
    <div className="dose-row">
      <Button variant="secondary" onPress={onPress}>
        <span className="dose-row-med">
          <MedIcon look={dose.med.look} label={null} />
          <span className="dose-row-text">
            <span className="dose-row-name" translate="no">{dose.med.name}</span>{' '}
            <span className="dose-row-meta">
              {formatAmount(dose.med.amount, dose.med.unit)} · {formatTime(dose.slotAt, tz, timeFormat)}
            </span>
          </span>
        </span>{' '}
        <StatusChip status={dose.status} time={takenAt} />
      </Button>
    </div>
  )
}
