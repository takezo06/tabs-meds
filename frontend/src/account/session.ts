import { isUsername, normalizeUsername, type CreateAccountRequest, type SessionResponse } from '@tabs-meds/shared'
import {
  contexts,
  deriveFromPassword,
  deriveFromRecovery,
  linkKey,
  newIdentity,
  newRecoveryCode,
  newSecret,
  normalizeRecoveryCode,
  open,
  seal,
} from '../crypto'
import { getSetting, setSetting } from '../data/settings'
import { db } from '../db/db'
import type { ApiResult } from '../sync/api'
import * as api from './api'
import { newKeyring } from './keyring'
import { clearAccount, getAccount, patchAccount, type AccountRow, type Keyring } from './store'
import { runAccountTick } from './tick'

// Making, opening and leaving an account on this device (plans/accounts/orders/5-account-ui.md).
// The password and the recovery code never leave it: the server gets keys derived from them.
// No DOM APIs beyond guarded ones: the service worker may import this file.

export type AuthFailure = 'taken' | 'wrong' | 'offline' | 'busy' | 'failed'
export type AuthOutcome = { ok: true } | { ok: false; reason: AuthFailure }

/** Everything a new account needs, made on this device and sent by finishSignUp only. */
export interface SignUpDraft {
  username: string
  /** 'K7QXM-2RT9V-…', to show once. */
  code: string
  request: CreateAccountRequest
  /** Opens the vault the server sends back. */
  wrapKey: string
}

export async function prepareSignUp(username: string, password: string): Promise<SignUpDraft> {
  const name = normalizeUsername(username)
  const code = newRecoveryCode()
  const [fromPassword, fromRecovery, identity] = await Promise.all([
    deriveFromPassword(name, password),
    deriveFromRecovery(name, code),
    newIdentity(),
  ])
  const accountKey = newSecret()
  const [wrappedKey, recoveryWrappedKey, sealedPrivateKey, sealedKeyring] = await Promise.all([
    seal(fromPassword.wrapKey, contexts.password(name), accountKey),
    seal(fromRecovery.wrapKey, contexts.recovery(name), accountKey),
    seal(accountKey, contexts.privateKey(name), identity.privateKey),
    seal(accountKey, contexts.keyring(name), JSON.stringify(newKeyring())),
  ])
  return {
    username: name,
    code,
    wrapKey: fromPassword.wrapKey,
    request: {
      username: name,
      authKey: fromPassword.authKey,
      recoveryAuthKey: fromRecovery.authKey,
      publicKey: identity.publicKey,
      wrappedKey,
      recoveryWrappedKey,
      sealedPrivateKey,
      sealedKeyring,
    },
  }
}

export async function finishSignUp(draft: SignUpDraft, now: number): Promise<AuthOutcome> {
  const context = contexts.password(draft.username)
  const created = await api.createAccount(draft.request)
  if (created.ok) return adopt(created.data, draft.wrapKey, context, now)
  if (created.code !== 'username_taken') return failure(created)

  // The answer to an earlier try may have been lost after the account was made: then it is ours.
  const again = await api.signIn({ username: draft.username, authKey: draft.request.authKey })
  if (!again.ok) {
    const failed = failure(again)
    return failed.reason === 'wrong' ? { ok: false, reason: 'taken' } : failed
  }
  // An older account with the same username and password: the code just shown is not its code.
  if (again.data.vault.publicKey !== draft.request.publicKey) {
    await api.endSession(again.data.token)
    return { ok: false, reason: 'taken' }
  }
  return adopt(again.data, draft.wrapKey, context, now)
}

export async function signInWith(username: string, password: string, now: number): Promise<AuthOutcome> {
  const name = normalizeUsername(username)
  if (!isUsername(name)) return { ok: false, reason: 'wrong' }
  const { authKey, wrapKey } = await deriveFromPassword(name, password)
  const result = await api.signIn({ username: name, authKey })
  if (!result.ok) return failure(result)
  return adopt(result.data, wrapKey, contexts.password(name), now)
}

/** `passwordSet: false`: signed in, but the new password did not save; Settings can set it. */
export async function recoverWith(
  username: string,
  code: string,
  newPassword: string,
  now: number,
): Promise<{ ok: true; passwordSet?: false } | { ok: false; reason: AuthFailure }> {
  const name = normalizeUsername(username)
  const normalized = normalizeRecoveryCode(code)
  if (!isUsername(name) || normalized === null) return { ok: false, reason: 'wrong' }
  const { authKey, wrapKey } = await deriveFromRecovery(name, normalized)
  const result = await api.recover({ username: name, recoveryAuthKey: authKey })
  if (!result.ok) return failure(result)
  const adopted = await adopt(result.data, wrapKey, contexts.recovery(name), now)
  if (!adopted.ok) return adopted
  const saved = await changePassword(newPassword).catch(() => ({ ok: false }))
  return saved.ok ? { ok: true } : { ok: true, passwordSet: false }
}

export async function changePassword(newPassword: string): Promise<AuthOutcome> {
  const account = await getAccount()
  if (account === undefined) return { ok: false, reason: 'failed' }
  const { authKey, wrapKey } = await deriveFromPassword(account.username, newPassword)
  const wrappedKey = await seal(wrapKey, contexts.password(account.username), account.accountKey)
  const result = await api.setPassword(account.token, { authKey, wrappedKey })
  return result.ok ? { ok: true } : sessionFailure(result)
}

export async function replaceRecoveryCode(): Promise<{ ok: true; code: string } | { ok: false; reason: AuthFailure }> {
  const account = await getAccount()
  if (account === undefined) return { ok: false, reason: 'failed' }
  const code = newRecoveryCode()
  const { authKey, wrapKey } = await deriveFromRecovery(account.username, code)
  const recoveryWrappedKey = await seal(wrapKey, contexts.recovery(account.username), account.accountKey)
  const result = await api.setRecovery(account.token, { recoveryAuthKey: authKey, recoveryWrappedKey })
  return result.ok ? { ok: true, code } : sessionFailure(result)
}

export async function signOut(): Promise<void> {
  // The token is kept as the account goes, so the server hears of it even if it can't be told now.
  const token = await db.transaction('rw', [db.account, db.syncPieces, db.links, db.contacts, db.settings], async () => {
    const account = await getAccount()
    if (account === undefined) return null
    await setSetting('sessionToEnd', account.token)
    await clearAccount()
    return account.token
  })
  if (token === null) return
  const result = await api.endSession(token)
  // 'gone' and 'rejected': the server does not know the session, so there is nothing left to end.
  const ended = result.ok || result.kind === 'gone' || result.kind === 'rejected'
  if (ended && (await getSetting('sessionToEnd')) === token) await setSetting('sessionToEnd', null)
}

export async function deleteMyAccount(): Promise<AuthOutcome> {
  const account = await getAccount()
  if (account === undefined) return { ok: false, reason: 'failed' }
  const result = await api.deleteAccount(account.token)
  if (!result.ok) return sessionFailure(result)
  await clearAccount()
  return { ok: true }
}

type Failed = Extract<ApiResult<unknown>, { ok: false }>

function failure(result: Failed): { ok: false; reason: AuthFailure } {
  if (result.kind === 'network') return { ok: false, reason: 'offline' }
  if (result.status === 429) return { ok: false, reason: 'busy' }
  if (result.code === 'username_taken') return { ok: false, reason: 'taken' }
  if (result.code === 'wrong_credentials') return { ok: false, reason: 'wrong' }
  return { ok: false, reason: 'failed' }
}

/** A failure of a call made with the session: a 401 means the server has ended it. */
async function sessionFailure(result: Failed): Promise<{ ok: false; reason: AuthFailure }> {
  if (result.status === 401) await patchAccount({ state: 'signedOut' })
  return failure(result)
}

/**
 * Whether the two are halves of one identity. The public key arrives unsealed, and my personal link
 * vouches for it: a server that swapped it could read what others share with me.
 */
async function isPair(privateKey: string, publicKey: string): Promise<boolean> {
  const probe = await newIdentity()
  return (await linkKey(privateKey, probe.publicKey)) === (await linkKey(probe.privateKey, publicKey))
}

/** Opens the vault with `wrapKey` and makes this device signed in to it. */
async function adopt({ token, vault }: SessionResponse, wrapKey: string, context: string, now: number): Promise<AuthOutcome> {
  let row: AccountRow
  try {
    const accountKey = await open(wrapKey, context, vault.wrappedKey)
    const privateKey = await open(accountKey, contexts.privateKey(vault.username), vault.sealedPrivateKey)
    if (!(await isPair(privateKey, vault.publicKey))) return { ok: false, reason: 'failed' }
    const keyring = JSON.parse(await open(accountKey, contexts.keyring(vault.username), vault.sealedKeyring)) as Keyring
    row = {
      key: 'me',
      accountId: vault.accountId,
      username: vault.username,
      token,
      accountKey,
      publicKey: vault.publicKey,
      privateKey,
      keyring,
      keyringVersion: vault.keyringVersion,
      cursor: '',
      lastSyncAt: null,
      state: 'ok',
      deviceLinked: null,
      alertsSent: null,
    }
  } catch {
    return { ok: false, reason: 'failed' }
  }
  await db.transaction('rw', db.account, db.syncPieces, db.links, db.contacts, async () => {
    // Another account's bases would read as deletions; the same account's are still true.
    if ((await getAccount())?.accountId !== row.accountId) await clearAccount()
    await db.account.put(row)
  })
  void runAccountTick(now)
  // Asks the browser not to clear the keys and meds under storage pressure.
  void globalThis.navigator?.storage?.persist?.().catch(() => {})
  return { ok: true }
}
