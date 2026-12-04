import type { VapidKeyResponse } from '@tabs-meds/shared'
import { Hono } from 'hono'
import type { Env } from '../env'

export const meta = new Hono<{ Bindings: Env }>()

// Public, no token: the app needs the key before it can subscribe, and so before it can register.
meta.get('/vapid-public-key', (c) => {
  const response: VapidKeyResponse = { key: c.env.VAPID_PUBLIC_KEY }
  return c.json(response)
})
