import { LIMITS } from '@tabs-meds/shared'
import { Hono } from 'hono'
import { createSnooze, deleteSnooze } from '../db/snoozes'
import type { DeviceRow } from '../db/devices'
import type { Env } from '../env'
import { readJson } from '../http/body'
import { apiError } from '../http/errors'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** `fireAt` must be from 1 minute to 24 hours after `nowMs`, both ends included. */
export function isFireAtInRange(fireAt: number, nowMs: number): boolean {
  return fireAt >= nowMs + LIMITS.snoozeMinAheadMs && fireAt <= nowMs + LIMITS.snoozeMaxAheadMs
}

/**
 * Mounted by `routes/devices.ts` at `/:id/snoozes`, after its `requireDevice`, so every route here
 * is authenticated and `c.var.device` is the phone the token belongs to.
 */
export const snoozes = new Hono<{ Bindings: Env; Variables: { device: DeviceRow } }>()

snoozes.post('/', async (c) => {
  const body = await readJson<Record<string, unknown>>(c, ['snoozeId', 'fireAt'])
  if (body instanceof Response) return body

  const { snoozeId, fireAt } = body
  if (typeof snoozeId !== 'string' || !UUID.test(snoozeId)) {
    return apiError(c, 400, 'invalid_body', 'snoozeId must be a UUID.')
  }
  if (typeof fireAt !== 'number' || !Number.isSafeInteger(fireAt) || !isFireAtInRange(fireAt, Date.now())) {
    return apiError(c, 400, 'invalid_body', 'fireAt must be a whole number of milliseconds from 1 minute to 24 hours from now.')
  }

  // Ids are stored lower-case, so one snooze cannot exist twice under two spellings.
  const result = await createSnooze(c.env.DB, { id: snoozeId.toLowerCase(), deviceId: c.var.device.id, fireAt })
  if (result === 'limit') {
    return apiError(c, 400, 'invalid_body', `At most ${LIMITS.maxPendingSnoozes} snoozes can be pending.`)
  }
  return c.body(null, result === 'created' ? 201 : 200)
})

// Idempotent: 204 whether or not the snooze exists.
snoozes.delete('/:snoozeId', async (c) => {
  await deleteSnooze(c.env.DB, c.var.device.id, c.req.param('snoozeId').toLowerCase())
  return c.body(null, 204)
})
