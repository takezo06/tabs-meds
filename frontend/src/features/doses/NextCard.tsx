import { useId, type JSX } from 'react'
import { copy } from '../../copy'
import { formatAmount, formatTime, lookLabel } from '../../domain/format'
import type { Dose } from '../../domain/types'
import { Button } from '../../ui/Button'
import { IconCheck } from '../../ui/icons'
import { MedIcon } from '../../ui/MedIcon'
import { SkeletonBlock } from '../../ui/Skeleton'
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
  const several = doses.length > 1
  // R120: once a write shows, the next doses take this card's place: a tap just then is not for them.
  // Take all and Snooze act on the whole group; the big Take of a single dose acts on that dose only.
  const groupKey = `${group.slotAt}|${doses.map((dose) => dose.med.id).join(',')}`
  const settledGroup = usePressGuard(groupKey)
  const settledBig = usePressGuard(several ? groupKey : doseKey(doses[0]))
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
            {several ? <TakeOne dose={dose} actions={actions} /> : null}
          </li>
        ))}
      </ul>
      {snoozedUntil !== null ? <p className="next-snoozed">{copy.today.snoozed(time(snoozedUntil))}</p> : null}
      <div className="next-actions">
        <Button
          variant="primary"
          size="large"
          onPress={settledBig(() => void actions.take(doses))}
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
            onPress={settledGroup(() => void actions.snooze(doses.filter((dose) => dose.log === undefined)))}
            isDisabled={doses.every((dose) => actions.isSnoozing(dose))}
          >
            {copy.today.snooze}
          </Button>
        ) : null}
      </div>
    </section>
  )
}

/** What one med's own Take acts on: that med's dose at that slot. */
const doseKey = (dose: Dose): string => `${dose.slotAt}|${dose.med.id}`

/**
 * One med's Take on a card of several. R120 guards it by its own dose only: another med of the card
 * being taken (and leaving it) changes nothing under this button, so a tap on it right after still counts.
 */
function TakeOne({ dose, actions }: { dose: Dose; actions: DoseActions }): JSX.Element {
  const settled = usePressGuard(doseKey(dose))
  return (
    <Button variant="secondary" onPress={settled(() => void actions.take([dose]))} isDisabled={actions.isTaking(dose)}>
      {copy.today.take}{' '}
      <span className="visually-hidden">{dose.med.name}</span>
    </Button>
  )
}

/**
 * The Next card while Today loads: the same card, head, med and actions containers, so it is as tall
 * as the real one with one med and a big Take. Blocks stand for the words, the icon and the button.
 */
export function NextCardSkeleton(): JSX.Element {
  return (
    <div className="next-card">
      <div className="next-head">
        <div className="next-title">
          <SkeletonBlock width="9rem" />
        </div>
      </div>
      <div className="next-meds">
        <div className="next-med">
          <SkeletonBlock width="48px" height="48px" />
          <div className="next-med-text">
            <p className="next-med-name">
              <SkeletonBlock width="8rem" />
            </p>
            <p className="next-med-amount">
              <SkeletonBlock width="5rem" />
            </p>
          </div>
        </div>
      </div>
      <div className="next-actions">
        <SkeletonBlock height="var(--target-large)" />
      </div>
    </div>
  )
}
