import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  apiBase,
  createSnooze,
  deleteSnooze,
  getVapidKey,
  putRules,
  putSubscription,
  registerDevice,
  type FetchFn,
} from './api'

// The backend (backend/src/app.ts, routes/*.ts) is the source of truth for these URLs,
// methods, headers and status codes.

const BASE = 'https://api.test'
const dev = { deviceId: 'd6f1c0de-0000-4000-8000-000000000001', token: 'tok_SECRET-123', vapidKey: 'vapid' }
const SNOOZE_ID = 'a1b2c3d4-0000-4000-8000-0000000000aa'
const subscription = { endpoint: 'https://push.example/abc', keys: { p256dh: 'p', auth: 'a' } }

interface Call {
  url: string
  method: string | undefined
  headers: Record<string, string>
  body: unknown
}

/** A FetchFn that records each call and answers with `respond()`. */
function recorder(respond: () => Response = () => new Response(null, { status: 204 })) {
  const calls: Call[] = []
  const f: FetchFn = async (input, init) => {
    calls.push({
      url: input,
      method: init.method,
      headers: Object.fromEntries(new Headers(init.headers).entries()),
      body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body,
    })
    return respond()
  }
  return { calls, f }
}

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })

beforeEach(() => {
  vi.stubEnv('VITE_API_BASE', BASE)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('apiBase', () => {
  it('reads VITE_API_BASE without a trailing slash', () => {
    vi.stubEnv('VITE_API_BASE', 'https://api.test/')
    expect(apiBase()).toBe('https://api.test')
    vi.stubEnv('VITE_API_BASE', 'http://localhost:8787')
    expect(apiBase()).toBe('http://localhost:8787')
  })

  it('is empty when VITE_API_BASE is empty, and then no request is made', async () => {
    vi.stubEnv('VITE_API_BASE', '')
    expect(apiBase()).toBe('')
    const { calls, f } = recorder()
    expect(await getVapidKey(f)).toEqual({ ok: false, kind: 'network' })
    expect(await putRules(dev, { revision: 1, timeZone: 'Asia/Manila', rules: [] }, f)).toEqual({ ok: false, kind: 'network' })
    expect(await deleteSnooze(dev, SNOOZE_ID, f)).toEqual({ ok: false, kind: 'network' })
    expect(calls).toHaveLength(0)
  })
})

describe('apiBase: the e2e override (R94)', () => {
  const OVERRIDE = 'tabs-e2e-api-base'

  it('in the e2e build, a non-empty localStorage override wins, without a trailing slash', () => {
    vi.stubEnv('MODE', 'e2e')
    localStorage.setItem(OVERRIDE, 'http://localhost:9999/')
    expect(apiBase()).toBe('http://localhost:9999')
  })

  it('in the e2e build, VITE_API_BASE stays when the override is missing or blank', () => {
    vi.stubEnv('MODE', 'e2e')
    expect(apiBase()).toBe(BASE)
    localStorage.setItem(OVERRIDE, '  ')
    expect(apiBase()).toBe(BASE)
  })

  it('outside the e2e build, the override is ignored', () => {
    vi.stubEnv('MODE', 'production')
    localStorage.setItem(OVERRIDE, 'http://localhost:9999')
    expect(apiBase()).toBe(BASE)
    vi.stubEnv('MODE', 'test')
    expect(apiBase()).toBe(BASE)
  })

  it('in the e2e build, a localStorage that throws or does not exist (a service worker) is skipped', () => {
    vi.stubEnv('MODE', 'e2e')
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })
    expect(apiBase()).toBe(BASE)
    vi.stubGlobal('localStorage', undefined)
    expect(apiBase()).toBe(BASE)
  })
})

describe('requests match the backend', () => {
  it('GET /v1/vapid-public-key, without a token', async () => {
    const { calls, f } = recorder(() => json({ key: 'BKey' }))
    expect(await getVapidKey(f)).toEqual({ ok: true, data: { key: 'BKey' } })
    expect(calls).toEqual([{ url: `${BASE}/v1/vapid-public-key`, method: 'GET', headers: {}, body: undefined }])
  })

  it('POST /v1/devices with a JSON body, without a token', async () => {
    const { calls, f } = recorder(() => json({ deviceId: dev.deviceId, token: dev.token }, 201))
    const body = { subscription, timeZone: 'Asia/Manila' }
    expect(await registerDevice(body, f)).toEqual({ ok: true, data: { deviceId: dev.deviceId, token: dev.token } })
    expect(calls).toEqual([
      { url: `${BASE}/v1/devices`, method: 'POST', headers: { 'content-type': 'application/json' }, body },
    ])
  })

  it('PUT /v1/devices/:id/rules with the bearer token', async () => {
    const { calls, f } = recorder(() => json({ nextFireAt: 123 }))
    const body = { revision: 7, timeZone: 'Asia/Manila', rules: [{ kind: 'daily' as const, times: ['08:00'], startDate: '2026-12-01' }] }
    expect(await putRules(dev, body, f)).toEqual({ ok: true, data: { nextFireAt: 123 } })
    expect(calls).toEqual([
      {
        url: `${BASE}/v1/devices/${dev.deviceId}/rules`,
        method: 'PUT',
        headers: { authorization: `Bearer ${dev.token}`, 'content-type': 'application/json' },
        body,
      },
    ])
  })

  it('PUT /v1/devices/:id/subscription; a 204 gives data null', async () => {
    const { calls, f } = recorder(() => new Response(null, { status: 204 }))
    expect(await putSubscription(dev, { subscription }, f)).toEqual({ ok: true, data: null })
    expect(calls).toEqual([
      {
        url: `${BASE}/v1/devices/${dev.deviceId}/subscription`,
        method: 'PUT',
        headers: { authorization: `Bearer ${dev.token}`, 'content-type': 'application/json' },
        body: { subscription },
      },
    ])
  })

  it('POST /v1/devices/:id/snoozes; a 201 or a 200 with no body gives data null', async () => {
    const body = { snoozeId: SNOOZE_ID, fireAt: 1_800_000_000_000 }
    for (const status of [201, 200]) {
      const { calls, f } = recorder(() => new Response(null, { status }))
      expect(await createSnooze(dev, body, f)).toEqual({ ok: true, data: null })
      expect(calls).toEqual([
        {
          url: `${BASE}/v1/devices/${dev.deviceId}/snoozes`,
          method: 'POST',
          headers: { authorization: `Bearer ${dev.token}`, 'content-type': 'application/json' },
          body,
        },
      ])
    }
  })

  it('DELETE /v1/devices/:id/snoozes/:snoozeId, with no body', async () => {
    const { calls, f } = recorder()
    expect(await deleteSnooze(dev, SNOOZE_ID, f)).toEqual({ ok: true, data: null })
    expect(calls).toEqual([
      {
        url: `${BASE}/v1/devices/${dev.deviceId}/snoozes/${SNOOZE_ID}`,
        method: 'DELETE',
        headers: { authorization: `Bearer ${dev.token}` },
        body: undefined,
      },
    ])
  })
})

describe('results', () => {
  it.each([
    [429, 'retry'],
    [500, 'retry'],
    [503, 'retry'],
    [401, 'gone'],
    [404, 'gone'],
    [400, 'rejected'],
    [409, 'rejected'],
    [413, 'rejected'],
  ] as const)('a %i is %s', async (status, kind) => {
    const { f } = recorder(() => json({ error: { code: 'x', message: 'y' } }, status))
    expect(await deleteSnooze(dev, SNOOZE_ID, f)).toEqual({ ok: false, kind, status, code: 'x' })
    expect(await getVapidKey(f)).toEqual({ ok: false, kind, status, code: 'x' })
  })

  it('an error without a code in it has none', async () => {
    const { f } = recorder(() => new Response('Bad gateway', { status: 502 }))
    expect(await getVapidKey(f)).toStrictEqual({ ok: false, kind: 'retry', status: 502 })
  })

  it('a fetch that rejects is network', async () => {
    const f: FetchFn = () => Promise.reject(new TypeError('Failed to fetch'))
    expect(await putSubscription(dev, { subscription }, f)).toEqual({ ok: false, kind: 'network' })
  })

  it('every request carries a 30 s timeout signal', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    try {
      const signals: unknown[] = []
      const f: FetchFn = async (_, init) => {
        signals.push(init.signal)
        return new Response(null, { status: 204 })
      }
      await getVapidKey(f)
      await registerDevice({ subscription, timeZone: 'Asia/Manila' }, f)
      await putRules(dev, { revision: 1, timeZone: 'Asia/Manila', rules: [] }, f)
      await putSubscription(dev, { subscription }, f)
      await createSnooze(dev, { snoozeId: SNOOZE_ID, fireAt: 1 }, f)
      await deleteSnooze(dev, SNOOZE_ID, f)
      expect(signals).toHaveLength(6)
      for (const signal of signals) expect(signal).toBeInstanceOf(AbortSignal)
      expect(timeout.mock.calls).toEqual(Array.from({ length: 6 }, () => [30_000]))
    } finally {
      timeout.mockRestore() // even when an expectation fails, later tests get the real AbortSignal.timeout
    }
  })

  it.each(['TimeoutError', 'AbortError'])('a fetch aborted with %s is network', async (name) => {
    const f: FetchFn = () => Promise.reject(new DOMException('The operation timed out.', name))
    expect(await deleteSnooze(dev, SNOOZE_ID, f)).toEqual({ ok: false, kind: 'network' })
  })

  it('a fetch that throws synchronously is network', async () => {
    const f: FetchFn = () => {
      throw new TypeError('bad')
    }
    expect(await createSnooze(dev, { snoozeId: SNOOZE_ID, fireAt: 1 }, f)).toEqual({ ok: false, kind: 'network' })
  })

  it('a 2xx whose body does not parse is retry', async () => {
    const { f } = recorder(() => new Response('<html>', { status: 200 }))
    expect(await getVapidKey(f)).toEqual({ ok: false, kind: 'retry', status: 200 })
  })
})
