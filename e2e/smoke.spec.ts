import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'

test('app shell loads, tabs switch, and has no accessibility violations', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible()

  await page.getByRole('button', { name: 'Meds' }).click()
  await expect(page.getByRole('heading', { name: 'Meds' })).toBeVisible()

  for (const btn of await page.getByRole('navigation', { name: 'Main' }).getByRole('button').all()) {
    const box = await btn.boundingBox()
    expect(box!.height).toBeGreaterThanOrEqual(48)
  }

  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  expect(results.violations).toEqual([])
})
