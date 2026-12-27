// @vitest-environment node
import { fromBase64Url, isSealed, toBase64Url } from '@tabs-meds/shared'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  contexts,
  deriveFromPassword,
  deriveFromRecovery,
  epochOf,
  fingerprint,
  linkKey,
  newIdentity,
  newSecret,
  open,
  OpenError,
  safetyCode,
  seal,
} from './index'

// Node's own crypto works out the expected values, apart from the code under test. This file runs
// in Node, but the app's types rightly leave Node's globals out.
interface Hash {
  update(data: Uint8Array): Hash
  digest(): Uint8Array
}
interface NodeCrypto {
  pbkdf2Sync(password: string, salt: string, iterations: number, bytes: number, hash: string): Uint8Array
  hkdfSync(hash: string, secret: string | Uint8Array, salt: string, info: string, bytes: number): ArrayBuffer
  createHash(hash: string): Hash
}
declare const process: { getBuiltinModule(id: 'node:crypto'): NodeCrypto }
const node = process.getBuiltinModule('node:crypto')

const hkdf = (secret: string | Uint8Array, salt: string, info: string) => new Uint8Array(node.hkdfSync('sha256', secret, salt, info, 32))
const halves = (master: Uint8Array) => ({
  authKey: toBase64Url(hkdf(master, '', 'tabs/1/auth')),
  wrapKey: toBase64Url(hkdf(master, '', 'tabs/1/wrap')),
})

describe('deriveFromPassword', () => {
  // The real 600,000 iterations are slow: two derivations here and one in Node are all this file makes.
  const password = 'correct horse \u00e9' // é as one character
  let ana: Awaited<ReturnType<typeof deriveFromPassword>>
  let ben: typeof ana
  beforeAll(async () => {
    ana = await deriveFromPassword('ana.reyes', password)
    ben = await deriveFromPassword('Ben', password.normalize('NFD'))
  }, 30_000)

  it('is PBKDF2 then HKDF, exactly as the contract says, with the username lowercase and é typed either way', () => {
    expect(ben).toEqual(halves(node.pbkdf2Sync(password, 'tabs/1/salt/ben', 600_000, 32, 'sha256')))
  }, 30_000)

  it('gives another username other keys, and never the same key twice', () => {
    expect(new Set([ana.authKey, ana.wrapKey, ben.authKey, ben.wrapKey]).size).toBe(4)
  })
})

describe('deriveFromRecovery', () => {
  const code = 'K7QXM-2RT9V-HN4WC-8YBDE-01PGJ'

  it('is HKDF of the 25 characters, exactly as the contract says', async () => {
    const master = hkdf(code.replace(/-/g, ''), 'tabs/1/salt/ana.reyes', 'tabs/1/recovery')
    expect(await deriveFromRecovery('ana.reyes', code)).toEqual(halves(master))
  })

  it('takes the code as typed, and depends on the username', async () => {
    const keys = await deriveFromRecovery('ana', code)
    expect(await deriveFromRecovery('ana', 'k7qxm 2rt9v hn4wc 8ybde oipgj')).toEqual(keys)
    expect((await deriveFromRecovery('ben', code)).authKey).not.toBe(keys.authKey)
    expect(keys.authKey).not.toBe(keys.wrapKey)
  })

  it('refuses a malformed code without repeating it', async () => {
    const error = await deriveFromRecovery('ana', 'SECRET').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(Error)
    expect(String(error)).not.toContain('SECRET')
  })
})

describe('seal and open', () => {
  const key = newSecret()
  const context = contexts.piece('account-ana', 'meds', 3)

  it.each(['', 'Biogesic 500 mg', '\uFEFFñ 💊 é'])('gives back %j', async (text) => {
    const sealed = await seal(key, context, text, 2)
    expect(isSealed(sealed, 1000)).toBe(true)
    expect(epochOf(sealed)).toBe(2)
    expect(await open(key, context, sealed)).toBe(text)
  })

  it('uses epoch 0 unless told, and seals the same text differently each time', async () => {
    const [a, b] = await Promise.all([seal(key, context, 'x'), seal(key, context, 'x')])
    expect(epochOf(a)).toBe(0)
    expect(a.split('.')[2]).not.toBe(b.split('.')[2])
    expect(a.split('.')[3]).not.toBe(b.split('.')[3])
  })

  it('opens a large piece', async () => {
    const text = 'a'.repeat(150_000)
    expect(await open(key, context, await seal(key, context, text))).toBe(text)
  })

  it('fails with a wrong key, another context, another version or a changed epoch', async () => {
    const sealed = await seal(key, context, 'x', 2)
    await expect(open(newSecret(), context, sealed)).rejects.toThrow(OpenError)
    await expect(open('AAAA', context, sealed)).rejects.toThrow(OpenError)
    await expect(open(key, contexts.piece('account-ben', 'meds', 3), sealed)).rejects.toThrow(OpenError)
    await expect(open(key, contexts.piece('account-ana', 'meds', 4), sealed)).rejects.toThrow(OpenError)
    await expect(open(key, context, sealed.replace('1.2.', '1.3.'))).rejects.toThrow(OpenError)
  })

  it.each([
    ['IV', 2, 0],
    ['ciphertext', 3, 0],
    ['tag', 3, -1],
  ])('fails with one flipped bit in the %s', async (_, part, at) => {
    const parts = (await seal(key, context, 'some text')).split('.')
    const bytes = fromBase64Url(parts[part])
    bytes[at < 0 ? bytes.length + at : at] ^= 1
    parts[part] = toBase64Url(bytes)
    await expect(open(key, context, parts.join('.'))).rejects.toThrow(OpenError)
  })

  it('refuses another version of the format, missing or extra parts, and a malformed epoch', async () => {
    const sealed = await seal(key, context, 'x')
    const [, , iv, text] = sealed.split('.')
    const wrong = [
      '', 'x', `2.0.${iv}.${text}`, `1.0.${iv}`, `${sealed}.x`, `1.00.${iv}.${text}`,
      `1.-1.${iv}.${text}`, `1.0.AAAA.${text}`, `1.0.${iv}.AAAA`,
    ]
    for (const value of wrong) {
      await expect(open(key, context, value)).rejects.toThrow(OpenError)
      expect(() => epochOf(value)).toThrow(OpenError)
    }
  })

  it('will not seal with a key that is not 32 bytes', async () => {
    await expect(seal(toBase64Url(new Uint8Array(16)), context, 'x')).rejects.toThrow()
  })
})

describe('identities', () => {
  it('has a raw public point, and both sides get the same link key', async () => {
    const [ana, ben, eve] = await Promise.all([newIdentity(), newIdentity(), newIdentity()])
    expect(fromBase64Url(ana.publicKey)).toHaveLength(65)
    const key = await linkKey(ana.privateKey, ben.publicKey)
    expect(fromBase64Url(key)).toHaveLength(32)
    expect(await linkKey(ben.privateKey, ana.publicKey)).toBe(key)
    expect(await linkKey(eve.privateKey, ana.publicKey)).not.toBe(key)
  })

  it('makes the link key with HKDF, exactly as the contract says', async () => {
    const [ana, ben] = await Promise.all([newIdentity(), newIdentity()])
    const curve = { name: 'ECDH', namedCurve: 'P-256' }
    const mine = await crypto.subtle.importKey('pkcs8', fromBase64Url(ana.privateKey), curve, false, ['deriveBits'])
    const theirs = await crypto.subtle.importKey('raw', fromBase64Url(ben.publicKey), curve, false, [])
    const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs }, mine, 256))
    expect(await linkKey(ana.privateKey, ben.publicKey)).toBe(toBase64Url(hkdf(shared, '', 'tabs/1/link')))
  })

  it('refuses a public key that is not a point on the curve', async () => {
    const { privateKey, publicKey } = await newIdentity()
    const off = fromBase64Url(publicKey)
    off[64] ^= 1
    await expect(linkKey(privateKey, toBase64Url(off))).rejects.toThrow()
    await expect(linkKey(privateKey, 'AAAA')).rejects.toThrow()
  })

  it('has a fingerprint: the SHA-256 of the raw key', async () => {
    const { publicKey } = await newIdentity()
    const expected = node.createHash('sha256').update(fromBase64Url(publicKey)).digest()
    expect(await fingerprint(publicKey)).toBe(toBase64Url(expected))
  })
})

describe('safetyCode', () => {
  it('is 6 groups of 5 digits from the two keys in byte order, the same both ways round', async () => {
    const low = new Uint8Array(65).fill(4)
    const high = new Uint8Array(65).fill(4)
    high[64] = 200
    const hash = node.createHash('sha256').update(low).update(high).digest()
    const expected = [0, 1, 2, 3, 4, 5].map((group) => {
      const hex = Array.from(hash.slice(group * 5, group * 5 + 5), (b) => b.toString(16).padStart(2, '0')).join('')
      return (BigInt(`0x${hex}`) % 100_000n).toString().padStart(5, '0')
    })
    expect(await safetyCode(toBase64Url(low), toBase64Url(high))).toBe(expected.join(' '))
    expect(await safetyCode(toBase64Url(high), toBase64Url(low))).toBe(expected.join(' '))
  })

  it('is another code for another person, and refuses what is not a key', async () => {
    const [ana, ben, eve] = await Promise.all([newIdentity(), newIdentity(), newIdentity()])
    const code = await safetyCode(ana.publicKey, ben.publicKey)
    expect(code).toMatch(/^\d{5}( \d{5}){5}$/)
    expect(await safetyCode(ana.publicKey, eve.publicKey)).not.toBe(code)
    await expect(safetyCode(ana.publicKey, 'AAAA')).rejects.toThrow()
  })
})
