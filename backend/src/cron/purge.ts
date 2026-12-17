import { DAY_MS } from '@tabs-meds/shared'
import type { Env } from '../env'

const PURGE_AFTER_MS = 180 * DAY_MS

/**
 * Deletes phones not seen for more than 180 days (`last_seen_at` strictly before the cutoff). Their
 * snoozes go with them: `snoozes.device_id` is `ON DELETE CASCADE`. One D1 call. Returns how many phones
 * were removed and logs that count only.
 */
export async function runPurge(env: Env, nowMs: number): Promise<number> {
  const result = await env.DB.prepare('DELETE FROM devices WHERE last_seen_at < ?').bind(nowMs - PURGE_AFTER_MS).run()
  const removed = result.meta.changes
  console.log(JSON.stringify({ purge: { removed } }))
  return removed
}
