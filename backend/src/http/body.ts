import type { Context } from 'hono'
import { apiError } from './errors'

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** True when `value` has no key outside `allowed`. */
export function hasOnlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(value).every((key) => allowed.includes(key))
}

/**
 * Reads the request body as a JSON object whose top-level keys are all in `allowedKeys`.
 * Returns the 400 `invalid_body` response when the body is not JSON, not an object, or has an
 * unknown key. Callers still validate the values and any nested objects. The 16 KB limit is
 * enforced earlier, by the body-limit middleware in `app.ts`.
 */
export async function readJson<T>(c: Context, allowedKeys: string[]): Promise<T | Response> {
  let body: unknown
  try {
    body = await c.req.json()
  } catch {
    return apiError(c, 400, 'invalid_body', 'The request body must be valid JSON.')
  }
  if (!isRecord(body)) return apiError(c, 400, 'invalid_body', 'The request body must be a JSON object.')
  if (!hasOnlyKeys(body, allowedKeys)) return apiError(c, 400, 'invalid_body', 'The request body has an unknown field.')
  return body as T
}
