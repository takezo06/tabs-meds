import { render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { copy } from '../copy'
import { noteData } from '../push/handlers'
import { navigate, parsePath, pathOf, type Route } from '../router'
import { TabBar } from '../TabBar'
import { seedAccount } from '../test/account'
import { resetDb } from '../test/db'
import { formatAgo } from '../text/ago'
import { leaveAccount, openAccount, personToAdd } from './returnTo'

// What the lead wired into the shell for accounts: routes, tabs, the way back from a personal link,
// and where a notification may lead.

beforeEach(async () => {
  await resetDb()
  vi.stubEnv('VITE_API_BASE', 'https://api.test')
})
afterEach(() => vi.unstubAllEnvs())

const routes: [string, Route][] = [
  ['/people', { name: 'people' }],
  ['/people/abc-1', { name: 'person', linkId: 'abc-1' }],
  ['/add/ana.reyes', { name: 'add', username: 'ana.reyes' }],
  ['/account', { name: 'account', mode: 'create' }],
  ['/account/signin', { name: 'account', mode: 'signin' }],
  ['/account/recover', { name: 'account', mode: 'recover' }],
]

describe('routes', () => {
  it.each(routes)('%s goes there and back', (path, route) => {
    expect(parsePath(path)).toEqual(route)
    expect(pathOf(route)).toBe(path)
  })
  it('reads a username as a person may type it, and refuses what is none', () => {
    expect(parsePath('/add/%40Ana.Reyes')).toEqual({ name: 'add', username: 'ana.reyes' })
    expect(parsePath('/add/no%20spaces')).toEqual({ name: 'today' })
    expect(parsePath('/add')).toEqual({ name: 'today' })
    expect(parsePath('/account/other')).toEqual({ name: 'today' })
  })
  it.each(routes)('%s is Today in a build without a server', (path) => {
    vi.stubEnv('VITE_API_BASE', '')
    expect(parsePath(path)).toEqual({ name: 'today' })
  })
})

describe('the tab bar', () => {
  const names = () => screen.getAllByRole('link').map((link) => link.textContent)
  it('has four tabs, and People before Settings once signed in', async () => {
    render(<TabBar />)
    expect(names()).toEqual([copy.nav.today, copy.nav.meds, copy.nav.history, copy.nav.settings])
    await seedAccount()
    await waitFor(() => expect(names()).toEqual([copy.nav.today, copy.nav.meds, copy.nav.history, copy.nav.people, copy.nav.settings]))
  })
})

describe('the way back from a personal link', () => {
  it('keeps the person and the fingerprint through the account screens', () => {
    openAccount('create', { username: 'ana.reyes', fingerprint: 'fp_1-x' })
    expect(location.pathname + location.search + location.hash).toBe('/account?add=ana.reyes#fp_1-x')
    openAccount('signin')
    expect(location.pathname + location.search + location.hash).toBe('/account/signin?add=ana.reyes#fp_1-x')
    leaveAccount()
    expect(location.pathname + location.search + location.hash).toBe('/add/ana.reyes#fp_1-x')
  })
  it('goes to Settings when there was no link, or the address names nobody', () => {
    openAccount('signin')
    leaveAccount()
    expect(location.pathname).toBe('/settings')
    navigate({ name: 'account', mode: 'signin' }, { search: '?add=not%20a%20name' })
    expect(personToAdd()).toBeNull()
  })
})

describe('noteData', () => {
  it('leads to a person only for a real link id', () => {
    const url = '/people/123e4567-e89b-42d3-a456-426614174000'
    expect(noteData({ doses: [], url }).url).toBe(url)
    expect(noteData({ doses: [], url: '/people/../settings' }).url).toBe('/today')
    expect(noteData({ doses: [], url: 'https://elsewhere.test/people/1' }).url).toBe('/today')
  })
})

describe('formatAgo', () => {
  it.each([
    [-5_000, 'just now'],
    [59_000, 'just now'],
    [5 * 60_000, '5\u00a0min ago'],
    [3_600_000, '1 hour ago'],
    [23 * 3_600_000, '23 hours ago'],
    [2 * 86_400_000, '2 days ago'],
  ])('%i ms reads %s', (ms, text) => {
    expect(formatAgo(1_000_000_000_000, 1_000_000_000_000 + ms)).toBe(text)
  })
})
