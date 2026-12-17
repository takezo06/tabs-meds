import { errorKind } from '@tabs-meds/shared'
import { withTimeout } from '../../lib/withTimeout'
import type { Notifier, ReminderState } from '../../notify/notifier'

/** How long the first save waits for the notifier before going to Today anyway. */
const STATE_WAIT_MS = 1000

/**
 * R113: after the first med with a schedule is saved, whether to offer reminders (/reminders)
 * rather than go to Today: only when they are off, or need the app installed first. A notifier
 * that answers late (after STATE_WAIT_MS), or fails, means Today, as before.
 */
export async function offerRemindersAfterFirstSave(notifier: Notifier): Promise<boolean> {
  try {
    const state: ReminderState | null = await withTimeout(notifier.state(), STATE_WAIT_MS, null)
    return state === 'off' || state === 'needsInstall'
  } catch (error) {
    console.warn('Reading the reminder state failed:', errorKind(error))
    return false
  }
}
