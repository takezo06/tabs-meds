import { copy } from '../../copy'
import type { Dose } from '../../domain/types'
import type { DoseActions } from './actions'
import { usePressGuard } from './pressGuard'

/** One of the Next card's own actions: what it says (its accessible name), what a press does, and whether it is off. */
export type NextAction = { label: string; onPress: () => void; isDisabled: boolean }

/** Take (or Take all), and Snooze while the slot is due. */
export type NextActions = { take: NextAction; snooze: NextAction | null }

/** The earliest slot still to take, with each med at that minute (domain/doses.ts nextGroup). */
export type NextGroup = { slotAt: number; doses: Dose[] }

/**
 * The Next card's big Take (Take, or Take all for several meds) and its Snooze 10 min (only once
 * the slot is due), exactly as the card has them: the same dose actions (R74, the app-wide
 * double-tap guard, and the Undo toast) behind the same R120 press guards. The Next card and the
 * command menu both use this, so a Take from either is the same Take. Null without a group.
 */
export function useNextActions(group: NextGroup, actions: DoseActions): NextActions
export function useNextActions(group: NextGroup | null, actions: DoseActions): NextActions | null
export function useNextActions(group: NextGroup | null, actions: DoseActions): NextActions | null {
  const doses = group?.doses ?? []
  const several = doses.length > 1
  // R120: once a write shows, the next doses take this card's place: a tap just then is not for them.
  // Take all and Snooze act on the whole group; the big Take of a single dose acts on that dose only.
  const groupKey = group === null ? null : `${group.slotAt}|${doses.map((dose) => dose.med.id).join(',')}`
  const settledGroup = usePressGuard(groupKey)
  const settledBig = usePressGuard(group === null ? null : several ? groupKey : doseKey(doses[0]))
  if (group === null) return null

  const take: NextAction = {
    label: several ? copy.today.takeAll : `${copy.today.take} ${doses[0].med.name}`,
    onPress: settledBig(() => void actions.take(doses)),
    isDisabled: doses.every((dose) => actions.isTaking(dose)),
  }
  const due = doses.some((dose) => dose.status === 'due')
  const snooze: NextAction | null = due
    ? {
        label: copy.today.snooze,
        onPress: settledGroup(() => void actions.snooze(doses.filter((dose) => dose.log === undefined))),
        isDisabled: doses.every((dose) => actions.isSnoozing(dose)),
      }
    : null
  return { take, snooze }
}

/** What one med's own Take acts on: that med's dose at that slot. */
export const doseKey = (dose: Dose): string => `${dose.slotAt}|${dose.med.id}`
