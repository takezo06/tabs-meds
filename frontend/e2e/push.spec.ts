import { expect, test, type Page } from '@playwright/test'
import { copy } from '../src/copy'
import { formatTime } from '../src/domain/format'
import { addFirstMed, backOnline, useWebPush, type ApiCall } from './webPush'

// The push journey (Task P2) against a stand-in server: turning reminders on registers the phone
// and sends its rules (times only, never a med name); a snooze made offline reaches the server
// once, as soon as the phone is back online; a server that no longer knows the phone (404) turns
// reminders off, visibly. Friday, 11 December 2026 at 9:20 AM in Manila: Metformin's first time
// is 10:00 AM.

const NOW = Date.parse('2026-12-11T09:20:00+08:00')
const DUE = Date.parse('2026-12-11T10:00:30+08:00')
const SNOOZED_UNTIL = DUE + 10 * 60_000
const r = copy.reminders

const DEVICE = '/v1/devices/device-1'

/** Moves the page's clock forward to `target`, firing the timers due on the way. */
async function jumpTo(page: Page, target: number) {
  const now = await page.evaluate(() => Date.now())
  await page.clock.fastForward(target - now)
}

test('turn on, snooze offline then online, and a 404 turns reminders off', async ({ page, context }) => {
  const seen: ApiCall[] = []
  /** Requests made while offline, refused as a network failure. */
  const refused: ApiCall[] = []
  let offline = false
  let forgotten = false
  const calls = await useWebPush(page, context, {
    answer: (call) => {
      if (offline) {
        refused.push(call)
        return 'offline'
      }
      seen.push(call)
      if (forgotten && call.method === 'PUT') return { status: 404, json: { error: 'not_found' } }
      return undefined
    },
  })
  const count = (call: string) => calls.filter((made) => made === call).length

  await page.clock.install({ time: new Date(NOW) })
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await addFirstMed(page)
  await expect(page).toHaveURL(/\/reminders\?med=/)

  // Turn on: the key, the registration, then the rules.
  await page.getByRole('button', { name: r.turnOn }).click()
  await expect(page.getByRole('heading', { level: 1, name: copy.today.title })).toBeVisible()
  await expect.poll(() => count(`PUT ${DEVICE}/rules`)).toBe(1)
  expect(calls.slice(0, 3)).toEqual(['GET /v1/vapid-public-key', 'POST /v1/devices', `PUT ${DEVICE}/rules`])
  const rules = seen.find((call) => call.path === `${DEVICE}/rules`)?.body ?? ''
  expect(JSON.parse(rules)).toMatchObject({ timeZone: 'Asia/Manila', rules: [expect.anything()] })
  expect(rules).not.toContain('Metformin')
  expect(JSON.stringify(seen)).not.toContain('Metformin')

  // 10:00: the dose is due. Snooze it with the phone offline: it is tried, and nothing reaches the server.
  await jumpTo(page, DUE)
  const card = page.locator('.next-card')
  await expect(card.getByRole('button', { name: copy.today.snooze })).toBeVisible()
  offline = true
  await context.setOffline(true)
  await card.getByRole('button', { name: copy.today.snooze }).click()
  await expect(card.getByText(copy.today.snoozed(formatTime(SNOOZED_UNTIL, 'Asia/Manila', 'device')))).toBeVisible()
  await expect.poll(() => refused.filter((call) => call.path === `${DEVICE}/snoozes`)).toHaveLength(1)
  expect(count(`POST ${DEVICE}/snoozes`)).toBe(0)

  // Back online: the queued snooze goes out at once (not after its backoff), and only once.
  offline = false
  await backOnline(page, context)
  await expect.poll(() => count(`POST ${DEVICE}/snoozes`)).toBe(1)
  const snooze = JSON.parse(seen.find((call) => call.path === `${DEVICE}/snoozes`)?.body ?? '{}')
  // Ten minutes from the tap: the page's clock runs on between the jump and the tap.
  expect(Math.abs(snooze.fireAt - SNOOZED_UNTIL)).toBeLessThan(1_000)
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))) // another flush
  await jumpTo(page, DUE + 2 * 60_000) // and any retry timer
  expect(count(`POST ${DEVICE}/snoozes`)).toBe(1)

  // The server forgot this phone: the next rules change gets a 404, and Today says reminders are off.
  forgotten = true
  await page.getByRole('link', { name: copy.nav.meds }).click()
  await page.getByRole('button', { name: copy.meds.addMed }).click()
  await page.getByRole('textbox', { name: copy.meds.name }).fill('Losartan')
  await page.getByRole('button', { name: copy.meds.next }).click()
  await page.getByRole('button', { name: copy.meds.next }).click()
  await page.getByRole('button', { name: copy.meds.skip }).click()

  await expect(page.getByRole('heading', { level: 1, name: copy.today.title })).toBeVisible()
  await expect.poll(() => count(`PUT ${DEVICE}/rules`)).toBe(2)
  await expect(page.getByText(r.offLine)).toBeVisible()
  await page.getByRole('link', { name: copy.nav.settings }).click()
  await expect(page.getByText(copy.settings.reminderState.off)).toBeVisible()
})
