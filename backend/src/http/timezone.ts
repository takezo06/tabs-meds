/**
 * Whether the runtime accepts `timeZone` as an IANA zone name.
 *
 * Local to Track C for now. Switch to `isValidTimeZone` from `@tabs-meds/shared` once Track A has
 * merged it, so registration and rules validation share one definition.
 */
export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return true
  } catch {
    return false
  }
}
