import { Hono } from 'hono'
import type { SessionEnv } from '../http/session'

// Stub: order 3 (plans/accounts/orders/3-server-sync-links.md).
export const people = new Hono<SessionEnv>()
