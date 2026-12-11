import type { Snooze } from '../domain/types'
import { apiBase } from '../sync/api'
import { isIosBrowserTab, webPushNotifier } from './webPush'

// The channel for reminders while the app is closed (DESIGN.md §4 "Reminders on the device").
// Without a server (phase 1 builds), Today's in-app banner reminds while the app is open.
// With one, web push (webPush.ts) where the browser has it.

export type ReminderState = 'on' | 'off' | 'denied' | 'needsInstall' | 'unsupported'

export interface Notifier {
  state(): Promise<ReminderState>
  enable(): Promise<ReminderState> // must be called from a user gesture
  syncSchedule(): Promise<void> // after any med or schedule change
  snooze(s: Snooze): Promise<void>
  cancelSnooze(id: string): Promise<void>
}

/** No closed-app reminders: they are unsupported, and every change is a no-op. */
export const inAppNotifier: Notifier = {
  state: async () => 'unsupported',
  enable: async () => 'unsupported',
  syncSchedule: async () => {},
  snooze: async () => {},
  cancelSnooze: async () => {},
}

/**
 * R95: web push when a server is configured and the browser has push, or is an iPhone/iPad
 * Safari tab (no PushManager there, but it must say needsInstall so the install guide shows).
 * Otherwise in-app.
 */
export function pickNotifier(): Notifier {
  return apiBase() !== '' && ('PushManager' in window || isIosBrowserTab()) ? webPushNotifier : inAppNotifier
}

let active: Notifier | undefined

/** The notifier for this page load: picked once, on first use. */
export function activeNotifier(): Notifier {
  active ??= pickNotifier()
  return active
}

/** The active implementation: the same object on every render. */
export function useNotifier(): Notifier {
  return activeNotifier()
}
