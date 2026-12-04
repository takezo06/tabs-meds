// One interface, three implementations (docs/DESIGN.md "Offline and reminders"):
// InAppNotifier (M1), WebPushNotifier (M2), NativeNotifier via Capacitor (M2, Android).
export interface Reminder {
  medId: string
  slotAt: string // ISO
}

export interface Notifier {
  /** Whether reminders can be shown at all on this device (permission, install state). */
  isAvailable(): Promise<boolean>
  requestPermission(): Promise<'granted' | 'denied' | 'default'>
  /** Replace all future reminders with this set. */
  schedule(reminders: Reminder[]): Promise<void>
  snooze(reminder: Reminder, minutes: number): Promise<void>
}
