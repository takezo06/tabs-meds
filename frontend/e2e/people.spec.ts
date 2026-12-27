import { expect, test, type Page } from '@playwright/test'
import type { LinkView, Piece } from '@tabs-meds/shared'
import { copy } from '../src/copy'
import { contexts, linkKey, newIdentity, newSecret, seal } from '../src/crypto'
import type { Med } from '../src/domain/types'
import { encodePiece } from '../src/sync/pieces'
import { expectNoOverflowAt200, expectScreenDoD, seed } from './helpers'

// People, one person, adding someone and the two sheets, signed in as ana with a mocked server.
// The pieces are sealed with the app's own crypto, so the screens open them for real.
// Saturday, 5 December 2026 at 2:30 PM in Manila.

const NOW = Date.parse('2026-12-05T14:30:00+08:00')
const at = (time: string) => Date.parse(`2026-12-05T${time}:00+08:00`)
const p = copy.people
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type',
}

const MED: Med = {
  id: 'med-1',
  name: 'Metformin',
  amount: 1,
  unit: 'tablet',
  periods: [{ schedule: { kind: 'daily', times: ['08:00', '12:00', '21:00'] }, startDate: '2026-11-01', from: 0 }],
  status: 'active',
  createdAt: Date.parse('2026-11-01T00:00:00+08:00'),
}

/** Signs ana in on this page, linked to mom (cared for) and carlo (caretaker), with a request from ben. */
async function signedIn(page: Page): Promise<void> {
  const [ana, mom, carlo, ben] = await Promise.all([newIdentity(), newIdentity(), newIdentity(), newIdentity()])
  const dataKey = newSecret()
  const keyring = { v: 1, current: 1, keys: { '1': dataKey } }
  const sealedKeyring = await seal(
    await linkKey(mom.privateKey, ana.publicKey),
    contexts.grant('account-mom', 'account-ana'),
    JSON.stringify(keyring),
  )
  const piece = async (id: string, json: string): Promise<Piece> => ({
    id,
    version: 1,
    sealed: await seal(dataKey, contexts.piece('account-mom', id, 1), json, 1),
    updatedAt: NOW,
  })
  const meds = await piece('meds', encodePiece({ v: 1, timeZone: 'Asia/Manila', meds: [MED] }))
  const day = await piece(
    'day-2026-12-05',
    encodePiece({ v: 1, logs: [{ id: 'log-1', medId: 'med-1', slotAt: at('08:00'), action: 'taken', at: at('08:02') }], snoozes: [] }),
  )
  const link = (over: Partial<LinkView> & Pick<LinkView, 'linkId' | 'role' | 'accountId' | 'username' | 'publicKey'>): LinkView => ({
    status: 'active',
    startedBy: 'me',
    alerts: false,
    createdAt: 0,
    ...over,
  })
  const links: LinkView[] = [
    link({ linkId: 'l-mom', role: 'person', accountId: 'account-mom', username: 'mom', publicKey: mom.publicKey, sealedKeyring, lastSyncAt: NOW - 300_000, alerts: true }),
    link({ linkId: 'l-carlo', role: 'caretaker', accountId: 'account-carlo', username: 'carlo_r', publicKey: carlo.publicKey }),
    link({ linkId: 'l-ben', role: 'caretaker', accountId: 'account-ben', username: 'lolo.ben', publicKey: ben.publicKey, status: 'pending', startedBy: 'them' }),
  ]

  await page.clock.setFixedTime(new Date(NOW))
  await page.addInitScript(() => localStorage.setItem('tabs-e2e-api-base', 'http://api.test'))
  await page.route('http://api.test/v1/**', async (route) => {
    const request = route.request()
    const { pathname } = new URL(request.url())
    const ok = (json: unknown) => route.fulfill({ status: 200, headers: CORS, json })
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS })
    if (pathname === '/v1/links') return ok({ links })
    if (pathname.startsWith('/v1/people/l-mom/')) return ok({ meds, days: [day], lastSyncAt: NOW - 300_000 })
    if (pathname === '/v1/people/search') return ok({ accountId: 'account-dee', username: 'dee', publicKey: ben.publicKey })
    if (pathname === '/v1/sync') return ok({ pieces: [], cursor: '1', more: false, keyringVersion: 1 })
    if (pathname === '/v1/sync/pieces') {
      const { puts } = request.postDataJSON() as { puts: { id: string; baseVersion: number }[] }
      return ok({ results: puts.map((put) => ({ id: put.id, ok: true, version: put.baseVersion + 1 })) })
    }
    return route.fulfill({ status: 204, headers: CORS })
  })

  await page.goto('/')
  await seed(page, {})
  const row = {
    key: 'me',
    accountId: 'account-ana',
    username: 'ana.reyes',
    token: 'token-ana',
    accountKey: newSecret(),
    publicKey: ana.publicKey,
    privateKey: ana.privateKey,
    keyring: { v: 1, current: 1, keys: { '1': newSecret() } },
    keyringVersion: 1,
    cursor: '',
    lastSyncAt: null,
    state: 'ok',
    deviceLinked: null,
    alertsSent: null,
  }
  await page.evaluate(
    (account) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('tabs-meds')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const tx = open.result.transaction('account', 'readwrite')
          tx.objectStore('account').put(account)
          tx.oncomplete = () => {
            open.result.close()
            resolve()
          }
          tx.onabort = () => reject(tx.error)
        }
      }),
    row,
  )
}

test('People, the share sheet and the approve sheet meet the UI Definition of Done', async ({ page }) => {
  await signedIn(page)
  await page.goto('/people')
  await expect(page.getByRole('heading', { level: 2, name: p.careFor })).toBeVisible()
  await expect(page.getByText(/Metformin/)).toBeVisible()
  await expect(page.getByRole('navigation').getByRole('link')).toHaveCount(5)
  await expectScreenDoD(page)

  await page.getByRole('button', { name: p.share }).click()
  await expect(page.getByRole('img', { name: p.qrName('ana.reyes') })).toBeVisible()
  await expectScreenDoD(page)
  await page.getByRole('button', { name: copy.common.close }).click()

  await page.getByRole('button', { name: p.review }).click()
  await expect(page.getByRole('button', { name: p.allow })).toBeVisible()
  await expectScreenDoD(page)
})

test('one person: today and yesterday, rows that are no buttons, and no overflow at 200% with five tabs', async ({ page }) => {
  await signedIn(page)
  await page.goto('/people/l-mom')
  const today = page.getByRole('region', { name: copy.format.today })
  await expect(today.getByText(p.notLogged)).toBeVisible()
  await expect(today.getByRole('button')).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 2 }).nth(1)).toHaveText(copy.format.yesterday)
  await expectScreenDoD(page)

  await page.getByRole('button', { name: p.loadMore }).click()
  await expect(page.getByRole('heading', { level: 2 }).nth(13)).toBeVisible()
  await expectNoOverflowAt200(page)
})

test('adding someone meets the UI Definition of Done', async ({ page }) => {
  await signedIn(page)
  await page.goto('/add/dee')
  await expect(page.getByRole('button', { name: p.askToCare('dee') })).toBeVisible()
  await expectScreenDoD(page)
})

for (const { layout, width, text, perRow } of [
  { layout: 'one row of five', width: 412, text: '100%', perRow: 5 },
  { layout: 'three and two', width: 320, text: '100%', perRow: 3 },
  { layout: 'rows of two, at 200% text', width: 320, text: '200%', perRow: 2 },
]) {
  test(`with five tabs the pill lands on the current one: ${layout}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await signedIn(page)
    await page.evaluate((size) => document.documentElement.style.setProperty('font-size', size), text)
    const tabs = page.getByRole('navigation', { name: copy.nav.label }).getByRole('link')
    await expect(tabs).toHaveCount(5)
    const tops = await tabs.evaluateAll((links) => links.map((link) => Math.round(link.getBoundingClientRect().top)))
    expect(tops.filter((top) => top === tops[0])).toHaveLength(perRow)

    // Settings first and People after it, so the pill travels both ways and between rows.
    for (const name of [copy.nav.settings, copy.nav.people, copy.nav.today, copy.nav.history, copy.nav.meds]) {
      await tabs.filter({ hasText: name }).click()
      await expect(tabs.filter({ hasText: name })).toHaveAttribute('aria-current', 'page')
      // How far the drawn pill's box is from the current tab's, on its worst side.
      const off = () =>
        page.evaluate(() => {
          const pill = document.querySelector('.tabbar-pill')!.getBoundingClientRect()
          const link = document.querySelector('.tabbar a[aria-current="page"]')!.getBoundingClientRect()
          return Math.max(...(['left', 'top', 'width', 'height'] as const).map((side) => Math.abs(pill[side] - link[side])))
        })
      await expect.poll(off, `the pill on ${name}`).toBeLessThan(1)
    }
  })
}
