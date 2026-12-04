import { vapidAuthHeader, type JwtCache } from './vapid'

export type PingResult = 'ok' | 'gone' | 'retry'
export type FetchFn = (input: string, init: RequestInit) => Promise<Response>

/**
 * Sends one content-free web push ping (no body) to a subscription endpoint.
 *
 * - 2xx is `ok`; 404 and 410 mean the subscription is gone; anything else, including a network
 *   error or an unparseable endpoint, is `retry`.
 * - Never logs: the endpoint and status are not allowed in logs.
 */
export async function sendPing(
  endpoint: string,
  jwts: JwtCache,
  publicKey: string,
  fetchFn: FetchFn = fetch,
): Promise<PingResult> {
  try {
    const jwt = await jwts.get(new URL(endpoint).origin)
    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        TTL: '3600',
        Urgency: 'high',
        Authorization: vapidAuthHeader(jwt, publicKey),
      },
    })
    // Free the connection: only the status matters.
    await res.body?.cancel().catch(() => {})
    if (res.status >= 200 && res.status < 300) return 'ok'
    if (res.status === 404 || res.status === 410) return 'gone'
    return 'retry'
  } catch {
    return 'retry'
  }
}
