import { isUsername } from '@tabs-meds/shared'
import { navigate, type Route } from '../router'

// Someone who opens a personal link while signed out goes to sign in and comes back to that
// person. The way back travels in the address: the username in the query, the key's fingerprint
// after the "#", which browsers never send to a server.

type Mode = Extract<Route, { name: 'account' }>['mode']

/** The person whose link brought us to the account screens, or null. */
export function personToAdd(): { username: string; fingerprint?: string } | null {
  const username = new URLSearchParams(location.search).get('add')
  if (!isUsername(username)) return null
  const fingerprint = location.hash.slice(1)
  return fingerprint === '' ? { username } : { username, fingerprint }
}

/** Goes to an account screen. From one to another (Create to Sign in), the way back is kept. */
export function openAccount(mode: Mode, person: { username: string; fingerprint?: string } | null = personToAdd()): void {
  navigate({ name: 'account', mode }, person === null ? {} : { search: `?add=${person.username}${hash(person.fingerprint)}` })
}

/** After signing in or up: back to the person whose link it was, else Settings. Back does not return to the form. */
export function leaveAccount(): void {
  const person = personToAdd()
  if (person === null) navigate({ name: 'settings' }, { replace: true })
  else navigate({ name: 'add', username: person.username }, { replace: true, search: hash(person.fingerprint) })
}

const hash = (fingerprint: string | undefined): string => (fingerprint === undefined ? '' : `#${fingerprint}`)
