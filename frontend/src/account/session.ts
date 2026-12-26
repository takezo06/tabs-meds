// Stub: order 5 (plans/accounts/orders/5-account-ui.md).
export type AuthFailure = 'taken' | 'wrong' | 'offline' | 'busy' | 'failed'
export type AuthOutcome = { ok: true } | { ok: false; reason: AuthFailure }

/** Everything a new account needs, made on this device and sent by finishSignUp only. */
export interface SignUpDraft {
  username: string
  /** 'K7QXM-2RT9V-…', to show once. */
  code: string
}

export function prepareSignUp(_username: string, _password: string): Promise<SignUpDraft> {
  throw new Error('stub')
}
export function finishSignUp(_draft: SignUpDraft, _now: number): Promise<AuthOutcome> {
  throw new Error('stub')
}
export function signInWith(_username: string, _password: string, _now: number): Promise<AuthOutcome> {
  throw new Error('stub')
}
export function recoverWith(_username: string, _code: string, _newPassword: string, _now: number): Promise<AuthOutcome> {
  throw new Error('stub')
}
export function changePassword(_newPassword: string): Promise<AuthOutcome> {
  throw new Error('stub')
}
export function replaceRecoveryCode(): Promise<{ ok: true; code: string } | { ok: false; reason: AuthFailure }> {
  throw new Error('stub')
}
export function signOut(): Promise<void> {
  throw new Error('stub')
}
export function deleteMyAccount(): Promise<AuthOutcome> {
  throw new Error('stub')
}
