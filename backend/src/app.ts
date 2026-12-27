import { ACCOUNT_LIMITS, LIMITS } from '@tabs-meds/shared'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { cors } from 'hono/cors'
import type { Env } from './env'
import { apiError } from './http/errors'
import { account, accounts, recovery, session, sessions } from './routes/accounts'
import { alerts, sessionDevice } from './routes/alerts'
import { devices } from './routes/devices'
import { links } from './routes/links'
import { meta } from './routes/meta'
import { people } from './routes/people'
import { sync } from './routes/sync'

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

// The size check runs before any route reads or parses the body. Only the encrypted pieces may be
// large, and removing a caretaker: it carries the keyring, a key longer each time, once per person who stays.
const smallBody = bodyLimit({
  maxSize: LIMITS.maxBodyBytes,
  onError: (c) => apiError(c, 413, 'invalid_body', 'The request body is too large (limit 16 KB).'),
})
const largeBody = bodyLimit({
  maxSize: ACCOUNT_LIMITS.maxSyncBodyBytes,
  onError: (c) => apiError(c, 413, 'invalid_body', 'The request body is too large (limit 256 KB).'),
})
const LARGE_PATHS = /^\/v1\/(?:sync\/pieces|links\/[^/]+\/remove)$/
app.use('*', (c, next) => (LARGE_PATHS.test(c.req.path) ? largeBody(c, next) : smallBody(c, next)))

app.get('/v1/health', (c) => c.json({ ok: true }))
app.route('/v1/devices', devices)
app.route('/v1/accounts', accounts)
app.route('/v1/sessions', sessions)
app.route('/v1/recovery', recovery)
app.route('/v1/account', account)
app.route('/v1/session/device', sessionDevice)
app.route('/v1/session', session)
app.route('/v1/sync', sync)
app.route('/v1/links', links)
app.route('/v1/people', people)
app.route('/v1/alerts', alerts)
app.route('/v1', meta)

app.notFound((c) => apiError(c, 404, 'not_found', 'Not found.'))
