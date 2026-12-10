import type { Snooze } from '../domain/types'

// The channel for reminders while the app is closed (DESIGN.md §4 "Reminders on the device").
// Phase 1 has none: Today's in-app banner reminds while the app is open. Phase 2 adds web push.

export type ReminderState = 'on' | 'off' | 'denied' | 'needsInstall' | 'unsupported'

export interface Notifier {
  state(): Promise<ReminderState>
  enable(): Promise<ReminderState> // must be called from a user gesture
  syncSchedule(): Promise<void> // after any med or schedule change
  snooze(s: Snooze): Promise<void>
  cancelSnooze(id: string): Promise<void>
}

/** Phase 1: closed-app reminders are unsupported, and every change is a no-op. */
export const inAppNotifier: Notifier = {
  state: async () => 'unsupported',
  enable: async () => 'unsupported',
  syncSchedule: async () => {},
  snooze: async () => {},
  cancelSnooze: async () => {},
}

/** The active implementation. Phase 2 returns the web push one where the browser supports it. */
export function useNotifier(): Notifier {
  return inAppNotifier
}
