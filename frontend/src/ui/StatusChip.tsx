import type { JSX } from 'react'
import { copy } from '../copy'
import type { DoseStatus } from '../domain/types'
import { IconAlert, IconBell, IconCheck, IconClock, IconDash } from './icons'
import { useChangeCount } from './useChangeCount'
import './ui.css'

const ICONS: Record<DoseStatus, () => JSX.Element> = {
  taken: IconCheck,
  later: IconClock,
  due: IconBell,
  missed: IconAlert,
  skipped: IconDash,
}

/**
 * A dose's status as color, icon and word, in a tinted pill (GUIDELINES.md). The word
 * carries the meaning; the icon is hidden from screen readers. `time` follows the word
 * exactly as given, e.g. "Taken 8:02 AM". The word and the time each stay on one line;
 * large text wraps the chip only between them. When the status changes (not on first render),
 * the chip is a fresh element with data-enter set to the new status, and ui.css animates it.
 */
export function StatusChip({ status, time }: { status: DoseStatus; time?: string }): JSX.Element {
  const Icon = ICONS[status]
  const changes = useChangeCount(status)
  return (
    <span key={changes} className="chip" data-status={status} data-enter={changes > 0 ? status : undefined}>
      <Icon />
      <span className="chip-label">
        <span className="chip-word">{copy.status[status]}</span>
        {time === undefined ? null : (
          <>
            {' '}
            <span className="chip-time">{time}</span>
          </>
        )}
      </span>
    </span>
  )
}
