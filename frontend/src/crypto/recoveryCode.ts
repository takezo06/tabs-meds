// The recovery code: 125 random bits as Crockford base32, which leaves out I, L, O and U because
// they are easily misread. No DOM APIs: the service worker imports this folder.

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const SYMBOLS = 25
const WELL_FORMED = new RegExp(`^[${ALPHABET}]{${SYMBOLS}}$`)

const inGroups = (symbols: string): string => (symbols.match(/.{5}/g) ?? []).join('-')

/** A new code: 5 groups of 5, such as 'K7QXM-2RT9V-HN4WC-8YBDE-3PGJZ'. */
export function newRecoveryCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(SYMBOLS))
  // 256 is a multiple of 32, so the low 5 bits of a random byte favour no symbol.
  return inGroups(Array.from(bytes, (byte) => ALPHABET[byte & 31]).join(''))
}

/** What someone typed or pasted, as the dashed form, or null when it can't be a code. */
export function normalizeRecoveryCode(text: string): string | null {
  const symbols = text
    .replace(/[\s\u2010-\u2015-]/g, '') // phones turn a hyphen into a longer dash
    .toUpperCase()
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
  return WELL_FORMED.test(symbols) ? inGroups(symbols) : null
}
