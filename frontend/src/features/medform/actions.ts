import { useEffect } from 'react'
import { useNow } from '../../clock'
import type { Undo } from '../../data/snoozes'
import type { Snooze } from '../../domain/types'
import type { Notifier } from '../../notify/notifier'

// What the Meds list and the edit page share around a data write (Task D2): the
// reminder calls that follow it (R81) and the Undo that takes it back (R33).

/**
 * The time on the screen that last showed it: an Undo pressed long after its action
 * (Delete's toast stays until closed) checks the snoozes it puts back against this,
 * not the time of the action. The Meds list and the edit page keep it current.
 */
let shownNow = 0

/** useNow(), also kept for the Undo of an action on this screen (see shownNow). */
export function useActionNow(): number {
  const now = useNow()
  useEffect(() => {
    shownNow = now
  }, [now])
  return now
}

// Every reminder call waits for the one before it, so an Undo's re-sends never reach
// the server before the cancels of the action it undoes. Each step catches its own
// failure, so one never stops the ones after it.
let reminders: Promise<void> = Promise.resolve()

/**
 * Queues reminder calls and returns at once: a toast and a screen never wait on the
 * notifier, which may be slow or offline (R81). A failure is logged by the kind of
 * error only, never a med name.
 */
export function queueReminders(...steps: (() => Promise<unknown>)[]): void {
  for (const step of steps) {
    reminders = reminders.then(step).then(
      () => {},
      (error: unknown) => console.warn('Reminders could not be updated:', kindOf(error)),
    )
  }
}

/** The reminder calls after a write that deleted `cancelled`: each cancelled, then the schedule. */
export function afterWrite(notifier: Notifier, cancelled: readonly Snooze[] = []): void {
  queueReminders(...cancelled.map((snooze) => () => notifier.cancelSnooze(snooze.id)), () => notifier.syncSchedule())
}

/**
 * A toast's Undo for `undo` (R33): it waits only for the data, then sends again each
 * snooze it put back that is still ahead, then the schedule. A failed undo rejects,
 * and the toast says it couldn't undo that.
 */
export function undoWith(notifier: Notifier, undo: Undo): () => Promise<void> {
  return async () => {
    const restored = await undo()
    queueReminders(
      ...restored.map((snooze) => async () => {
        if (snooze.fireAt > shownNow) await notifier.snooze(snooze)
      }),
      () => notifier.syncSchedule(),
    )
  }
}

/** Logs that a data write failed, by the kind of error only (R85): its message could name a med. */
export function logWriteFailure(error: unknown): void {
  console.error('Saving the med failed:', kindOf(error))
}

function kindOf(error: unknown): string {
  return error instanceof Error ? error.name : typeof error
}
