import type { JSX, ReactNode } from 'react'
import { Button as AriaButton } from 'react-aria-components'
import './ui.css'

/**
 * The app's one button (React Aria: the same press on touch, mouse, keyboard and screen
 * readers). primary: the screen's main action; secondary: an outlined alternative;
 * quiet: a text-only action such as Close; danger: quiet, in red, for an action that
 * removes something (Delete, Delete all data), which an Undo toast then offers back.
 * Every size is at least 48 px tall; `large` fills the width, like the kit's Take.
 * Children may start with an icon from ./icons, always beside a word.
 */
export function Button({
  variant,
  size = 'normal',
  onPress,
  children,
  isDisabled = false,
}: {
  variant: 'primary' | 'secondary' | 'quiet' | 'danger'
  size?: 'large' | 'normal'
  onPress: () => void
  children: ReactNode
  isDisabled?: boolean
}): JSX.Element {
  return (
    <AriaButton className={`button button-${variant} button-${size}`} onPress={() => onPress()} isDisabled={isDisabled}>
      {children}
    </AriaButton>
  )
}
