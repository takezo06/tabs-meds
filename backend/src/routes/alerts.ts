import { Hono } from 'hono'
import type { SessionEnv } from '../http/session'

// Stub: order 7 (plans/accounts/orders/7-alerts.md).
/** Mounted at /v1/alerts. */
export const alerts = new Hono<SessionEnv>()
/** Mounted at /v1/session/device. */
export const sessionDevice = new Hono<SessionEnv>()
