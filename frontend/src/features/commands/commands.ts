import { useAccount } from '../../account/store'
import { copy } from '../../copy'
import { nextGroup } from '../../domain/doses'
import { isAt, navigate, type Route } from '../../router'
import { useDoseActions } from '../doses/actions'
import { useNextActions } from '../doses/nextActions'
import { useTodayDoses } from '../doses/useToday'
import { SHORTCUTS, type Shortcut } from './keys'

/** One line of the command menu: Go to a screen, or Do one of the Next card's actions. */
export type Command = {
  id: string
  label: string
  section: 'go' | 'do'
  shortcut?: Shortcut
  run: () => void
  /** Off while the same action is still being written (as the Next card's button is). */
  isDisabled?: boolean
  /**
   * False while choosing it must do nothing (R120: a Do item settles for SETTLE_MS after it first
   * appears in the open menu, and after the dose under it changes). Missing: always ready.
   */
  isReady?: () => boolean
}

/** Goes to a route; going to the page you are on adds no history entry (like a link to it). */
export function goTo(route: Route): void {
  navigate(route, { replace: isAt(route) })
}

const GO_SIGNED_IN: Command[] = [
  { id: 'today', label: copy.nav.today, section: 'go', shortcut: SHORTCUTS.today, run: () => goTo({ name: 'today' }) },
  { id: 'meds', label: copy.nav.meds, section: 'go', shortcut: SHORTCUTS.meds, run: () => goTo({ name: 'meds' }) },
  { id: 'history', label: copy.nav.history, section: 'go', shortcut: SHORTCUTS.history, run: () => goTo({ name: 'history' }) },
  { id: 'people', label: copy.nav.people, section: 'go', shortcut: SHORTCUTS.people, run: () => goTo({ name: 'people' }) },
  { id: 'settings', label: copy.nav.settings, section: 'go', shortcut: SHORTCUTS.settings, run: () => goTo({ name: 'settings' }) },
  { id: 'reminders', label: copy.common.reminders, section: 'go', run: () => goTo({ name: 'reminders' }) },
  { id: 'medNew', label: copy.common.medNew, section: 'go', shortcut: SHORTCUTS.medNew, run: () => goTo({ name: 'medNew' }) },
]

const GO = GO_SIGNED_IN.filter(({ id }) => id !== 'people')

/**
 * What the command menu offers. Go: every screen a tab or a button leads to (People only while signed in). Do: exactly
 * what the Next card shows right now (Take or Take all, and Snooze 10 min once due), with the
 * same labels, through the same actions and guards (doses/nextActions.ts); nothing while the
 * data loads or when there is no next dose. No shortcut for either (medication safety).
 * Reads today's doses: call it only while the menu is open.
 */
export function useCommands(): Command[] {
  const day = useTodayDoses()
  const actions = useDoseActions(day)
  // fromFirstShow: Take and Snooze appear a moment after the menu opens; an Enter already on its way must not take them.
  const next = useNextActions(day.loading ? null : nextGroup(day.ahead), actions, { fromFirstShow: true })
  const go = useAccount() ? GO_SIGNED_IN : GO
  if (next === null) return go
  const doCommands: Command[] = [
    {
      id: 'take',
      label: next.take.label,
      section: 'do',
      run: next.take.onPress,
      isDisabled: next.take.isDisabled,
      isReady: next.take.isSettled,
    },
  ]
  if (next.snooze !== null) {
    doCommands.push({
      id: 'snooze',
      label: next.snooze.label,
      section: 'do',
      run: next.snooze.onPress,
      isDisabled: next.snooze.isDisabled,
      isReady: next.snooze.isSettled,
    })
  }
  return [...go, ...doCommands]
}
