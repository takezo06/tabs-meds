import { useId, type JSX } from 'react'
import { copy } from '../../copy'
import { formatAmount, formatTime, lookLabel } from '../../domain/format'
import type { Dose } from '../../domain/types'
import { Button } from '../../ui/Button'
import { IconCheck } from '../../ui/icons'
import { MedIcon } from '../../ui/MedIcon'
import { StatusChip } from '../../ui/StatusChip'
import type { DoseActions } from './actions'
import { usePressGuard } from './pressGuard'
import type { TodayData } from './useToday'
import './doses.css'

/**
 * The Next card (kit "Today"): the earliest slot still to take, "Next · 1:00 PM", with each med
 * at that minute (icon, name, amount, note). One med: a big Take. Several: a Take for each and
 * a big Take all. Snooze 10 min only once the slot is due, for every med on the card. No Skip:
 * skipping is a choice made in the log sheet, never one tap away from Take.
 */
export function NextCard({
  group,
  day,
  actions,
}: {
  group: { slotAt: number; doses: Dose[] }
  day: TodayData
  actions: DoseActions
}): JSX.Element {
  const titleId = useId()
  const { doses } = group
  // R120: once a write shows, the next doses take this card's place: a tap just then is not for them.
  const settled = usePressGuard(`${group.slotAt}|${doses.map((dose) => dose.med.id).join(',')}`)
  const several = doses.length > 1
  const due = doses.some((dose) => dose.status === 'due')
  const time = (ms: number) => formatTime(ms, day.tz, day.timeFormat)
  // Snoozed, every one of them: say until when, so the card staying put makes sense.
  const snoozedUntil = doses.every((dose) => (dose.snoozedUntil ?? 0) > day.now)
    ? Math.max(...doses.map((dose) => dose.snoozedUntil ?? 0))
    : null

  return (
    <section className="next-card" aria-labelledby={titleId}>
      <div className="next-head">
        <h2 id={titleId} className="next-title">
          {copy.today.next(time(group.slotAt))}
        </h2>
        {due ? <StatusChip status="due" /> : null}
      </div>
      <ul className="next-meds">
        {doses.map((dose) => (
          <li key={dose.med.id} className="next-med">
            <MedIcon look={dose.med.look} label={lookLabel(dose.med.look, dose.med.unit)} size={48} />
            <div className="next-med-text">
              <p className="next-med-name" translate="no">{dose.med.name}</p>
              <p className="next-med-amount">{formatAmount(dose.med.amount, dose.med.unit)}</p>
              {dose.med.note ? <p className="next-med-note">{dose.med.note}</p> : null}
            </div>
            {several ? (
              <Button variant="secondary" onPress={settled(() => void actions.take([dose]))} isDisabled={actions.isTaking(dose)}>
                {copy.today.take}{' '}
                <span className="visually-hidden">{dose.med.name}</span>
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {snoozedUntil !== null ? <p className="next-snoozed">{copy.today.snoozed(time(snoozedUntil))}</p> : null}
      <div className="next-actions">
        <Button
          variant="primary"
          size="large"
          onPress={settled(() => void actions.take(doses))}
          isDisabled={doses.every((dose) => actions.isTaking(dose))}
        >
          <IconCheck />
          {several ? (
            copy.today.takeAll
          ) : (
            <>
              {copy.today.take}{' '}
              <span className="visually-hidden">{doses[0].med.name}</span>
            </>
          )}
        </Button>
        {due ? (
          <Button
            variant="secondary"
            onPress={settled(() => void actions.snooze(doses.filter((dose) => dose.log === undefined)))}
            isDisabled={doses.every((dose) => actions.isSnoozing(dose))}
          >
            {copy.today.snooze}
          </Button>
        ) : null}
      </div>
    </section>
  )
}
