import { fromBase64Url, isSealed, toBase64Url, type Sealed } from '@tabs-meds/shared'
import { normalizeRecoveryCode } from './recoveryCode'

// All the encryption for accounts (plans/accounts/contract.md, section 2), on WebCrypto only.
// Keys and secrets travel as base64url. Changing an iteration count, salt, info or context here
// locks every existing account out of its data.
// No password, code or key is ever kept, logged or put in an error.
// No DOM APIs: the service worker imports this file.

export { contexts } from './contexts'
export { newRecoveryCode, normalizeRecoveryCode } from './recoveryCode'

/** A sealed value that did not open: malformed, damaged, moved from another place, or the wrong key. */
export class OpenError extends Error {
  override name = 'OpenError'
}

const PASSWORD_ITERATIONS = 600_000
const KEY_BYTES = 32
const IV_BYTES = 12
const PUBLIC_KEY_BYTES = 65 // an uncompressed P-256 point

type Bytes = Uint8Array<ArrayBuffer>

const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const

const utf8 = (text: string): Bytes => new TextEncoder().encode(text)
const saltFor = (username: string): Bytes => utf8(`tabs/1/salt/${username.toLowerCase()}`)

async function sha256(bytes: Bytes): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
}

async function hkdf(secret: Bytes, salt: Bytes, info: string): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: utf8(info) }, key, KEY_BYTES * 8)
  return new Uint8Array(bits)
}

const noSalt = new Uint8Array(0)

/** The half the server gets and the half it never sees. Neither can be worked out from the other. */
async function splitMaster(master: Bytes): Promise<{ authKey: string; wrapKey: string }> {
  const [authKey, wrapKey] = await Promise.all([hkdf(master, noSalt, 'tabs/1/auth'), hkdf(master, noSalt, 'tabs/1/wrap')])
  return { authKey: toBase64Url(authKey), wrapKey: toBase64Url(wrapKey) }
}

/** Slow on purpose: the stretching is all that stands between a weak password and someone guessing it. */
export async function deriveFromPassword(username: string, password: string): Promise<{ authKey: string; wrapKey: string }> {
  // NFC: one keyboard types é as one character, another as two, and both must sign in.
  const key = await crypto.subtle.importKey('raw', utf8(password.normalize('NFC')), 'PBKDF2', false, ['deriveBits'])
  const master = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: saltFor(username), iterations: PASSWORD_ITERATIONS },
    key,
    KEY_BYTES * 8,
  )
  return splitMaster(new Uint8Array(master))
}

/** Takes the code as typed. Rejects one that is not well formed. */
export async function deriveFromRecovery(username: string, code: string): Promise<{ authKey: string; wrapKey: string }> {
  const normalized = normalizeRecoveryCode(code)
  if (normalized === null) throw new Error('malformed recovery code')
  // Already 125 random bits, so it needs no slow stretching.
  return splitMaster(await hkdf(utf8(normalized.replace(/-/g, '')), saltFor(username), 'tabs/1/recovery'))
}

/** 32 random bytes: an account key or a data key. */
export function newSecret(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(KEY_BYTES)))
}

/** An ECDH P-256 pair: the raw public point, and the private key as PKCS#8. */
export async function newIdentity(): Promise<{ publicKey: string; privateKey: string }> {
  const pair = await crypto.subtle.generateKey(ECDH, true, ['deriveBits'])
  const [publicKey, privateKey] = await Promise.all([
    crypto.subtle.exportKey('raw', pair.publicKey),
    crypto.subtle.exportKey('pkcs8', pair.privateKey),
  ])
  return { publicKey: toBase64Url(publicKey), privateKey: toBase64Url(privateKey) }
}

async function aesKey(key: string, use: 'encrypt' | 'decrypt'): Promise<CryptoKey> {
  const bytes = fromBase64Url(key)
  // WebCrypto would quietly take a 16-byte key as AES-128.
  if (bytes.length !== KEY_BYTES) throw new Error('bad key length')
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, [use])
}

/** Authenticated but not encrypted: a changed epoch or another context fails to open. */
const boundTo = (epoch: number, context: string): Bytes => utf8(`1.${epoch}.${context}`)

/** `epoch` says which data key this is; leave it out for anything not sealed with a data key. */
export async function seal(key: string, context: string, text: string, epoch = 0): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES))
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: boundTo(epoch, context) },
    await aesKey(key, 'encrypt'),
    utf8(text),
  )
  return `1.${epoch}.${toBase64Url(iv)}.${toBase64Url(ciphertext)}`
}

/** The text that was sealed. Throws OpenError for anything wrong, and never says what. */
export async function open(key: string, context: string, sealed: Sealed): Promise<string> {
  const epoch = epochOf(sealed)
  const [, , iv, ciphertext] = sealed.split('.')
  try {
    const bytes = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64Url(iv), additionalData: boundTo(epoch, context) },
      await aesKey(key, 'decrypt'),
      fromBase64Url(ciphertext),
    )
    // ignoreBOM keeps a leading U+FEFF, so what comes out is exactly what went in.
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    throw new OpenError('could not open')
  }
}

/** Which data key a value says it was sealed with. Throws OpenError when it is not a sealed value. */
export function epochOf(sealed: Sealed): number {
  if (!isSealed(sealed, Infinity)) throw new OpenError('malformed')
  return Number(sealed.split('.')[1])
}

/** The key two people share. Each gets the same one from their own private key and the other's public key. */
export async function linkKey(myPrivateKey: string, theirPublicKey: string): Promise<string> {
  const [mine, theirs] = await Promise.all([
    crypto.subtle.importKey('pkcs8', fromBase64Url(myPrivateKey), ECDH, false, ['deriveBits']),
    crypto.subtle.importKey('raw', fromBase64Url(theirPublicKey), ECDH, false, []),
  ])
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs }, mine, 256)
  return toBase64Url(await hkdf(new Uint8Array(shared), noSalt, 'tabs/1/link'))
}

/** Carried by a personal link, to check the key the server gives. */
export async function fingerprint(publicKey: string): Promise<string> {
  return toBase64Url(await sha256(fromBase64Url(publicKey)))
}

/** 30 digits two people can read to each other: the same on both phones only when both have the same two keys. */
export async function safetyCode(a: string, b: string): Promise<string> {
  const keys = [fromBase64Url(a), fromBase64Url(b)]
  if (keys.some((key) => key.length !== PUBLIC_KEY_BYTES)) throw new Error('bad public key length')
  const [first, second] = keys.sort(byteOrder)
  const both = new Uint8Array(PUBLIC_KEY_BYTES * 2)
  both.set(first)
  both.set(second, PUBLIC_KEY_BYTES)
  const hash = await sha256(both)
  return Array.from({ length: 6 }, (_, group) => {
    // 40 bits: past what bitwise operators hold, well within a safe integer.
    const value = hash.subarray(group * 5, group * 5 + 5).reduce((sum, byte) => sum * 256 + byte, 0)
    return String(value % 100_000).padStart(5, '0')
  }).join(' ')
}

function byteOrder(a: Bytes, b: Bytes): number {
  const at = a.findIndex((byte, i) => byte !== b[i])
  return at === -1 ? 0 : a[at] - b[at]
}
