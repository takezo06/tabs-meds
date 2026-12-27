import { expect, test, type Page } from '@playwright/test'
import { copy } from '../src/copy'
import { expectScreenDoD, seed } from './helpers'

// The account screens (order 5), with the real crypto and a stand-in API that keeps the one account
// it was sent. Friday, 11 December 2026 at 7:00 AM in Manila: before the med's first dose of the day.

const NOW = Date.parse('2026-12-11T07:00:00+08:00')
const a = copy.account
const MED = {
  id: 'med-1',
  name: 'Metformin',
  amount: 1,
  unit: 'tablet' as const,
  periods: [{ schedule: { kind: 'daily' as const, times: ['08:00'] }, startDate: '2026-12-11', from: 0 }],
  status: 'active' as const,
  createdAt: 0,
}
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type',
}

async function mockApi(page: Page): Promise<string[]> {
  const calls: string[] = []
  let vault: Record<string, unknown> | null = null
  await page.addInitScript(() => localStorage.setItem('tabs-e2e-api-base', 'http://api.test'))
  await page.route('http://api.test/**', async (route) => {
    const request = route.request()
    const method = request.method()
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS })
    const { pathname } = new URL(request.url())
    calls.push(`${method} ${pathname}`)
    const json = (body: unknown, status = 200) => route.fulfill({ status, headers: CORS, json: body })
    if (method === 'POST' && pathname === '/v1/accounts') {
      const sent = request.postDataJSON() as Record<string, unknown>
      const { username, publicKey, wrappedKey, sealedPrivateKey, sealedKeyring } = sent
      vault = { accountId: 'account-1', username, publicKey, wrappedKey, sealedPrivateKey, sealedKeyring, keyringVersion: 1 }
      return json({ token: 'token-1', vault }, 201)
    }
    if (method === 'POST' && pathname === '/v1/sessions') return json({ token: 'token-2', vault }, 201)
    if (method === 'GET' && pathname === '/v1/account') return json(vault)
    if (pathname === '/v1/sync') return json({ pieces: [], cursor: 'c1', more: false, keyringVersion: 1 })
    if (pathname === '/v1/sync/pieces') {
      const { puts } = request.postDataJSON() as { puts: { id: string; baseVersion: number }[] }
      return json({ results: puts.map((put) => ({ id: put.id, ok: true, version: put.baseVersion + 1 })) })
    }
    if (pathname === '/v1/links') return json({ links: [] })
    return route.fulfill({ status: 204, headers: CORS })
  })
  return calls
}

async function openApp(page: Page, path = '/') {
  await page.clock.setFixedTime(new Date(NOW))
  await page.goto(path)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
}

test('the offer shows once, and never again after Not now and a reload', async ({ page }) => {
  await mockApi(page)
  await openApp(page)
  await seed(page, { meds: [MED], settings: { accountOffered: false } })

  const offer = page.getByRole('dialog', { name: a.offerTitle })
  await expect(offer).toBeVisible()
  await expectScreenDoD(page)
  await offer.getByRole('button', { name: a.notNow }).click()
  await expect(offer).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: copy.today.title })).toBeVisible()
  await expect(offer).toHaveCount(0)
})

test('create an account, sign out, sign in again; each screen meets the Definition of Done', async ({ page }) => {
  const calls = await mockApi(page)
  await openApp(page)
  await seed(page, { meds: [MED] })
  await page.goto('/account')

  await expect(page.getByRole('heading', { level: 1, name: a.createTitle })).toBeVisible()
  await expectScreenDoD(page)
  await page.getByLabel(a.username, { exact: true }).fill('ana.reyes')
  await page.getByLabel(a.password, { exact: true }).fill('correct horse battery')
  await page.getByRole('button', { name: a.continue }).click()

  await expect(page.getByRole('heading', { level: 1, name: a.codeTitle })).toBeVisible()
  await expectScreenDoD(page)
  expect(calls).not.toContain('POST /v1/accounts')
  const items = await page.getByRole('list', { name: a.codeName }).getByRole('listitem').allTextContents()
  await page.getByLabel(a.confirmLast).fill(items.at(-1)!.split(': ')[1]!)
  await page.getByRole('button', { name: a.finish }).click()

  await expect(page.getByRole('heading', { level: 1, name: copy.settings.title })).toBeVisible()
  expect(calls).toContain('POST /v1/accounts')
  await expect(page.getByText('ana.reyes', { exact: true })).toBeVisible()
  await expectScreenDoD(page)

  await page.getByRole('button', { name: a.deleteAccount }).click()
  await expect(page.getByRole('dialog', { name: a.deleteTitle })).toBeVisible()
  await expectScreenDoD(page)
  await page.getByRole('button', { name: a.keepAccount }).click()

  await page.getByRole('button', { name: a.signOut }).click()
  await page.getByRole('button', { name: a.haveOne }).click()
  await expect(page.getByRole('heading', { level: 1, name: a.signInTitle })).toBeVisible()
  await expect(page.getByText(a.joinNote)).toBeVisible()
  await expectScreenDoD(page)
  await page.getByLabel(a.username, { exact: true }).fill('ana.reyes')
  await page.getByLabel(a.password, { exact: true }).fill('correct horse battery')
  await page.getByRole('main').getByRole('button', { name: a.signIn, exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: copy.settings.title })).toBeVisible()
})

test('the recover screen meets the Definition of Done', async ({ page }) => {
  await mockApi(page)
  await openApp(page, '/account/recover')
  await expect(page.getByRole('heading', { level: 1, name: a.recoverTitle })).toBeVisible()
  await expectScreenDoD(page)
})
