/**
 * A short vibration where the device has one (Android); nothing where it has none (iPhone),
 * and never an error. take: one 10 ms tick. done: a soft double pulse. No sound, ever.
 */
export function haptic(kind: 'take' | 'done'): void {
  const pattern = kind === 'take' ? 10 : [12, 60, 12]
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(pattern)
  } catch {
    // Blocked or unsupported: the tap still did its work.
  }
}
