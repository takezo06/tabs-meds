import { expect, test, type Page } from '@playwright/test'
import { copy } from '../src/copy'
import { formatTime } from '../src/domain/format'
import type { Med } from '../src/domain/types'
import { expectScreenDoD, seed } from './helpers'

// The missed-dose screen on Saturday, 5 December 2026 at 2:30 PM in Manila (playwright.config.ts).
// Missed in the last 24 hours: yesterday's 9 PM Metformin, today's 8 AM Metformin and 1 PM Amlodipine.

const at = (time: string, date = '2026-12-05'): number => Date.parse(`${date}T${time}:00+08:00`)
const time = (ms: number): string => formatTime(ms, 'Asia/Manila', 'device')

function med(id: string, name: string, times: string[], extra: Partial<Med> = {}): Med {
  return {
    id,
    name,
    amount: 1,
    unit: 'tablet',
    periods: [{ schedule: { kind: 'daily', times }, startDate: '2026-12-01', from: 0 }],
    status: 'active',
    createdAt: 0,
    ...extra,
  }
}

const MEDS: Med[] = [
  med('metformin', 'Metformin', ['08:00', '21:00'], { note: 'after breakfast', look: { shape: 'oval', color: 'white' } }),
  med('amlodipine', 'Amlodipine', ['13:00']),
]

const missedHeading = (page: Page, slotAt: number) =>
  page.getByRole('heading', { level: 1, name: copy.missed.youMissed(time(slotAt)) })

/** Opens the app at 2:30 PM with `meds` seeded. */
async function openApp(page: Page, path: string, meds: Med[]) {
  await page.clock.setFixedTime(new Date(at('14:30')))
  await page.goto(path)
  // R75: the app renders a moment after load (the stored theme comes first): wait for it before seeding.
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await seed(page, { meds })
}

test('the app opens on Today, then asks about the misses one at a time', async ({ page }) => {
  await openApp(page, '/', MEDS)

  await expect(missedHeading(page, at('21:00', '2026-12-04'))).toBeVisible()
  await expect(page).toHaveURL('/missed')
  await expect(page.getByText(copy.missed.position(1, 3))).toBeVisible()

  await page.getByRole('button', { name: copy.missed.take }).click()

  await expect(missedHeading(page, at('08:00'))).toBeVisible()
  await expect(page.getByText(copy.missed.position(2, 3))).toBeVisible()
  await expect(page.locator('.toast[data-open]')).toContainText('Got it. Logged at')

  // R120: just after the next dose took the screen, its buttons ignore a tap for 600 ms (the second
  // tap of a double tap); a person's next tap comes later. Tap again until one counts.
  await expect(async () => {
    await page.getByRole('button', { name: copy.missed.reviewLater }).click({ timeout: 1000 })
    await expect(page.getByRole('heading', { level: 1, name: copy.today.title })).toBeVisible({ timeout: 1000 })
  }).toPass()
})

test('a dose of several meets the UI Definition of Done', async ({ page }) => {
  await openApp(page, '/', MEDS)
  await expect(page.getByText(copy.missed.position(1, 3))).toBeVisible()

  await expectScreenDoD(page)
})

test('nothing to review meets the UI Definition of Done and leads back to Today', async ({ page }) => {
  await openApp(page, '/missed', [])
  await expect(page.getByText(copy.missed.nothingToReview)).toBeVisible()

  await expectScreenDoD(page)

  await page.getByRole('button', { name: copy.missed.backToToday }).click()
  await expect(page.getByRole('heading', { level: 1, name: copy.today.title })).toBeVisible()
})
