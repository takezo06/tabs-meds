export interface Env {
  DB: D1Database
  REGISTER_LIMITER: RateLimit
  /** Sign-up, sign-in and recovery: per address, and per username. */
  AUTH_LIMITER: RateLimit
  /** Username search and new links: per account. */
  SEARCH_LIMITER: RateLimit
  APP_ORIGIN: string
  /** base64url, uncompressed P-256 point */
  VAPID_PUBLIC_KEY: string
  /** JWK JSON (Wrangler secret) */
  VAPID_PRIVATE_KEY: string
  /** e.g. "40" */
  PUSH_BATCH_SIZE: string
}
