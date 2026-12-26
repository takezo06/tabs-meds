import type {
  AcceptLinkRequest,
  CreateAccountRequest,
  CreateLinkRequest,
  LinkView,
  PersonPiecesResponse,
  PullResponse,
  PutAlertsRequest,
  PutPiecesRequest,
  PutPiecesResponse,
  RecoverRequest,
  RemoveCaretakerRequest,
  SearchResponse,
  SessionDeviceRequest,
  SessionResponse,
  SetPasswordRequest,
  SetRecoveryRequest,
  SignInRequest,
  TakeAlertsResponse,
  Vault,
} from '@tabs-meds/shared'
import { globalFetch, request, type ApiResult, type FetchFn } from '../sync/api'

// The client for the account routes (backend/src/routes/{accounts,sync,links,people,alerts}.ts), on
// the same request as the reminders' client: every call resolves to an ApiResult and never throws,
// and nothing here logs. `status` and `code` on a failure tell the cases apart.

type Result<T> = Promise<ApiResult<T>>
const id = encodeURIComponent

export const createAccount = (body: CreateAccountRequest, f: FetchFn = globalFetch): Result<SessionResponse> =>
  request(f, 'POST', '/v1/accounts', { body, parse: true })
export const signIn = (body: SignInRequest, f: FetchFn = globalFetch): Result<SessionResponse> =>
  request(f, 'POST', '/v1/sessions', { body, parse: true })
export const recover = (body: RecoverRequest, f: FetchFn = globalFetch): Result<SessionResponse> =>
  request(f, 'POST', '/v1/recovery', { body, parse: true })
export const getVault = (token: string, f: FetchFn = globalFetch): Result<Vault> =>
  request(f, 'GET', '/v1/account', { token, parse: true })
export const setPassword = (token: string, body: SetPasswordRequest, f: FetchFn = globalFetch): Result<null> =>
  request(f, 'PUT', '/v1/account/password', { token, body, parse: false })
export const setRecovery = (token: string, body: SetRecoveryRequest, f: FetchFn = globalFetch): Result<null> =>
  request(f, 'PUT', '/v1/account/recovery', { token, body, parse: false })
export const endSession = (token: string, f: FetchFn = globalFetch): Result<null> =>
  request(f, 'DELETE', '/v1/session', { token, parse: false })
export const deleteAccount = (token: string, f: FetchFn = globalFetch): Result<null> =>
  request(f, 'DELETE', '/v1/account', { token, parse: false })

export const pull = (token: string, cursor: string, f: FetchFn = globalFetch): Result<PullResponse> =>
  request(f, 'GET', `/v1/sync?cursor=${id(cursor)}`, { token, parse: true })
export const putPieces = (token: string, body: PutPiecesRequest, f: FetchFn = globalFetch): Result<PutPiecesResponse> =>
  request(f, 'PUT', '/v1/sync/pieces', { token, body, parse: true })

export const searchPerson = (token: string, username: string, f: FetchFn = globalFetch): Result<SearchResponse> =>
  request(f, 'GET', `/v1/people/search?username=${id(username)}`, { token, parse: true })
export const listLinks = (token: string, f: FetchFn = globalFetch): Result<{ links: LinkView[] }> =>
  request(f, 'GET', '/v1/links', { token, parse: true })
export const createLink = (token: string, body: CreateLinkRequest, f: FetchFn = globalFetch): Result<LinkView> =>
  request(f, 'POST', '/v1/links', { token, body, parse: true })
export const acceptLink = (token: string, linkId: string, body: AcceptLinkRequest, f: FetchFn = globalFetch): Result<LinkView> =>
  request(f, 'POST', `/v1/links/${id(linkId)}/accept`, { token, body, parse: true })
export const setLinkAlerts = (token: string, linkId: string, alerts: boolean, f: FetchFn = globalFetch): Result<null> =>
  request(f, 'PUT', `/v1/links/${id(linkId)}/alerts`, { token, body: { alerts }, parse: false })
export const removeCaretaker = (token: string, linkId: string, body: RemoveCaretakerRequest, f: FetchFn = globalFetch): Result<null> =>
  request(f, 'POST', `/v1/links/${id(linkId)}/remove`, { token, body, parse: false })
export const deleteLink = (token: string, linkId: string, f: FetchFn = globalFetch): Result<null> =>
  request(f, 'DELETE', `/v1/links/${id(linkId)}`, { token, parse: false })

/** `from` and `to` are UTC dates, both included, at most ACCOUNT_LIMITS.maxDaysPerRead of them. */
export const personPieces = (
  token: string,
  linkId: string,
  { from, to, meds }: { from: string; to: string; meds: boolean },
  f: FetchFn = globalFetch,
): Result<PersonPiecesResponse> =>
  request(f, 'GET', `/v1/people/${id(linkId)}/pieces?from=${id(from)}&to=${id(to)}${meds ? '&meds=1' : ''}`, { token, parse: true })

export const putAlerts = (token: string, body: PutAlertsRequest, f: FetchFn = globalFetch): Result<null> =>
  request(f, 'PUT', '/v1/alerts', { token, body, parse: false })
export const putSessionDevice = (token: string, body: SessionDeviceRequest, f: FetchFn = globalFetch): Result<null> =>
  request(f, 'PUT', '/v1/session/device', { token, body, parse: false })
export const takeAlerts = (token: string, f: FetchFn = globalFetch): Result<TakeAlertsResponse> =>
  request(f, 'POST', '/v1/alerts/inbox/take', { token, parse: true })
