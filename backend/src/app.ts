import { LIMITS } from '@tabs-meds/shared'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { cors } from 'hono/cors'
import type { Env } from './env'
import { apiError } from './http/errors'
import { devices } from './routes/devices'
import { meta } from './routes/meta'

export const app = new Hono<{ Bindings: Env }>()

// CORS allows the app origin and nothing else. It runs first so that every response, including
// errors from the middleware below, carries the header.
app.use(
  '*',
  cors({
    origin: (origin, c) => (origin === (c.env as Env).APP_ORIGIN ? origin : null),
    allowMethods: ['GET', 'POST', 'PUT', 'DELETE'],
    allowHeaders: ['Authorization', 'Content-Type'],
    maxAge: 600,
  }),
)

// The size check runs before any route reads or parses the body.
app.use(
  '*',
  bodyLimit({
    maxSize: LIMITS.maxBodyBytes,
    onError: (c) => apiError(c, 413, 'invalid_body', 'The request body is too large (limit 16 KB).'),
  }),
)

app.get('/v1/health', (c) => c.json({ ok: true }))
app.route('/v1/devices', devices)
app.route('/v1', meta)

app.notFound((c) => apiError(c, 404, 'not_found', 'Not found.'))
