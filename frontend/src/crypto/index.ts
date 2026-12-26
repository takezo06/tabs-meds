import type { Sealed } from '@tabs-meds/shared'

// Stub: order 1 (plans/accounts/orders/1-encryption.md).
export { contexts } from './contexts'

export class OpenError extends Error {
  override name = 'OpenError'
}
export function deriveFromPassword(_username: string, _password: string): Promise<{ authKey: string; wrapKey: string }> {
  throw new Error('stub')
}
export function newRecoveryCode(): string {
  throw new Error('stub')
}
export function normalizeRecoveryCode(_text: string): string | null {
  throw new Error('stub')
}
export function deriveFromRecovery(_username: string, _code: string): Promise<{ authKey: string; wrapKey: string }> {
  throw new Error('stub')
}
export function newSecret(): string {
  throw new Error('stub')
}
export function newIdentity(): Promise<{ publicKey: string; privateKey: string }> {
  throw new Error('stub')
}
export function seal(_key: string, _context: string, _text: string, _epoch?: number): Promise<Sealed> {
  throw new Error('stub')
}
export function open(_key: string, _context: string, _sealed: Sealed): Promise<string> {
  throw new Error('stub')
}
export function epochOf(_sealed: Sealed): number {
  throw new Error('stub')
}
export function linkKey(_myPrivateKey: string, _theirPublicKey: string): Promise<string> {
  throw new Error('stub')
}
export function fingerprint(_publicKey: string): Promise<string> {
  throw new Error('stub')
}
export function safetyCode(_a: string, _b: string): Promise<string> {
  throw new Error('stub')
}
