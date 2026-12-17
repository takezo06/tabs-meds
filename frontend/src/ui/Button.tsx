import type { JSX, ReactNode } from 'react'
import { Button as AriaButton } from 'react-aria-components'
import './ui.css'

/**
 * The app's one button (React Aria: the same press on touch, mouse, keyboard and screen
 * readers). primary: the screen's main action; secondary: an outlined alternative;
 * quiet: a text-only action such as Close; danger: quiet, in red, for an action that
 * removes something (Delete, Delete all data), which an Undo toast then offers back.
 * Every size is at least 48 px tall; `large` fills the width, like the kit's Take.
 * Children may start with an icon from ./icons, always beside a word. `keyshortcuts` names
 * a keyboard shortcut that does the same (aria-keyshortcuts, e.g. "N" or "Control+K").
 */
export function Button({
  variant,
  size = 'normal',
  onPress,
  children,
  isDisabled = false,
  keyshortcuts,
}: {
  variant: 'primary' | 'secondary' | 'quiet' | 'danger'
  size?: 'large' | 'normal'
  onPress: () => void
  children: ReactNode
  isDisabled?: boolean
  keyshortcuts?: string
}): JSX.Element {
  return (
    <AriaButton
      className={`button button-${variant} button-${size}`}
      onPress={() => onPress()}
      isDisabled={isDisabled}
      // React Aria passes no aria-keyshortcuts through, so the button element gets it here.
      render={keyshortcuts === undefined ? undefined : (props) => <button {...props} aria-keyshortcuts={keyshortcuts} />}
    >
      {children}
    </AriaButton>
  )
}
