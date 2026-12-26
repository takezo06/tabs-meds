import { copy } from '../../copy'

/**
 * A keyboard shortcut: `mod` is ⌘ on a Mac (and iPhone, iPad) and Ctrl elsewhere, with
 * `keys` pressed together (`{ mod: true, keys: ['K'] }`); without it, keys are pressed
 * one after the other (`{ keys: ['G', 'T'] }`), or a single key alone (`{ keys: ['N'] }`).
 */
export type Shortcut = { mod?: true; keys: string[] }

/**
 * Every shortcut the app has. Medication safety: there is none for Take or Snooze, which
 * are always a deliberate press (the Next card, or a command menu item chosen by name).
 */
export const SHORTCUTS = {
  menu: { mod: true, keys: ['K'] },
  today: { keys: ['G', 'T'] },
  meds: { keys: ['G', 'M'] },
  history: { keys: ['G', 'H'] },
  people: { keys: ['G', 'P'] }, // only while signed in
  settings: { keys: ['G', 'S'] },
  medNew: { keys: ['N'] },
} as const satisfies Record<string, Shortcut>

type NavigatorLike = Pick<Navigator, 'platform'> & { userAgentData?: { platform?: string } }

/** Whether the keyboard is a Mac's (⌘ for shortcuts): a Mac, an iPhone or an iPad. */
export function isMacLike(nav: NavigatorLike = navigator as NavigatorLike): boolean {
  const platform = nav.userAgentData?.platform || nav.platform || ''
  return /mac|iphone|ipad|ipod/i.test(platform)
}

/** A shortcut as the hints show it: "⌘K" on a Mac, "Ctrl+K" elsewhere, "G then T", "N". */
export function formatShortcut(shortcut: Shortcut, mac: boolean): string {
  if (shortcut.mod) return copy.commands.withMod(mac, shortcut.keys)
  return copy.commands.sequence(shortcut.keys)
}

/**
 * A shortcut for `aria-keyshortcuts`: "Meta+K" or "Control+K", "N". A sequence has none:
 * ARIA can only name keys pressed together.
 */
export function ariaKeyshortcuts(shortcut: Shortcut, mac: boolean): string | undefined {
  if (shortcut.mod) return [mac ? 'Meta' : 'Control', ...shortcut.keys].join('+')
  return shortcut.keys.length === 1 ? shortcut.keys[0] : undefined
}

/** Input types whose keys never type text: a letter pressed there is free for a shortcut. */
const NOT_TEXT = new Set(['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color', 'file', 'image', 'hidden'])
const TEXT_ROLES = new Set(['textbox', 'searchbox', 'combobox', 'spinbutton'])

/**
 * Whether a key pressed on `target` types into it: a text-like input, a textarea, a select,
 * anything editable, or a text-like role (React Aria's time segments are spinbuttons, the
 * command menu's search a combobox). Letter shortcuts are off there.
 */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  if (target instanceof HTMLInputElement) return !NOT_TEXT.has(target.type)
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true
  if (target.closest('[contenteditable]:not([contenteditable="false"])') !== null) return true
  return TEXT_ROLES.has(target.getAttribute('role') ?? '')
}
