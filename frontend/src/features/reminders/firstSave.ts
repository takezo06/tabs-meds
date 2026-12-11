import type { Notifier, ReminderState } from '../../notify/notifier'
import { errorKind } from '../doses/actions'

/** How long the first save waits for the notifier before going to Today anyway. */
const STATE_WAIT_MS = 1000

/**
 * R113: after the first med with a schedule is saved, whether to offer reminders (/reminders)
 * rather than go to Today: only when they are off, or need the app installed first. A notifier
 * that answers late (after STATE_WAIT_MS), or fails, means Today, as before.
 */
export async function offerRemindersAfterFirstSave(notifier: Notifier): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), STATE_WAIT_MS)
  })
  try {
    const state: ReminderState | null = await Promise.race([notifier.state(), late])
    return state === 'off' || state === 'needsInstall'
  } catch (error) {
    console.warn('Reading the reminder state failed:', errorKind(error))
    return false
  } finally {
    clearTimeout(timer)
  }
}
