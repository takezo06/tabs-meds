import type { LinkView, Piece, Sealed } from '@tabs-meds/shared'
import type { AccountRow, Keyring } from '../account/store'
import { contexts } from '../crypto/contexts'
import { db } from '../db/db'

// Test helpers for accounts. The fakes stand in for WebCrypto and the keyring, so tests are fast and
// can read what was sealed. In a test file (the import must be inside the factory):
//   vi.mock('../crypto', async () => (await import('../test/account')).fakeCrypto)
//   vi.mock('../account/keyring', async () => (await import('../test/account')).fakeKeyring)

export function makeAccountRow(overrides: Partial<AccountRow> = {}): AccountRow {
  return {
    key: 'me',
    accountId: 'account-ana',
    username: 'ana.reyes',
    token: 'token-ana',
    accountKey: 'key-ana',
    publicKey: 'pub:ana',
    privateKey: 'priv:ana',
    keyring: { v: 1, current: 1, keys: { '1': 'data-1' } },
    keyringVersion: 1,
    cursor: '',
    lastSyncAt: null,
    state: 'ok',
    deviceLinked: null,
    alertsSent: null,
    seen: 0,
    ...overrides,
  }
}

/** Writes a signed-in row. */
export async function seedAccount(overrides: Partial<AccountRow> = {}): Promise<AccountRow> {
  const row = makeAccountRow(overrides)
  await db.account.put(row)
  return row
}

/** An active link to someone I care for, "mom", unless told otherwise. */
export function makeLinkView(overrides: Partial<LinkView> = {}): LinkView {
  return {
    linkId: crypto.randomUUID(),
    role: 'person',
    accountId: 'account-mom',
    username: 'mom',
    publicKey: 'pub:mom',
    status: 'active',
    startedBy: 'me',
    alerts: false,
    createdAt: 0,
    ...overrides,
  }
}

class OpenError extends Error {
  override name = 'OpenError'
}

class MissingKeyError extends Error {
  override name = 'MissingKeyError'
}

let made = 0

const encode = (value: unknown): string => encodeURIComponent(JSON.stringify(value)).replace(/\./g, '%2E')
const decode = (text: string): { key?: unknown; context?: unknown; text?: unknown } => JSON.parse(decodeURIComponent(text))

const epochOf = (sealed: Sealed): number => Number(sealed.split('.')[1])

const seal = async (key: string, context: string, text: string, epoch = 0): Promise<Sealed> =>
  `1.${epoch}.iv${++made}.${encode({ key, context, text })}`

const open = async (key: string, context: string, sealed: Sealed): Promise<string> => {
  let found: ReturnType<typeof decode>
  try {
    found = decode(sealed.split('.')[3])
  } catch {
    throw new OpenError()
  }
  if (found.key !== key || found.context !== context || typeof found.text !== 'string') throw new OpenError()
  return found.text
}

/** The plain text of a value fakeCrypto sealed, whatever its key: for assertions. */
export const textOf = (sealed: Sealed): string => String(decode(sealed.split('.')[3]).text)

export const fakeCrypto = {
  contexts,
  OpenError,
  deriveFromPassword: async (username, password) => ({ authKey: `auth:${username}:${password}`, wrapKey: `wrap:${username}:${password}` }),
  newRecoveryCode: () => 'K7QXM-2RT9V-HN4WC-8YBDE-3PGJZ',
  normalizeRecoveryCode: (text) => {
    const code = text.toUpperCase().replace(/[^0-9A-Z]/g, '')
    return code.length === 25 ? (code.match(/.{5}/g) ?? []).join('-') : null
  },
  deriveFromRecovery: async (username, code) => ({ authKey: `rauth:${username}:${code}`, wrapKey: `rwrap:${username}:${code}` }),
  newSecret: () => `secret-${++made}`,
  newIdentity: async () => ({ publicKey: `pub:${++made}`, privateKey: `priv:${made}` }),
  seal,
  open,
  epochOf,
  // priv:ana with pub:mom gives the same key as priv:mom with pub:ana.
  linkKey: async (mine, theirs) => `link:${[mine.replace('priv:', ''), theirs.replace('pub:', '')].sort().join('+')}`,
  fingerprint: async (publicKey) => `fp-${publicKey.replace('pub:', '')}`,
  safetyCode: async () => '12345 67890 12345 67890 12345 67890',
} satisfies typeof import('../crypto')

export const fakeKeyring = {
  MissingKeyError,
  newKeyring: () => ({ v: 1, current: 1, keys: { '1': `data-${++made}` } }),
  sealPiece: (account, pieceId, version, json) =>
    seal(account.keyring.keys[account.keyring.current], contexts.piece(account.accountId, pieceId, version), json, account.keyring.current),
  openPiece: async (ownerId: string, keyring: Keyring, piece: Piece) => {
    const key = keyring.keys[epochOf(piece.sealed)]
    if (key === undefined) throw new MissingKeyError()
    return open(key, contexts.piece(ownerId, piece.id, piece.version), piece.sealed)
  },
  // Nothing new on the server. Spy on it to play a rotation.
  refreshKeyring: async () => (await db.account.get('me')) ?? null,
  grantFor: async (account, caretaker, keyring = account.keyring) =>
    seal(
      await fakeCrypto.linkKey(account.privateKey, caretaker.publicKey),
      contexts.grant(account.accountId, caretaker.accountId),
      JSON.stringify(keyring),
    ),
  openGrant: async (account, person) =>
    JSON.parse(
      await open(
        await fakeCrypto.linkKey(account.privateKey, person.publicKey),
        contexts.grant(person.accountId, account.accountId),
        person.sealedKeyring,
      ),
    ) as Keyring,
  nextKeyring: (keyring) => ({
    v: 1,
    current: keyring.current + 1,
    keys: { ...keyring.keys, [keyring.current + 1]: `data-${++made}` },
  }),
} satisfies typeof import('../account/keyring')
