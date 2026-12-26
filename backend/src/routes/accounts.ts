import { Hono } from 'hono'
import type { Env } from '../env'
import type { SessionEnv } from '../http/session'

// Stub: order 2 (plans/accounts/orders/2-server-accounts.md).
export const accounts = new Hono<{ Bindings: Env }>()
export const sessions = new Hono<{ Bindings: Env }>()
export const recovery = new Hono<{ Bindings: Env }>()
export const account = new Hono<SessionEnv>()
export const session = new Hono<SessionEnv>()
