import { expect, test, type Page } from '@playwright/test'
import { copy } from '../src/copy'
import { formatTime } from '../src/domain/format'
import { expectScreenDoD } from './helpers'
import { addFirstMed, useWebPush } from './webPush'

// Turning reminders on (Task I1) with the real web push notifier: the spec opts in to the
// test-only API base (R94), allows notifications, stands in for the push service (headless
// Chromium has none) and answers the API itself. Friday, 11 December 2026 at 9:20 AM in Manila
// (playwright.config.ts): a new med's first time is 10:00 AM.

const NOW = Date.parse('2026-12-11T09:20:00+08:00')
const FIRST_DOSE = Date.parse('2026-12-11T10:00:00+08:00')
const r = copy.reminders
const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'

/** Opens the app at 9:20 AM on an empty phone. */
async function openApp(page: Page, path = '/') {
  await page.clock.setFixedTime(new Date(NOW))
  await page.goto(path)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible() // R75
}

const ask = r.ask(formatTime(FIRST_DOSE, 'Asia/Manila', 'device'), 'Metformin')

test('the first med leads to /reminders, which meets the UI Definition of Done; Turn on gets Today with "Reminders are on."', async ({
  page,
  context,
}) => {
  const calls = await useWebPush(page, context)
  await openApp(page)

  await addFirstMed(page)

  await expect(page).toHaveURL(/\/reminders\?med=/)
  await expect(page.getByRole('heading', { level: 1, name: r.title })).toBeVisible()
  await expect(page.getByText(ask)).toBeVisible()
  await expectScreenDoD(page)

  await page.getByRole('button', { name: r.turnOn }).click()

  await expect(page.getByRole('heading', { level: 1, name: copy.today.title })).toBeVisible()
  await expect(page.locator('.toast[data-open]')).toContainText(r.on)
  expect(calls).toContain('POST /v1/devices')
  await expect(page.getByText(r.offLine)).toHaveCount(0)

  await page.getByRole('link', { name: copy.nav.settings }).click()
  await expect(page.getByText(copy.settings.reminderState.on)).toBeVisible()

  // Back on /reminders once they are on: it says so, with the way back.
  await page.goto('/reminders')
  await expect(page.getByText(r.on)).toBeVisible()
  await expect(page.getByRole('link', { name: r.backToToday })).toBeVisible()
  await expectScreenDoD(page)
})

test('Settings with reminders off: the state in words and Turn on reminders meet the UI Definition of Done', async ({
  page,
  context,
}) => {
  await useWebPush(page, context)
  await openApp(page, '/settings')

  await expect(page.getByText(copy.settings.reminderState.off)).toBeVisible()
  const turnOn = page.getByRole('link', { name: r.turnOn })
  await expect(turnOn).toBeVisible()
  await expectScreenDoD(page)

  await turnOn.click()
  await expect(page.getByText(r.askAll)).toBeVisible()
})

test('Not now goes to Today, whose calm line offers Turn on and hides for a week', async ({ page, context }) => {
  await useWebPush(page, context)
  await openApp(page)
  await addFirstMed(page)
  await expect(page.getByText(ask)).toBeVisible()

  await page.getByRole('button', { name: r.notNow }).click()

  await expect(page.getByRole('heading', { level: 1, name: copy.today.title })).toBeVisible()
  await expect(page.getByText(r.offLine)).toBeVisible()
  await expectScreenDoD(page)

  await page.getByRole('link', { name: r.turnOnShort }).click()
  await expect(page.getByText(r.askAll)).toBeVisible()
  await page.getByRole('button', { name: r.notNow }).click()

  await page.getByRole('button', { name: r.hideName, exact: true }).click()
  await expect(page.getByText(r.offLine)).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: copy.today.title })).toBeVisible()
  await expect(page.getByText(copy.today.allDoses)).toBeVisible()
  await expect(page.getByText(r.offLine)).toHaveCount(0)
})

test('blocked: how to allow notifications in Chrome meets the UI Definition of Done', async ({ page, context }) => {
  await useWebPush(page, context, { permission: 'denied' })
  await openApp(page, '/reminders')

  await expect(page.getByText(copy.settings.reminderState.denied)).toBeVisible()
  await expect(page.getByText(r.allowTitle)).toBeVisible()
  await expectScreenDoD(page)

  await page.getByRole('button', { name: r.continue }).click()
  await expect(page.getByRole('heading', { level: 1, name: copy.today.title })).toBeVisible()
})

// Guard for the patch in useWebPush: Playwright's headless Chromium shell reads
// Notification.permission as 'denied' even after grantPermissions, while requestPermission()
// answers 'granted'. If this test fails, the browser reads the grant correctly now: drop the
// permission getter patch in useWebPush (keep grantPermissions) and this test with it.
test('headless Chromium still misreads a granted notification permission (why useWebPush patches it)', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['notifications'])
  await openApp(page)

  const reading = await page.evaluate(async () => ({ before: Notification.permission, answer: await Notification.requestPermission() }))

  expect(reading).toEqual({ before: 'denied', answer: 'granted' })
})

test.describe('on an iPhone, in Safari', () => {
  test.use({ userAgent: IPHONE_SAFARI })

  test('the install guide meets the UI Definition of Done, and Got it goes to Today', async ({ page, context }) => {
    await useWebPush(page, context)
    await openApp(page, '/reminders')

    await expect(page.getByText(r.installLead)).toBeVisible()
    await expect(page.getByRole('listitem')).toHaveText(r.installSteps.map((step) => `${step.before}${step.strong}${step.after}`))
    await expectScreenDoD(page)

    await page.getByRole('button', { name: r.gotIt }).click()
    await expect(page.getByRole('heading', { level: 1, name: copy.today.title })).toBeVisible()
  })
})
