import type { PushSubscriptionJSON } from '@tabs-meds/shared'

/** A push subscription as the server takes it, or null when a part is missing. */
export function subscriptionJson(subscription: Pick<PushSubscription, 'toJSON'>): PushSubscriptionJSON | null {
  const json = subscription.toJSON()
  const endpoint = json.endpoint
  const p256dh = json.keys?.p256dh
  const auth = json.keys?.auth
  if (!endpoint || !p256dh || !auth) return null
  return { endpoint, keys: { p256dh, auth } }
}
