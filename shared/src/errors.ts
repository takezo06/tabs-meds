/** An error's kind for the log: its name ("QuotaExceededError"), never its message, which could name a med. */
export function errorKind(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'name' in error && typeof error.name === 'string') return error.name
  return typeof error
}
