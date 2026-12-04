import { app } from './app'
import type { Env } from './env'

// No-op until Task D2 wires the sweep and purge.
async function scheduled(_controller: ScheduledController, _env: Env, _ctx: ExecutionContext): Promise<void> {}

export default { fetch: app.fetch, scheduled } satisfies ExportedHandler<Env>
