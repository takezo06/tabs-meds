// Stub: order 4 (plans/accounts/orders/4-phone-sync.md).
export type SyncResult = 'ok' | 'none' | 'signedOut' | 'offline' | 'updateNeeded' | 'failed'

export function syncNow(_now: number): Promise<SyncResult> {
  throw new Error('stub')
}
