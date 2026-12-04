// Track A adds the same function to `shared/`; Task C4 switches this import to it.

/**
 * The canonical IANA name for `tz` (`'asia/manila'` gives `'Asia/Manila'`), or null when it is not
 * a string, is empty, does not start with an ASCII letter (so fixed offsets such as `'+08:00'` are
 * rejected), or is not a time zone the runtime knows.
 */
export function canonicalTimeZone(tz: unknown): string | null {
  if (typeof tz !== 'string' || !/^[A-Za-z]/.test(tz)) return null
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: tz }).resolvedOptions().timeZone
  } catch {
    return null
  }
}
