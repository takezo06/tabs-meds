import { copy } from '../../copy'
import type { Dose } from '../../domain/types'
import type { DoseActions } from './actions'
import { usePressGuard } from './pressGuard'

/** One of the Next card's own actions: what it says (its accessible name), what a press does, and whether it is off. */
export type NextAction = {
  label: string
  onPress: () => void
  isDisabled: boolean
  /** False while R120's guard would ignore a press (onPress then does nothing). */
  isSettled: () => boolean
}

/** Take (or Take all), and Snooze while the slot is due. */
export type NextActions = { take: NextAction; snooze: NextAction | null }

/** The earliest slot still to take, with each med at that minute (domain/doses.ts nextGroup). */
export type NextGroup = { slotAt: number; doses: Dose[] }

/**
 * The Next card's big Take (Take, or Take all for several meds) and its Snooze 10 min (only once
 * the slot is due), exactly as the card has them: the same dose actions (R74, the app-wide
 * double-tap guard, and the Undo toast) behind the same R120 press guards. The Next card and the
 * command menu both use this, so a Take from either is the same Take. Null without a group.
 * `fromFirstShow` (the menu): the doses first shown settle too (pressGuard.ts).
 */
type Options = { fromFirstShow?: boolean }
export function useNextActions(group: NextGroup, actions: DoseActions, options?: Options): NextActions
export function useNextActions(group: NextGroup | null, actions: DoseActions, options?: Options): NextActions | null
export function useNextActions(group: NextGroup | null, actions: DoseActions, options: Options = {}): NextActions | null {
  const doses = group?.doses ?? []
  const several = doses.length > 1
  // R120: once a write shows, the next doses take this card's place: a tap just then is not for them.
  // Take all and Snooze act on the whole group; the big Take of a single dose acts on that dose only.
  const groupKey = group === null ? null : `${group.slotAt}|${doses.map((dose) => dose.med.id).join(',')}`
  const settledGroup = usePressGuard(groupKey, options)
  const settledBig = usePressGuard(group === null ? null : several ? groupKey : pressKey(doses[0]), options)
  if (group === null) return null

  const take: NextAction = {
    label: several ? copy.today.takeAll : `${copy.today.take} ${doses[0].med.name}`,
    onPress: settledBig(() => void actions.take(doses)),
    isDisabled: doses.every((dose) => actions.isTaking(dose)),
    isSettled: settledBig.isSettled,
  }
  const due = doses.some((dose) => dose.status === 'due')
  const snooze: NextAction | null = due
    ? {
        label: copy.today.snooze,
        onPress: settledGroup(() => void actions.snooze(doses.filter((dose) => dose.log === undefined))),
        isDisabled: doses.every((dose) => actions.isSnoozing(dose)),
        isSettled: settledGroup.isSettled,
      }
    : null
  return { take, snooze }
}

/** What one med's own Take acts on: that med's dose at that slot. */
export const pressKey = (dose: Dose): string => `${dose.slotAt}|${dose.med.id}`
