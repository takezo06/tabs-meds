import { ACCOUNT_LIMITS, canonicalTimeZone, validateRules, type AlertSlot, type TakeAlertsResponse } from '@tabs-meds/shared'
import { Hono } from 'hono'
import { hashToken } from '../crypto/token'
import { linkSessionDevice, saveAlertState, takeInbox } from '../db/alerts'
import { findDevice } from '../db/devices'
import { hasOnlyKeys, isRecord, readJson } from '../http/body'
import { apiError } from '../http/errors'
import { requireSession, type SessionEnv } from '../http/session'

/** Mounted at /v1/alerts. */
export const alerts = new Hono<SessionEnv>()
/** Mounted at /v1/session/device. */
export const sessionDevice = new Hono<SessionEnv>()

function isSlot(value: unknown): value is AlertSlot {
  return (
    isRecord(value) &&
    hasOnlyKeys(value, ['slotAt', 'done', 'holdUntil']) &&
    Number.isSafeInteger(value.slotAt) &&
    typeof value.done === 'boolean' &&
    (value.holdUntil === undefined || Number.isSafeInteger(value.holdUntil))
  )
}

alerts.put('/', requireSession, async (c) => {
  const body = await readJson<Record<string, unknown>>(c, ['timeZone', 'rules', 'slots', 'seq'])
  if (body instanceof Response) return body

  const timeZone = canonicalTimeZone(body.timeZone)
  if (!timeZone) return apiError(c, 400, 'invalid_body', 'The time zone is not a valid IANA time zone.')
  const validated = validateRules(body.rules)
  if (!validated.ok) return apiError(c, 400, 'invalid_rules', validated.message)
  const { slots, seq } = body
  if (!Array.isArray(slots) || slots.length > ACCOUNT_LIMITS.maxAlertSlots || !slots.every(isSlot)) {
    return apiError(c, 400, 'invalid_body', 'slots is not valid.')
  }
  if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 0) {
    return apiError(c, 400, 'invalid_body', 'seq must be a whole number from 0.')
  }

  const saved = await saveAlertState(c.env.DB, c.var.account.id, { timeZone, rules: validated.rules, slots, seq, nowMs: Date.now() })
  if (!saved) return apiError(c, 409, 'conflict', 'Another device has sent newer changes. Sync first.')
  return c.body(null, 204)
})

alerts.post('/inbox/take', requireSession, async (c) => {
  const rows = await takeInbox(c.env.DB, c.var.sessionHash, c.var.account.id)
  const response: TakeAlertsResponse = {
    alerts: rows.map((row) => ({ linkId: row.link_id, username: row.username, slotAt: row.slot_at })),
  }
  return c.json(response)
})

sessionDevice.put('/', requireSession, async (c) => {
  const body = await readJson<Record<string, unknown>>(c, ['deviceId', 'deviceToken'])
  if (body instanceof Response) return body
  const { deviceId, deviceToken } = body
  if (typeof deviceId !== 'string' || typeof deviceToken !== 'string') {
    return apiError(c, 400, 'invalid_body', 'deviceId and deviceToken are required.')
  }
  // The token proves the phone is the caller's: an id alone would let anyone divert its alerts.
  if (!(await findDevice(c.env.DB, deviceId, await hashToken(deviceToken)))) return apiError(c, 404, 'not_found', 'Not found.')

  await linkSessionDevice(c.env.DB, c.var.sessionHash, c.var.account.id, deviceId)
  return c.body(null, 204)
})
