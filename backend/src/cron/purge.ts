import { DAY_MS } from '@tabs-meds/shared'
import type { Env } from '../env'

const PURGE_AFTER_MS = 180 * DAY_MS

/**
 * Deletes phones and account sessions not seen for more than 180 days (`last_seen_at` strictly before
 * the cutoff). A phone's snoozes go with it: `snoozes.device_id` is `ON DELETE CASCADE`. The account
 * itself stays: signing in again starts a new session. One D1 call. Returns how many phones were
 * removed and logs counts only.
 */
export async function runPurge(env: Env, nowMs: number): Promise<number> {
  const cutoff = nowMs - PURGE_AFTER_MS
  const [devices, sessions] = await env.DB.batch([
    env.DB.prepare('DELETE FROM devices WHERE last_seen_at < ?').bind(cutoff),
    env.DB.prepare('DELETE FROM sessions WHERE last_seen_at < ?').bind(cutoff),
  ])
  const removed = devices.meta.changes
  console.log(JSON.stringify({ purge: { removed, sessions: sessions.meta.changes } }))
  return removed
}
