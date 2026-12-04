// Prints a new VAPID key pair. Run with: npm run vapid -w backend   (or: node scripts/generate-vapid.ts)
//   VAPID_PUBLIC_KEY  goes in wrangler.toml [vars]
//   VAPID_PRIVATE_KEY goes in `wrangler secret put VAPID_PRIVATE_KEY`; never commit it.
// Self-contained on purpose: Node strips the types, so no imports from src/.

function toBase64Url(bytes: ArrayBuffer): string {
  let binary = ''
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

// The Workers types declare loose WebCrypto return types, hence the casts.
const pair = (await crypto.subtle.generateKey(
  { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
const publicKey = toBase64Url((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer)
const privateJwk = (await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey

console.log(`VAPID_PUBLIC_KEY=${publicKey}`)
console.log(`VAPID_PRIVATE_KEY=${JSON.stringify(privateJwk)}`)
