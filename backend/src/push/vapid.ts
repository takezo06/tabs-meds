import { fromBase64Url, toBase64Url } from '@tabs-meds/shared'

const SUBJECT = 'https://tabsmeds.app'
const JWT_LIFETIME_SECONDS = 12 * 3600

export interface VapidKeys {
  /** base64url, uncompressed P-256 point */
  publicKey: string
  privateKey: CryptoKey
}

/** The VAPID secrets are missing or do not belong together. Its name is safe to log; it never carries key material. */
export class VapidConfigError extends Error {
  override name = 'VapidConfigError'
}

/**
 * Imports the private JWK as a non-extractable ECDSA P-256 signing key, and checks that `publicKeyB64`
 * is the public half of it. A wrong or empty public key would make every push service refuse the pings,
 * and ten refusals in a row delete the phone, so no key pair that does not belong together gets out.
 */
export async function importVapidKeys(publicKeyB64: string, privateJwkJson: string): Promise<VapidKeys> {
  const jwk = JSON.parse(privateJwkJson) as JsonWebKey & { x: string; y: string }
  const privateKey = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  const point = new Uint8Array(65)
  point[0] = 4 // uncompressed
  point.set(fromBase64Url(jwk.x), 1)
  point.set(fromBase64Url(jwk.y), 33)
  if (publicKeyB64 !== toBase64Url(point)) throw new VapidConfigError()
  return { publicKey: publicKeyB64, privateKey }
}

const encoder = new TextEncoder()

function encodeJson(value: unknown): string {
  return toBase64Url(encoder.encode(JSON.stringify(value)))
}

/** ES256 JWT for one push service origin. WebCrypto already returns the raw r||s signature JWS needs. */
export async function createVapidJwt(aud: string, keys: VapidKeys, nowMs: number): Promise<string> {
  const signingInput = `${encodeJson({ typ: 'JWT', alg: 'ES256' })}.${encodeJson({
    aud,
    exp: Math.floor(nowMs / 1000) + JWT_LIFETIME_SECONDS,
    sub: SUBJECT,
  })}`
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    keys.privateKey,
    encoder.encode(signingInput),
  )
  return `${signingInput}.${toBase64Url(signature)}`
}

export function vapidAuthHeader(jwt: string, publicKey: string): string {
  return `vapid t=${jwt}, k=${publicKey}`
}

/** One JWT per audience for a sweep run. Caches the in-flight promise so concurrent callers sign once. */
export class JwtCache {
  private readonly byAudience = new Map<string, Promise<string>>()

  constructor(
    private readonly keys: VapidKeys,
    private readonly nowMs: number,
  ) {}

  get(aud: string): Promise<string> {
    let jwt = this.byAudience.get(aud)
    if (!jwt) {
      jwt = createVapidJwt(aud, this.keys, this.nowMs)
      this.byAudience.set(aud, jwt)
    }
    return jwt
  }
}
