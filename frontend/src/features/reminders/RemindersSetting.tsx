import type { JSX } from 'react'
import { copy } from '../../copy'
import { Link } from '../../router'
import { AllowSteps } from './AllowSteps'
import { useReminderState } from './useReminderState'
import './reminders.css'

/**
 * Settings, Reminders (R117): what reminders do on this phone, in words, and the one thing to do
 * about it. Off: Turn on reminders (/reminders asks). Blocked: how to allow them. Install first:
 * the guide (/reminders shows it). On and not supported: nothing to do. Settings never calls
 * enable() itself. Nothing shows until the notifier has answered.
 */
export function RemindersSetting(): JSX.Element {
  const state = useReminderState()
  return (
    <>
      <p className="settings-line">{state === null ? null : copy.settings.reminderState[state]}</p>
      {state === 'off' ? (
        <Link to={{ name: 'reminders' }} className="reminders-link">
          {copy.reminders.turnOn}
        </Link>
      ) : null}
      {state === 'denied' ? <AllowSteps /> : null}
      {state === 'needsInstall' ? (
        <Link to={{ name: 'reminders' }} className="reminders-link">
          {copy.reminders.showHow}
        </Link>
      ) : null}
    </>
  )
}
