import type { ApiError, ErrorCode } from '@tabs-meds/shared'
import type { Context } from 'hono'

export function apiError(c: Context, status: 400 | 401 | 404 | 409 | 413 | 429, code: ErrorCode, message: string): Response {
  const body: ApiError = { error: { code, message } }
  return c.json(body, status)
}
