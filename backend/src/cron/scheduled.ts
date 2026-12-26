import { errorKind } from '@tabs-meds/shared'
import type { Env } from '../env'
import { runAlerts } from './alerts'
import { runPurge } from './purge'
import { runSweep } from './sweep'

/**
 * Cron dispatch: every minute the sweep, every five minutes the caretaker alerts (their own
 * run, so their own limit on outgoing requests), daily at 03:00 UTC the purge. All are awaited here, so no
 * `ctx.waitUntil` is needed. An error is logged by class name only (a message could carry an endpoint
 * or key bytes) and swallowed, so one bad run cannot fail the trigger. An unknown cron string does nothing.
 */
export async function scheduled(controller: ScheduledController, env: Env, _ctx: ExecutionContext): Promise<void> {
  try {
    if (controller.cron === '* * * * *') await runSweep(env, controller.scheduledTime)
    else if (controller.cron === '*/5 * * * *') await runAlerts(env, controller.scheduledTime)
    else if (controller.cron === '0 3 * * *') await runPurge(env, controller.scheduledTime)
  } catch (err) {
    console.log(JSON.stringify({ cron: { error: errorKind(err) } }))
  }
}
