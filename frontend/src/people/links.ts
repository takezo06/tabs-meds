import type { LinkView, SearchResponse } from '@tabs-meds/shared'

// Stub: order 6 (plans/accounts/orders/6-people-ui.md).
export type LinkFailure = 'notFound' | 'already' | 'limit' | 'keyMismatch' | 'offline' | 'busy' | 'failed'
export type LinkOutcome = { ok: true } | { ok: false; reason: LinkFailure }

export function refreshLinks(): Promise<void> {
  throw new Error('stub')
}
export function useLinks(): LinkView[] | undefined {
  throw new Error('stub')
}
export function findPerson(
  _username: string,
  _expectedFingerprint?: string,
): Promise<{ ok: true; person: SearchResponse } | { ok: false; reason: LinkFailure }> {
  throw new Error('stub')
}
export function askToCareFor(_person: SearchResponse): Promise<LinkOutcome> {
  throw new Error('stub')
}
export function askToBeMyCaretaker(_person: SearchResponse): Promise<LinkOutcome> {
  throw new Error('stub')
}
export function acceptRequest(_link: LinkView): Promise<LinkOutcome> {
  throw new Error('stub')
}
export function endLink(_link: LinkView): Promise<LinkOutcome> {
  throw new Error('stub')
}
export function setAlerts(_link: LinkView, _on: boolean): Promise<LinkOutcome> {
  throw new Error('stub')
}
