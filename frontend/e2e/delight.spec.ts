import { expect, test, type Page } from '@playwright/test'
import { copy } from '../src/copy'
import type { DoseLog, Med } from '../src/domain/types'
import { seed } from './helpers'

// The delight pass (docs/PLAN-delight.md): micro-interactions on a dose, the once-a-day seal,
// the first dose, the empty state. Today on Saturday 5 December 2026, in Manila (playwright.config.ts).

const at = (time: string): number => Date.parse(`2026-12-05T${time}:00+08:00`)

function med(id: string, name: string, times: string[]): Med {
  return {
    id,
    name,
    amount: 1,
    unit: 'tablet',
    periods: [{ schedule: { kind: 'daily', times }, startDate: '2026-12-01', from: 0 }],
    status: 'active',
    createdAt: 0,
  }
}

const MEDS: Med[] = [med('metformin', 'Metformin', ['08:00', '21:00']), med('amlodipine', 'Amlodipine', ['13:00'])]
const MORNING: DoseLog[] = [{ id: 'log-1', medId: 'metformin', slotAt: at('08:00'), action: 'taken', at: at('08:02') }]
const ALL_BUT_EVENING: DoseLog[] = [
  ...MORNING,
  { id: 'log-2', medId: 'amlodipine', slotAt: at('13:00'), action: 'taken', at: at('13:01') },
]

async function openToday(page: Page, time: string, data: { meds?: Med[]; doseLogs?: DoseLog[] } = {}) {
  await page.clock.setFixedTime(new Date(at(time)))
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await seed(page, { ...data, settings: { missedReviewedUntil: at(time) } })
  await expect(page.getByRole('heading', { level: 1, name: copy.today.title })).toBeVisible()
}

const takeButton = (page: Page) => page.getByRole('region', { name: /^Next/ }).getByRole('button', { name: /^Take/ })

/** Every CSS property animated by an animation running now, other than timing keys. */
function animatedProperties(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const timing = new Set(['offset', 'computedOffset', 'easing', 'composite'])
    const props = document
      .getAnimations()
      .flatMap((animation) => (animation.effect instanceof KeyframeEffect ? animation.effect.getKeyframes() : []))
      .flatMap((frame) => Object.keys(frame).filter((key) => !timing.has(key)))
    return [...new Set(props)]
  })
}

test('Take: the chip animates, and a tap during it still reaches another row', async ({ page }) => {
  await openToday(page, '13:05', { meds: MEDS, doseLogs: MORNING })

  await takeButton(page).click()

  const chip = page.locator(".dose-row .chip[data-enter='taken']")
  await expect(chip).toHaveCount(1)
  // Right away, during the animation: another row opens its sheet.
  await page.locator('.dose-row .button').first().click()
  await expect(page.getByRole('dialog')).toBeVisible()
})

test('Take: the button shows a check while the next dose comes in, then its label again', async ({ page }) => {
  await openToday(page, '13:05', { meds: MEDS, doseLogs: MORNING })

  await takeButton(page).click()

  await expect(page.locator('.next-taken')).toHaveCount(1)
  await expect(takeButton(page)).toHaveAccessibleName('Take Metformin')
  await expect(page.locator('.next-taken')).toHaveCount(0)
})

test('a chip does not animate on first render or on a revisit', async ({ page }) => {
  await openToday(page, '13:05', { meds: MEDS, doseLogs: MORNING })

  await expect(page.locator('.dose-row .chip')).toHaveCount(3)
  await expect(page.locator('.chip[data-enter]')).toHaveCount(0)
})

test('with reduced motion, Take and the seal only fade', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openToday(page, '21:05', { meds: MEDS, doseLogs: ALL_BUT_EVENING })

  await takeButton(page).click()
  await expect(page.locator('.all-done[data-celebrate]')).toBeVisible()

  for (const property of await animatedProperties(page)) expect(property).toBe('opacity')
})

test('the seal plays once a day: not after a reload, not after Undo and Take again', async ({ page }) => {
  await openToday(page, '21:05', { meds: MEDS, doseLogs: ALL_BUT_EVENING })

  await takeButton(page).click()
  await expect(page.locator('.all-done[data-celebrate]')).toBeVisible()
  await expect(page.locator('.dose-list[data-celebrate]')).toHaveCount(1)
  await expect(page.locator('.all-done')).toContainText(copy.today.allDone)

  // Undo, then Take again on the same visit: All done, without the seal.
  await page.locator('.toast').getByRole('button', { name: copy.common.undo }).click()
  await expect(takeButton(page)).toBeVisible()
  await takeButton(page).click()
  await expect(page.locator('.all-done')).toBeVisible()
  await expect(page.locator('.all-done[data-celebrate]')).toHaveCount(0)

  await page.reload()
  await expect(page.locator('.all-done')).toBeVisible()
  await expect(page.locator('.all-done[data-celebrate]')).toHaveCount(0)
})

test('the first dose ever taken says so, with a mark', async ({ page }) => {
  await openToday(page, '08:05', { meds: MEDS })

  await takeButton(page).click()

  const toast = page.locator('.toast[data-open]')
  await expect(toast).toContainText(copy.today.firstLogged('8:05\u202fAM').replace('\u202f', ' ').slice(0, 9))
  await expect(toast).toContainText('Your first dose.')
  await expect(toast.locator('.toast-mark')).toHaveAttribute('aria-hidden', 'true')
})

test('the next dose taken gets the usual toast, without a mark', async ({ page }) => {
  await openToday(page, '13:05', { meds: MEDS, doseLogs: MORNING })

  await takeButton(page).click()

  const toast = page.locator('.toast[data-open]')
  await expect(toast).toContainText('Got it. Logged at')
  await expect(toast).not.toContainText('Your first dose.')
  await expect(toast.locator('.toast-mark')).toHaveCount(0)
})

test('the empty state draws itself, hidden from screen readers', async ({ page }) => {
  await openToday(page, '08:05')

  const drawing = page.locator('.today-illustration')
  await expect(drawing).toBeVisible()
  await expect(drawing).toHaveAttribute('aria-hidden', 'true')
})
