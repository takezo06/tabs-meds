import { errorKind } from '@tabs-meds/shared'
import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useRef, useState } from 'react'
import { getSetting } from '../../data/settings'
import { useNotifier, type ReminderState } from '../../notify/notifier'

// What the reminder channel does now (R112), for /reminders, Today's line and Settings.

/** The screens showing the state: told to ask again after enable() (reminderStateChanged). */
const listeners = new Set<() => void>()

/** Every mounted useReminderState() asks the notifier again: call it after enable() answers. */
export function reminderStateChanged(): void {
  for (const listener of listeners) listener()
}

/**
 * The notifier's state, or null until it has answered (show nothing that depends on it until
 * then). It asks on mount, whenever the stored device changes (G1 forgets a device the server no
 * longer knows, so a 401/404 shows as off at once: Review Focus 5), when the page is visible
 * again (the person may have changed the browser's permission meanwhile), and after enable()
 * (reminderStateChanged). Only the newest question's answer counts: an earlier, slower one
 * never overwrites it.
 */
export function useReminderState(): ReminderState | null {
  const notifier = useNotifier()
  const [state, setState] = useState<ReminderState | null>(null)
  const asked = useRef(0)
  // Which device is stored, as one comparable value: null for none, undefined while loading.
  const device = useLiveQuery(async () => {
    const stored = await getSetting('device')
    return stored === null ? null : `${stored.deviceId}:${stored.token}`
  })

  useEffect(() => {
    let mounted = true
    const ask = () => {
      const question = ++asked.current
      notifier.state().then(
        (next) => {
          if (mounted && question === asked.current) setState(next)
        },
        (error: unknown) => console.warn('Reading the reminder state failed:', errorKind(error)),
      )
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') ask()
    }
    ask()
    listeners.add(ask)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      mounted = false
      listeners.delete(ask)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [notifier, device])

  return state
}
