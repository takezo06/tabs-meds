import { canonicalTimeZone, nextFireAfter, validateRules } from '@tabs-meds/shared'
import type { PutRulesResponse, RegisterResponse } from '@tabs-meds/shared'
import { Hono } from 'hono'
import { hashToken, newToken } from '../crypto/token'
import { deleteDevice, insertOrReplaceDevice, storedNextFireAt, updateRules, updateSubscription } from '../db/devices'
import type { DeviceRow } from '../db/devices'
import type { Env } from '../env'
import { requireDevice } from '../http/auth'
import { readJson } from '../http/body'
import { apiError } from '../http/errors'
import { parseSubscription } from '../http/subscription'
import { snoozes } from './snoozes'

export const devices = new Hono<{ Bindings: Env; Variables: { device: DeviceRow } }>()

// Registration is the only unauthenticated route here. It is limited per IP by the Rate Limiting
// binding; no address is stored.
devices.post('/', async (c) => {
  const { success } = await c.env.REGISTER_LIMITER.limit({ key: c.req.header('CF-Connecting-IP') ?? 'unknown' })
  if (!success) return apiError(c, 429, 'rate_limited', 'Too many registrations. Try again in a minute.')

  const body = await readJson<Record<string, unknown>>(c, ['subscription', 'timeZone'])
  if (body instanceof Response) return body

  const subscription = parseSubscription(body.subscription)
  if (!subscription) return apiError(c, 400, 'invalid_body', 'The push subscription is not valid.')
  const timeZone = canonicalTimeZone(body.timeZone)
  if (!timeZone) return apiError(c, 400, 'invalid_body', 'The time zone is not a valid IANA time zone.')

  const deviceId = crypto.randomUUID()
  const token = newToken()
  await insertOrReplaceDevice(c.env.DB, {
    id: deviceId,
    tokenHash: await hashToken(token),
    endpoint: subscription.endpoint,
    p256dh: subscription.keys.p256dh,
    auth: subscription.keys.auth,
    timeZone,
    nowMs: Date.now(),
  })

  // The token is shown once; keep it out of every cache.
  c.header('Cache-Control', 'no-store')
  const response: RegisterResponse = { deviceId, token }
  return c.json(response, 201)
})

// Everything under `/:id` needs the phone's token. In Hono, `/:id/*` matches the bare `/:id` path
// as well, so this one registration covers both; a second one for `/:id` would run the check twice.
devices.use('/:id/*', requireDevice)

// Snooze routes. Mounted after the line above, so they are authenticated too.
devices.route('/:id/snoozes', snoozes)

// Replaces all of the phone's rules. A `revision` at or below the stored one is ignored with 200,
// so outbox replays are safe.
devices.put('/:id/rules', async (c) => {
  const body = await readJson<Record<string, unknown>>(c, ['revision', 'timeZone', 'rules'])
  if (body instanceof Response) return body

  const { revision } = body
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) {
    return apiError(c, 400, 'invalid_body', 'revision must be an integer of at least 1.')
  }
  const timeZone = canonicalTimeZone(body.timeZone)
  if (!timeZone) return apiError(c, 400, 'invalid_body', 'The time zone is not a valid IANA time zone.')
  if (body.rules === undefined) return apiError(c, 400, 'invalid_body', 'rules is required.')
  const validated = validateRules(body.rules)
  if (!validated.ok) return apiError(c, 400, 'invalid_rules', validated.message)

  const nowMs = Date.now()
  const nextFireAt = nextFireAfter(validated.rules, timeZone, nowMs)
  const updated = await updateRules(c.env.DB, c.var.device.id, {
    revision,
    timeZone,
    rulesJson: JSON.stringify(validated.rules),
    nextFireAt,
    nowMs,
  })

  // Ignored: answer with what is stored, read fresh because another PUT may have won the race.
  const response: PutRulesResponse = { nextFireAt: updated ? nextFireAt : await storedNextFireAt(c.env.DB, c.var.device.id) }
  return c.json(response)
})

// The browser rotated the push subscription.
devices.put('/:id/subscription', async (c) => {
  const body = await readJson<Record<string, unknown>>(c, ['subscription'])
  if (body instanceof Response) return body

  const subscription = parseSubscription(body.subscription)
  if (!subscription) return apiError(c, 400, 'invalid_body', 'The push subscription is not valid.')

  await updateSubscription(c.env.DB, c.var.device.id, subscription, Date.now())
  return c.body(null, 204)
})

// "Turn off reminders" / forget me.
devices.delete('/:id', async (c) => {
  await deleteDevice(c.env.DB, c.var.device.id)
  return c.body(null, 204)
})
