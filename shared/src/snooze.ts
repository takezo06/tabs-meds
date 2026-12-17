import { LIMITS } from './rules'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A snooze id is a UUID: the client makes it with crypto.randomUUID(), the server refuses anything else. */
export function isSnoozeId(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value)
}

/** The server takes a snooze `fireAt` from 1 minute to 24 hours after `nowMs`, both ends included. */
export function isSnoozeFireAtInRange(fireAt: number, nowMs: number): boolean {
  return fireAt >= nowMs + LIMITS.snoozeMinAheadMs && fireAt <= nowMs + LIMITS.snoozeMaxAheadMs
}
