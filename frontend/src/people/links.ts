import { errorKind, isUsername, normalizeUsername, type LinkRole, type LinkView, type SearchResponse } from '@tabs-meds/shared'
import { useLiveQuery } from 'dexie-react-hooks'
import { acceptLink, createLink, deleteLink, listLinks, removeCaretaker, searchPerson, setLinkAlerts } from '../account/api'
import { grantFor, nextKeyring, refreshKeyring } from '../account/keyring'
import { getAccount, patchAccount, type AccountRow, type ContactRow } from '../account/store'
import { contexts, fingerprint, seal } from '../crypto'
import { db } from '../db/db'
import type { ApiResult } from '../sync/api'

// My caretakers and the people I care for. The server's list is kept in db.links; the first key
// seen for each person is pinned in db.contacts, and a key is only ever sealed to the pinned one.
// No DOM APIs outside the hooks: the service worker imports this file.

export type LinkFailure = 'notFound' | 'already' | 'limit' | 'keyMismatch' | 'offline' | 'busy' | 'failed'
export type LinkOutcome = { ok: true } | { ok: false; reason: LinkFailure }

const OK: LinkOutcome = { ok: true }
const no = (reason: LinkFailure): { ok: false; reason: LinkFailure } => ({ ok: false, reason })

type Failed = Extract<ApiResult<unknown>, { ok: false }>

function reasonOf({ kind, status, code }: Failed): LinkFailure {
  if (kind === 'network') return 'offline'
  if (status === 429) return 'busy'
  if (code === 'already_linked') return 'already'
  if (code === 'limit') return 'limit'
  if (status === 404) return 'notFound'
  return 'failed'
}

/** A crypto or storage error reads as "that didn't work"; only its kind is logged. */
async function outcome(run: () => Promise<LinkOutcome>): Promise<LinkOutcome> {
  try {
    return await run()
  } catch (error) {
    console.error('Link change failed:', errorKind(error))
    return no('failed')
  }
}

/** Whether the server gives another key for this person than the one first seen: nothing is sealed to it or read with it. */
export const isUntrusted = (link: { publicKey: string }, contact: ContactRow | undefined): boolean =>
  contact !== undefined && contact.publicKey !== link.publicKey

async function pin(accountId: string, publicKey: string): Promise<void> {
  if ((await db.contacts.get(accountId)) === undefined) await db.contacts.put({ accountId, publicKey })
}

/** Keeps the link the server made, and the key that was checked for it, not the one that came back. */
async function keep(link: LinkView, checked: { accountId: string; publicKey: string }): Promise<LinkOutcome> {
  await db.transaction('rw', db.links, db.contacts, async () => {
    await pin(checked.accountId, checked.publicKey)
    await db.links.put(link)
  })
  return link.accountId === checked.accountId && link.publicKey === checked.publicKey ? OK : no('keyMismatch')
}

export async function refreshLinks(): Promise<void> {
  const account = await getAccount()
  if (account === undefined) return
  const result = await listLinks(account.token)
  if (!result.ok) return // the last list stays; a session the server ended is the sync's to notice
  await db.transaction('rw', db.account, db.links, db.contacts, async () => {
    if ((await getAccount())?.accountId !== account.accountId) return // signed out meanwhile
    for (const link of result.data.links) await pin(link.accountId, link.publicKey)
    await db.links.clear()
    await db.links.bulkPut(result.data.links)
  })
}

export function useLinks(): LinkView[] | undefined {
  return useLiveQuery(async () => (await db.links.toArray()).sort((a, b) => a.createdAt - b.createdAt))
}

/** What I keep about each person, by account id. */
export function useContacts(): Map<string, ContactRow> | undefined {
  return useLiveQuery(async () => new Map((await db.contacts.toArray()).map((contact) => [contact.accountId, contact])))
}

/** My own name for someone, kept on this device only. Empty goes back to their username. */
export async function setNickname(accountId: string, nickname: string): Promise<void> {
  await db.contacts.update(accountId, { nickname: nickname.trim() === '' ? undefined : nickname.trim() })
}

export async function findPerson(
  username: string,
  expectedFingerprint?: string,
): Promise<{ ok: true; person: SearchResponse } | { ok: false; reason: LinkFailure }> {
  const name = normalizeUsername(username)
  if (!isUsername(name)) return no('notFound')
  try {
    const account = await getAccount()
    if (account === undefined) return no('failed')
    const result = await searchPerson(account.token, name)
    if (!result.ok) return no(reasonOf(result))
    const person = result.data
    if (expectedFingerprint !== undefined && expectedFingerprint !== (await fingerprint(person.publicKey))) return no('keyMismatch')
    if (isUntrusted(person, await db.contacts.get(person.accountId))) return no('keyMismatch')
    return { ok: true, person }
  } catch (error) {
    console.error('Search failed:', errorKind(error))
    return no('failed')
  }
}

const requestFromThem = async (accountId: string, role: LinkRole): Promise<boolean> =>
  (await db.links.toArray()).some(
    (link) => link.accountId === accountId && link.role === role && link.status === 'pending' && link.startedBy === 'them',
  )

/** My keyring, sealed to their key. */
const grantTo = (account: AccountRow, person: { accountId: string; publicKey: string }) =>
  grantFor(account, { accountId: person.accountId, publicKey: person.publicKey })

function ask(person: SearchResponse, role: LinkRole): Promise<LinkOutcome> {
  return outcome(async () => {
    for (let attempt = 0; ; attempt++) {
      const account = await getAccount()
      if (account === undefined) return no('failed')
      if (isUntrusted(person, await db.contacts.get(person.accountId))) return no('keyMismatch')
      const grant =
        role === 'caretaker' ? { sealedKeyring: await grantTo(account, person), keyringVersion: account.keyringVersion } : {}
      const result = await createLink(account.token, { username: person.username, role, ...grant })
      if (result.ok) return await keep(result.data, person)
      if (result.code === 'conflict' && attempt === 0) {
        await refreshKeyring()
        continue
      }
      if (result.code !== 'already_linked') return no(reasonOf(result))
      // They asked for the same thing first: their request is what there is to approve.
      await pin(person.accountId, person.publicKey) // the key just checked, before the list brings one
      await refreshLinks()
      return (await requestFromThem(person.accountId, role)) ? OK : no('already')
    }
  })
}

export const askToCareFor = (person: SearchResponse): Promise<LinkOutcome> => ask(person, 'person')
export const askToBeMyCaretaker = (person: SearchResponse): Promise<LinkOutcome> => ask(person, 'caretaker')

export function acceptRequest(link: LinkView): Promise<LinkOutcome> {
  return outcome(async () => {
    for (let attempt = 0; ; attempt++) {
      const account = await getAccount()
      if (account === undefined) return no('failed')
      if (isUntrusted(link, await db.contacts.get(link.accountId))) return no('keyMismatch')
      // They will see my meds only when they are to be my caretaker.
      const grant =
        link.role === 'caretaker' ? { sealedKeyring: await grantTo(account, link), keyringVersion: account.keyringVersion } : {}
      const result = await acceptLink(account.token, link.linkId, grant)
      if (result.ok) return await keep(result.data, link)
      if (result.code === 'conflict' && attempt === 0) {
        await refreshKeyring()
        continue
      }
      if (result.status === 404) await refreshLinks()
      return no(reasonOf(result))
    }
  })
}

/** Cancel, decline, stop caring, or remove a caretaker (which also changes the key). */
export function endLink(link: LinkView): Promise<LinkOutcome> {
  return outcome(async () => {
    if (link.role === 'caretaker' && link.status === 'active') return removeWithNewKey(link)
    const account = await getAccount()
    if (account === undefined) return no('failed')
    const result = await deleteLink(account.token, link.linkId)
    if (!result.ok && result.status !== 404) {
      if (result.code !== 'conflict' || link.role !== 'caretaker') return no(reasonOf(result))
      await refreshLinks() // they became active meanwhile
      return removeWithNewKey(link)
    }
    await db.links.delete(link.linkId)
    return OK
  })
}

async function removeWithNewKey(link: LinkView): Promise<LinkOutcome> {
  for (let attempt = 0; ; attempt++) {
    const account = await getAccount()
    if (account === undefined) return no('failed')
    const keyring = nextKeyring(account.keyring)
    const staying = (await db.links.toArray()).filter(
      (other) =>
        other.role === 'caretaker' && other.linkId !== link.linkId && (other.status === 'active' || other.startedBy === 'me'),
    )
    const grants: { linkId: string; sealedKeyring: string }[] = []
    for (const other of staying) {
      // Never to the key the server lists now: only to the one pinned.
      const contact = await db.contacts.get(other.accountId)
      if (contact !== undefined) grants.push({ linkId: other.linkId, sealedKeyring: await grantFor(account, contact, keyring) })
    }
    const result = await removeCaretaker(account.token, link.linkId, {
      keyringVersion: account.keyringVersion,
      sealedKeyring: await seal(account.accountKey, contexts.keyring(account.username), JSON.stringify(keyring)),
      grants,
    })
    if (result.ok) await patchAccount({ keyring, keyringVersion: account.keyringVersion + 1 })
    else if (result.code === 'conflict' && attempt === 0) {
      await refreshLinks()
      await refreshKeyring()
      continue
    } else if (result.status !== 404) return no(reasonOf(result))
    await db.links.delete(link.linkId)
    return OK
  }
}

export function setAlerts(link: LinkView, on: boolean): Promise<LinkOutcome> {
  return outcome(async () => {
    const account = await getAccount()
    if (account === undefined) return no('failed')
    const result = await setLinkAlerts(account.token, link.linkId, on)
    if (!result.ok) return no(reasonOf(result))
    await db.links.update(link.linkId, { alerts: on })
    return OK
  })
}
