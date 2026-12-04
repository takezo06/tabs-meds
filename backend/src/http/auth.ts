import type { MiddlewareHandler } from 'hono'
import { hashToken } from '../crypto/token'
import { findDevice, touchDevice } from '../db/devices'
import type { DeviceRow } from '../db/devices'
import type { Env } from '../env'
import { apiError } from './errors'

/**
 * Bearer-token auth for routes with an `:id` path parameter.
 * A missing or malformed `Authorization` header is 401. A well-formed token that does not belong
 * to the phone in `:id` is 404, so the response never reveals which ids exist. On success the phone
 * is stored in `c.var.device` and its `last_seen_at` is refreshed.
 */
export const requireDevice: MiddlewareHandler<{ Bindings: Env; Variables: { device: DeviceRow } }> = async (c, next) => {
  const token = /^Bearer ([A-Za-z0-9_-]+)$/.exec(c.req.header('Authorization') ?? '')?.[1]
  if (!token) return apiError(c, 401, 'unauthorized', 'A bearer token is required.')

  const device = await findDevice(c.env.DB, c.req.param('id') ?? '', await hashToken(token))
  if (!device) return apiError(c, 404, 'not_found', 'Not found.')

  await touchDevice(c.env.DB, device.id, Date.now())
  c.set('device', device)
  await next()
}
