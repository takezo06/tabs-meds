import { expect, test, type Browser, type Page } from '@playwright/test'
import { copy } from '../src/copy'
import type { DoseLog, Med } from '../src/domain/types'
import { seed } from '../e2e/helpers'

// Two people, two phones, the real Worker (scripts/e2e-accounts.mjs starts it). Ana takes meds, Ben
// comes to care for her. Every step goes through the screens a person would use; only the meds and
// past doses are written straight into Ana's phone, as weeks of use would have left them.

const a = copy.account
const p = copy.people
const PASSWORD = 'correct horse battery'
const NEW_PASSWORD = 'a brand new password'
const DAY = 86_400_000
const MANILA = 8 * 3_600_000

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const field = (page: Page, name: string) => page.getByLabel(name, { exact: true })

/** "HH:MM" on the clock in Manila. */
const clockIn = (at: number) => new Date(at + MANILA).toISOString().slice(11, 16)
/** Today at that time, in Manila. */
const slotToday = (now: number, time: string) => Date.parse(`${new Date(now + MANILA).toISOString().slice(0, 10)}T${time}:00+08:00`)

function daily(name: string, time: string, from: number): Med {
  return {
    id: crypto.randomUUID(),
    name,
    amount: 1,
    unit: 'tablet',
    periods: [{ schedule: { kind: 'daily', times: [time] }, startDate: new Date(from + MANILA).toISOString().slice(0, 10), from }],
    status: 'active',
    createdAt: from,
  }
}

async function phone(browser: Browser): Promise<Page> {
  const context = await browser.newContext()
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const page = await context.newPage()
  await page.goto('/today')
  return page
}

/** Fills in both steps of Create an account, from its first screen. Gives back the recovery code. */
async function createAccount(page: Page, username: string): Promise<string> {
  await field(page, a.username).fill(username)
  await field(page, a.password).fill(PASSWORD)
  await button(page, a.continue).click()
  await expect(page.getByRole('heading', { name: a.codeTitle })).toBeVisible()
  await button(page, a.copyCode).click()
  const code = (await page.evaluate(() => navigator.clipboard.readText())).trim()
  expect(code).toMatch(/^(?:[0-9A-Z]{5}-){4}[0-9A-Z]{5}$/)
  await field(page, a.confirmLast).fill(code.slice(-5))
  await button(page, a.finish).click()
  return code
}

test('Ben comes to care for Ana, and stops', async ({ browser }) => {
  const now = Date.now()
  const time = clockIn(now - 5 * 60_000) // a dose due now
  const slot = slotToday(now, time)
  test.skip(slot > now, 'five minutes ago was yesterday: run it again in a moment')
  const metformin = daily('Metformin', time, now - 20 * DAY)
  const doseLogs: DoseLog[] = Array.from({ length: 19 }, (_, i) => {
    const slotAt = slot - (i + 1) * DAY
    return { id: crypto.randomUUID(), medId: metformin.id, slotAt, action: 'taken', at: slotAt }
  })

  // Ana has used the app for weeks. The offer comes once.
  const ana = await phone(browser)
  await seed(ana, { meds: [metformin], doseLogs, settings: { accountOffered: false } })
  await expect(ana.getByRole('dialog').getByText(a.offerTitle)).toBeVisible()
  await button(ana, a.create).click()
  const code = await createAccount(ana, 'ana.reyes')
  await expect(ana.getByRole('link', { name: copy.nav.people })).toBeVisible()
  await ana.goto('/today')
  await expect(ana.getByText('Metformin').first()).toBeVisible()
  await expect(ana.getByRole('dialog')).toHaveCount(0)

  // Her link, as she would send it.
  await ana.getByRole('link', { name: copy.nav.people }).click()
  await button(ana, p.share).click()
  await button(ana, p.copyLink).click()
  const link = await ana.evaluate(() => navigator.clipboard.readText())
  expect(link).toMatch(/\/add\/ana\.reyes#[A-Za-z0-9_-]{43}$/)
  await ana.keyboard.press('Escape')

  // Ben opens it with no account, makes one, and comes back to Ana.
  const ben = await phone(browser)
  await ben.goto(link)
  await button(ben, a.create).click()
  await createAccount(ben, 'ben.cruz')
  await expect(ben).toHaveURL(/\/add\/ana\.reyes#/)
  await button(ben, p.askToCare('ana.reyes')).click()
  await expect(ben.getByText(p.asked('ana.reyes'))).toBeVisible()

  // Until she says yes he sees nothing of hers.
  await ben.goto('/people')
  await expect(ben.getByText(p.waitingFor('ana.reyes'))).toBeVisible()
  await expect(ben.getByText('Metformin')).toHaveCount(0)

  // Ana is told what he would see, and allows it.
  await ana.goto('/people')
  await ana.getByRole('button', { name: new RegExp(p.review) }).click()
  const sheet = ana.getByRole('dialog')
  await expect(sheet).toContainText(p.approveList[1])
  await button(ana, p.allow).click()
  await expect(ana.getByText(p.allowed('ben.cruz'))).toBeVisible()

  // Ben sees today and yesterday, and asks for no older day until he presses Load more.
  await ben.goto('/people')
  const requests: string[] = []
  ben.on('request', (request) => {
    if (/\/v1\/people\/[^/]+\/pieces/.test(request.url()) && request.method() === 'GET') requests.push(new URL(request.url()).searchParams.get('from') ?? '')
  })
  await ben.getByRole('link', { name: /ana\.reyes/ }).click()
  await expect(ben.getByRole('heading', { name: copy.format.today, exact: true })).toBeVisible()
  await expect(ben.getByRole('heading', { name: copy.format.yesterday, exact: true })).toBeVisible()
  await expect(ben.getByText('Metformin').first()).toBeVisible()
  await expect(ben.getByRole('button', { name: /Metformin/ })).toHaveCount(0)

  // Ana takes it. Ben's open screen shows it within a minute.
  await ana.goto('/today')
  await ana.getByRole('button', { name: `${copy.today.take} Metformin` }).click()
  await expect(ben.getByText(copy.people.progress(1, 1)).first()).toBeVisible({ timeout: 75_000 })

  const oldest = requests.reduce((a, b) => (a < b ? a : b))
  const loadMore = button(ben, p.loadMore)
  await loadMore.scrollIntoViewIfNeeded()
  await ben.waitForTimeout(1_000)
  expect(requests.every((from) => from >= oldest)).toBe(true)
  await loadMore.click()
  await expect.poll(() => requests.some((from) => from < oldest)).toBe(true)

  // Her tablet already has a med of its own. Signed in, both devices show both.
  const tablet = await phone(browser)
  await seed(tablet, { meds: [daily('Vitamin D', '23:59', now - DAY)] })
  await tablet.goto('/account/signin')
  await expect(tablet.getByText(a.joinNote)).toBeVisible()
  await field(tablet, a.username).fill('ana.reyes')
  await field(tablet, a.password).fill(PASSWORD)
  await button(tablet, a.signIn).click()
  await expect(tablet).toHaveURL(/\/settings/)
  await tablet.goto('/meds')
  await expect(tablet.getByText('Metformin')).toBeVisible()
  await expect(tablet.getByText('Vitamin D')).toBeVisible()
  await ana.goto('/meds')
  await expect(ana.getByText('Vitamin D')).toBeVisible({ timeout: 75_000 })

  // Ana removes Ben: his next read is refused, and his screen drops what it showed.
  await ana.goto('/people')
  await ana.getByRole('button', { name: p.removeName('ben.cruz') }).click()
  await expect(ana.getByText(p.removed('ben.cruz'))).toBeVisible()
  await expect(ben.getByText(p.gone)).toBeVisible({ timeout: 75_000 })
  await expect(ben.getByText('Metformin')).toHaveCount(0)

  // Signed out, her meds stay; the code gets her back in with a new password.
  await ana.goto('/settings')
  await button(ana, a.signOut).click()
  await ana.goto('/meds')
  await expect(ana.getByText('Metformin')).toBeVisible()
  await ana.goto('/account/recover')
  await field(ana, a.username).fill('ana.reyes')
  await field(ana, a.code).fill(code.toLowerCase().replaceAll('-', ' '))
  await field(ana, a.newPassword).fill(NEW_PASSWORD)
  await button(ana, a.recover).click()
  await expect(ana).toHaveURL(/\/settings/)
  await expect(ana.getByText('ana.reyes').first()).toBeVisible()

  // The new password ended the tablet's session: it says so, and keeps its meds.
  await tablet.goto('/settings')
  await expect(tablet.getByText(a.signedOutLine)).toBeVisible({ timeout: 75_000 })
  await tablet.goto('/meds')
  await expect(tablet.getByText('Metformin')).toBeVisible()
})
