import type {
  CreateSnoozeRequest,
  PutRulesRequest,
  PutRulesResponse,
  PutSubscriptionRequest,
  RegisterRequest,
  RegisterResponse,
  VapidKeyResponse,
} from '@tabs-meds/shared'
import type { Settings } from '../domain/types'

// The client for the reminders backend (backend/src/app.ts and routes/*.ts are the source of
// truth for URLs, methods, headers and status codes). Every call resolves to an ApiResult and
// never throws. Nothing here logs: the outbox logs result kinds only, never endpoints, tokens or ids.

export type FetchFn = (input: string, init: RequestInit) => Promise<Response>

/**
 * network: fetch threw (or there is no API base); retry: 429/5xx; gone: 401/404 (the server
 * no longer knows this phone or its token); rejected: any other 4xx. `code` is the server's
 * ErrorCode when its answer carried one.
 */
export type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; kind: 'network' | 'retry' | 'gone' | 'rejected'; status?: number; code?: string }

type Device = NonNullable<Settings['device']>

/** A request still unanswered after this long is given up as `network`. */
const REQUEST_TIMEOUT_MS = 30_000

/** The global fetch, looked up at call time. */
export const globalFetch: FetchFn = (input, init) => fetch(input, init)

/** The e2e build's per-test API base (R94): a spec sets it with page.addInitScript. */
const E2E_API_BASE_KEY = 'tabs-e2e-api-base'

/**
 * The backend's base URL from VITE_API_BASE, without a trailing slash. Empty when it is not set
 * (a phase 1 build has no backend): then no request is made. In the e2e build only, a non-empty
 * `tabs-e2e-api-base` in localStorage wins, so a spec can point the app at its own server; where
 * localStorage does not exist or throws (a service worker, blocked storage), it is skipped.
 */
export function apiBase(): string {
  let base: unknown = import.meta.env.VITE_API_BASE
  if (import.meta.env.MODE === 'e2e') {
    try {
      const override = typeof localStorage === 'undefined' ? null : localStorage.getItem(E2E_API_BASE_KEY)
      if (override !== null && override.trim() !== '') base = override
    } catch {
      // No usable localStorage: keep VITE_API_BASE.
    }
  }
  return typeof base === 'string' ? base.trim().replace(/\/+$/, '') : ''
}

export async function getVapidKey(f: FetchFn = globalFetch): Promise<ApiResult<VapidKeyResponse>> {
  return request<VapidKeyResponse>(f, 'GET', '/v1/vapid-public-key', { parse: true })
}

export async function registerDevice(body: RegisterRequest, f: FetchFn = globalFetch): Promise<ApiResult<RegisterResponse>> {
  return request<RegisterResponse>(f, 'POST', '/v1/devices', { body, parse: true })
}

export async function putRules(dev: Device, body: PutRulesRequest, f: FetchFn = globalFetch): Promise<ApiResult<PutRulesResponse>> {
  return request<PutRulesResponse>(f, 'PUT', `${devicePath(dev)}/rules`, { token: dev.token, body, parse: true })
}

export async function putSubscription(dev: Device, body: PutSubscriptionRequest, f: FetchFn = globalFetch): Promise<ApiResult<null>> {
  return request<null>(f, 'PUT', `${devicePath(dev)}/subscription`, { token: dev.token, body, parse: false })
}

export async function createSnooze(dev: Device, body: CreateSnoozeRequest, f: FetchFn = globalFetch): Promise<ApiResult<null>> {
  return request<null>(f, 'POST', `${devicePath(dev)}/snoozes`, { token: dev.token, body, parse: false })
}

export async function deleteSnooze(dev: Device, snoozeId: string, f: FetchFn = globalFetch): Promise<ApiResult<null>> {
  return request<null>(f, 'DELETE', `${devicePath(dev)}/snoozes/${encodeURIComponent(snoozeId)}`, {
    token: dev.token,
    parse: false,
  })
}

const devicePath = (dev: Device) => `/v1/devices/${encodeURIComponent(dev.deviceId)}`

interface RequestOptions {
  /** Sent as `Authorization: Bearer <token>` (backend/src/http/auth.ts). */
  token?: string
  /** Sent as JSON. */
  body?: unknown
  /** Whether a 2xx carries a JSON body to return; otherwise data is null. */
  parse: boolean
}

export async function request<T>(f: FetchFn, method: string, path: string, options: RequestOptions): Promise<ApiResult<T>> {
  const base = apiBase()
  if (base === '') return { ok: false, kind: 'network' }

  const headers: Record<string, string> = {}
  if (options.token !== undefined) headers.Authorization = `Bearer ${options.token}`
  const init: RequestInit = { method, headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(options.body)
  }

  let response: Response
  try {
    response = await f(base + path, init) // also catches a fetch that throws synchronously, and a timeout
  } catch {
    return { ok: false, kind: 'network' }
  }

  const { status } = response
  if (status >= 200 && status < 300) {
    if (!options.parse) return { ok: true, data: null as T }
    try {
      return { ok: true, data: (await response.json()) as T }
    } catch {
      return { ok: false, kind: 'retry', status } // a body the type expects did not come: try again later
    }
  }
  const failure = { status, ...(await errorCode(response)) }
  if (status === 401 || status === 404) return { ok: false, kind: 'gone', ...failure }
  if (status >= 400 && status < 500 && status !== 429) return { ok: false, kind: 'rejected', ...failure }
  return { ok: false, kind: 'retry', ...failure } // 429, 5xx, and anything else unexpected
}

/** The ErrorCode in an error answer (shared ApiError), or nothing when it has none. */
async function errorCode(response: Response): Promise<{ code?: string }> {
  try {
    const code = ((await response.json()) as { error?: { code?: unknown } } | null)?.error?.code
    return typeof code === 'string' ? { code } : {}
  } catch {
    return {}
  }
}
