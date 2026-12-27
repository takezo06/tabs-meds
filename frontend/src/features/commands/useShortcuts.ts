import { useLayoutEffect, useRef } from 'react'
import { setInteractionModality } from 'react-aria-components'
import { useAccount } from '../../account/store'
import type { Route } from '../../router'
import { goTo } from './commands'
import { isMacLike, isTypingTarget, SHORTCUTS } from './keys'

/** How long after G the second key of a sequence counts, in ms. */
export const SEQUENCE_MS = 1000

/** Where G then each key goes (keys.ts SHORTCUTS: G T, G M, G H, G P, G S). */
const AFTER_G = new Map<string, Route>([
  [SHORTCUTS.today.keys[1].toLowerCase(), { name: 'today' }],
  [SHORTCUTS.meds.keys[1].toLowerCase(), { name: 'meds' }],
  [SHORTCUTS.history.keys[1].toLowerCase(), { name: 'history' }],
  [SHORTCUTS.people.keys[1].toLowerCase(), { name: 'people' }],
  [SHORTCUTS.settings.keys[1].toLowerCase(), { name: 'settings' }],
])
const G = SHORTCUTS.today.keys[0].toLowerCase()
const ADD_MED = SHORTCUTS.medNew.keys[0].toLowerCase()
const MENU = SHORTCUTS.menu.keys[0].toLowerCase()

/** Keys that are only modifiers: pressing one (on the way to Ctrl+K) leaves a G waiting. */
const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'OS'])

/** Inside an open dialog (a sheet, the command menu itself): no shortcut at all. */
const DIALOG = '[role="dialog"], [role="alertdialog"]'

/**
 * The app's keyboard shortcuts, on any device with a keyboard. Ctrl+K (⌘K on a Mac, with no
 * Shift or Alt) opens the command menu from anywhere but an open dialog. G then T, M, H or S
 * within a second goes to Today, Meds, History or Settings, and P to People while signed in; N
 * opens Add a med. The letters
 * do nothing while typing (a text field, a time segment, the menu's search), inside a dialog,
 * with Ctrl, ⌘, Alt or Shift held, on a held-down key's repeats and mid-composition (an IME).
 * Take and Snooze have no shortcut (keys.ts).
 *
 * Listens on the document in the capture phase, so a component that stops a key's propagation
 * can't swallow a shortcut; no widget outside a dialog uses letter keys for itself.
 */
export function useShortcuts(openMenu: () => void): void {
  const latestOpenMenu = useRef(openMenu)
  const signedIn = Boolean(useAccount())
  const latestSignedIn = useRef(signedIn)
  useLayoutEffect(() => {
    latestOpenMenu.current = openMenu
    latestSignedIn.current = signedIn
  })

  // Before the first paint: a key pressed as soon as the screen shows already counts.
  useLayoutEffect(() => {
    let waitingG: ReturnType<typeof setTimeout> | null = null
    const forgetG = () => {
      if (waitingG !== null) clearTimeout(waitingG)
      waitingG = null
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.repeat || MODIFIERS.has(event.key)) return
      const key = event.key.toLowerCase()
      const inDialog = event.target instanceof Element && event.target.closest(DIALOG) !== null
      const mac = isMacLike()

      const mod = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
      if (mod && key === MENU && !event.shiftKey && !event.altKey) {
        forgetG()
        // Even inside a dialog (the menu's own search, a sheet), so the browser's own Ctrl+K never
        // takes focus out of the app; it just opens nothing there.
        event.preventDefault()
        if (inDialog) return
        // A key with Ctrl or ⌘ doesn't count as keyboard use for React Aria, which may still think
        // the last focus came from script ("virtual"). On Android it then takes the person for a
        // screen reader user and gives the menu no arrow focus, so Enter in its search would do
        // nothing. They are using the keyboard: say so. This overrides React Aria's Android
        // screen-reader guard in useAutocomplete (no aria-activedescendant for TalkBack): recheck it
        // on each react-aria-components upgrade.
        setInteractionModality('keyboard')
        latestOpenMenu.current()
        return
      }

      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || inDialog || isTypingTarget(event.target)) {
        forgetG()
        return
      }

      if (waitingG !== null) {
        forgetG()
        const route = AFTER_G.get(key)
        if (route !== undefined && (route.name !== 'people' || latestSignedIn.current)) {
          event.preventDefault()
          goTo(route)
          return
        }
      }
      if (key === G) {
        event.preventDefault()
        waitingG = setTimeout(() => {
          waitingG = null
        }, SEQUENCE_MS)
      } else if (key === ADD_MED) {
        event.preventDefault()
        goTo({ name: 'medNew' })
      }
    }

    document.addEventListener('keydown', onKeyDown, { capture: true })
    return () => {
      document.removeEventListener('keydown', onKeyDown, { capture: true })
      forgetG()
    }
  }, [])
}
