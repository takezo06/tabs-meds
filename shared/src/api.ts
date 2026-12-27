import type { TimeRule } from './rules'

export type ErrorCode =
  | 'invalid_body'
  | 'invalid_rules'
  | 'unauthorized'
  | 'not_found'
  | 'rate_limited'
  | 'username_taken'
  | 'wrong_credentials'
  | 'conflict'
  | 'already_linked'
  | 'limit'
export interface ApiError { error: { code: ErrorCode; message: string } }

export interface PushSubscriptionJSON { endpoint: string; keys: { p256dh: string; auth: string } }

export interface RegisterRequest { subscription: PushSubscriptionJSON; timeZone: string }
export interface RegisterResponse { deviceId: string; token: string }

export interface PutRulesRequest { revision: number; timeZone: string; rules: TimeRule[] }
/** `nextFireAt` is unix ms, or null when nothing is scheduled. */
export interface PutRulesResponse { nextFireAt: number | null }

export interface PutSubscriptionRequest { subscription: PushSubscriptionJSON }

/** `fireAt` is unix ms. */
export interface CreateSnoozeRequest { snoozeId: string; fireAt: number }

export interface VapidKeyResponse { key: string }
