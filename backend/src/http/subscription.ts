import type { PushSubscriptionJSON } from '@tabs-meds/shared'
import { hasOnlyKeys, isRecord } from './body'

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

/**
 * Validates a browser `PushSubscription.toJSON()` value and returns only what the server keeps, or
 * null when it is invalid. Unknown fields are rejected at every level. The one exception is
 * `expirationTime` (null or a number): browsers always include it, so it is accepted and dropped.
 */
export function parseSubscription(value: unknown): PushSubscriptionJSON | null {
  if (!isRecord(value) || !hasOnlyKeys(value, ['endpoint', 'keys', 'expirationTime'])) return null
  const { endpoint, keys, expirationTime } = value
  if (expirationTime !== undefined && expirationTime !== null && typeof expirationTime !== 'number') return null
  if (!isNonEmptyString(endpoint) || !isHttpsUrl(endpoint)) return null
  if (!isRecord(keys) || !hasOnlyKeys(keys, ['p256dh', 'auth'])) return null
  const { p256dh, auth } = keys
  if (!isNonEmptyString(p256dh) || !isNonEmptyString(auth)) return null
  return { endpoint, keys: { p256dh, auth } }
}
