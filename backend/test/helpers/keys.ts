import { toBase64Url } from '../../src/push/base64url'
import { importVapidKeys, JwtCache } from '../../src/push/vapid'

/**
 * Generates a throwaway VAPID key pair for a test. Never use committed key material.
 * - `publicKey`: base64url raw P-256 point (what `VAPID_PUBLIC_KEY` holds)
 * - `privateJwk`: the private key as JWK JSON (what `VAPID_PRIVATE_KEY` holds)
 * - `keys`: the imported `VapidKeys`; `jwts`: a `JwtCache` built with `Date.now()`
 */
export async function testVapid() {
  // The Workers types declare loose WebCrypto return types, hence the casts.
  const pair = (await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
  const publicKey = toBase64Url((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer)
  const privateJwk = JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey))
  const keys = await importVapidKeys(publicKey, privateJwk)
  return { pair, publicKey, privateJwk, keys, jwts: new JwtCache(keys, Date.now()) }
}
