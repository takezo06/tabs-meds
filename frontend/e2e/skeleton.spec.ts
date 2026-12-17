import { expect, test, type Locator } from '@playwright/test'
import { copy } from '../src/copy'
import type { Med } from '../src/domain/types'
import { seed } from './helpers'

// "Nothing jumps": a loading skeleton is as tall as what replaces it. The skeletons show on the kit
// page (their only place that doesn't wait on a slow load); the real screens are seeded to match
// them: one med on the Next card with no Snooze (not yet due), a dose row, a med row, a History day's head.

const TOLERANCE_PX = 1
const TODAY = '2026-12-05'
const at = (time: string, date = TODAY): number => Date.parse(`${date}T${time}:00+08:00`)

function med(id: string, name: string, times: string[]): Med {
  return {
    id,
    name,
    amount: 1,
    unit: 'tablet',
    look: { shape: 'round', color: 'white' },
    periods: [{ schedule: { kind: 'daily', times }, startDate: '2026-12-01', from: 0 }],
    status: 'active',
    createdAt: 0,
  }
}

const height = async (locator: Locator): Promise<number> => (await locator.first().boundingBox())!.height

test('each skeleton is as tall as the loaded layout it stands in for, to 1 px', async ({ page }) => {
  // Skeletons, in the kit's light panel.
  await page.goto('/__kit')
  await expect(page.getByRole('heading', { level: 1, name: 'UI kit' })).toBeVisible()
  const panel = page.getByRole('region', { name: 'Light theme' })
  const skeleton = {
    nextCard: await height(panel.locator('.skeleton-group .next-card')),
    doseRow: await height(panel.locator('.skeleton-group .dose-row')),
    medsRow: await height(panel.locator('.skeleton-group .meds-item')),
    dayHead: await height(panel.locator('.skeleton-group .history-day-head')),
  }

  // The same, loaded: 9:00 AM, Amlodipine at 1 PM next (one med, so no Snooze and no Take all).
  await page.clock.setFixedTime(new Date(at('09:00')))
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await seed(page, {
    meds: [med('amlodipine', 'Amlodipine', ['13:00']), med('metformin', 'Metformin', ['21:00'])],
    settings: { missedReviewedUntil: at('09:00') },
  })
  await expect(page.getByRole('heading', { level: 1, name: copy.today.title })).toBeVisible()
  const next = page.getByRole('region', { name: /^Next/ })
  await expect(next).toBeVisible()
  await expect(next.getByRole('button')).toHaveCount(1) // Take only
  const loaded = {
    nextCard: await height(next),
    doseRow: await height(page.locator('.dose-row')),
    medsRow: 0,
    dayHead: 0,
  }

  await page.goto('/meds')
  await expect(page.getByRole('link', { name: /Amlodipine/ })).toBeVisible()
  loaded.medsRow = await height(page.locator('.meds-item'))

  // The loaded day's head, never the skeleton's (aria-hidden, with no heading in it): History may
  // take over 300 ms to load, and then the skeleton is on screen first.
  await page.goto('/history')
  const dayHead = page.locator('.history-day-head').filter({ has: page.getByRole('heading', { level: 2 }) })
  await expect(dayHead.first()).toBeVisible()
  await expect(page.locator('.skeleton-group')).toHaveCount(0)
  loaded.dayHead = await height(dayHead)

  for (const part of ['nextCard', 'doseRow', 'medsRow', 'dayHead'] as const) {
    // A part with no height (not laid out, or measured off the wrong element) would match nothing it stands for.
    expect(skeleton[part], `${part}: skeleton has a height`).toBeGreaterThan(0)
    expect(loaded[part], `${part}: loaded has a height`).toBeGreaterThan(0)
    expect(Math.abs(skeleton[part] - loaded[part]), `${part}: skeleton ${skeleton[part]} px, loaded ${loaded[part]} px`).toBeLessThanOrEqual(
      TOLERANCE_PX,
    )
  }
})
