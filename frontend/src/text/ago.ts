import { DAY_MS } from '@tabs-meds/shared'
import { copy } from '../copy'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS

/** How long before `now` something happened: "just now", "5 min ago", "2 hours ago", "3 days ago". A time ahead reads as just now. */
export function formatAgo(at: number, now: number): string {
  const ms = now - at
  if (ms < MINUTE_MS) return copy.format.justNow
  if (ms < HOUR_MS) return copy.format.minutesAgo(Math.floor(ms / MINUTE_MS))
  if (ms < DAY_MS) return copy.format.hoursAgo(Math.floor(ms / HOUR_MS))
  return copy.format.daysAgo(Math.floor(ms / DAY_MS))
}
