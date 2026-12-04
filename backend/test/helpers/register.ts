import { SELF } from 'cloudflare:test'
import type { RegisterResponse } from '@tabs-meds/shared'

/**
 * A random address in 2001:db8::/32 (the documentation range). Registration is rate limited per
 * `CF-Connecting-IP`, so every registration a test makes sends its own address and cannot be
 * limited by another test's.
 */
export function uniqueIp(): string {
  const groups = Array.from(crypto.getRandomValues(new Uint16Array(6)), (n) => n.toString(16))
  return ['2001', 'db8', ...groups].join(':')
}

/** Registers a phone through the real route. Overrides may set `endpoint` and `timeZone`. */
export async function register(
  overrides: { endpoint?: string; timeZone?: string } = {},
): Promise<{ deviceId: string; token: string; endpoint: string }> {
  const endpoint = overrides.endpoint ?? `https://fcm.googleapis.com/fcm/send/${crypto.randomUUID()}`
  const res = await SELF.fetch('https://api.test/v1/devices', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'CF-Connecting-IP': uniqueIp() },
    body: JSON.stringify({
      subscription: { endpoint, keys: { p256dh: 'P', auth: 'A' } },
      timeZone: overrides.timeZone ?? 'Asia/Manila',
    }),
  })
  if (res.status !== 201) throw new Error(`register() expected 201, got ${res.status}`)
  const { deviceId, token } = (await res.json()) as RegisterResponse
  return { deviceId, token, endpoint }
}
