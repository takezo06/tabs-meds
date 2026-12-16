import { expect, test, type Page } from '@playwright/test'
import { copy } from '../src/copy'
import type { Med } from '../src/domain/types'
import { expectA11yBothThemes, expectNoOverflowAt200, expectTargets48, seed } from './helpers'

// The command menu (Ctrl+K) and the letter shortcuts (UX Task 6). The default project is a
// Pixel 7 (touch, coarse pointer): the shortcuts still work with a keyboard, but no hints show.

const c = copy.commands
const heading = (page: Page) => page.getByRole('heading', { level: 1 })
const menu = (page: Page) => page.getByRole('dialog', { name: c.title })

/** Today's page, with its heading drawn (the app renders a moment after load, R75). */
async function start(page: Page, path = '/today'): Promise<void> {
  await page.goto(path)
  await expect(heading(page)).toBeVisible()
}

/** Metformin, due at 08:00 every day: at 08:05 its dose is due, so the menu offers Take and Snooze. */
const metformin: Med = {
  id: '6a8c1c1e-1d2f-4b3a-9c4d-5e6f7a8b9c0d',
  name: 'Metformin',
  amount: 1,
  unit: 'tablet',
  periods: [{ schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-12-01', from: 0 }],
  status: 'active',
  createdAt: 0,
}

test('Control+K opens a labelled menu; "meds" and Enter shows Meds with its heading focused', async ({ page }) => {
  await start(page)
  // Focus somewhere first: the menu must not hand focus back here once Meds shows.
  const tab = page.getByRole('link', { name: copy.nav.history })
  await tab.focus()
  await page.keyboard.press('Control+K')
  await expect(menu(page)).toBeVisible()
  const search = menu(page).getByRole('searchbox', { name: c.search })
  await expect(search).toBeFocused()
  await expect(menu(page).getByRole('menu')).toBeVisible()

  await page.keyboard.type('meds')
  await expect(menu(page).getByRole('menuitem')).toHaveText(['Meds'])
  await page.keyboard.press('Enter')
  await expect(menu(page)).toBeHidden()
  await expect(page).toHaveURL(/\/meds$/)
  await expect(heading(page)).toHaveText(copy.meds.title)
  await expect(heading(page)).toBeFocused()
  // Still there once every frame of the close and the cross-fade is over.
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 500)))
  await expect(heading(page)).toBeFocused()
  await expect(tab).not.toBeFocused()
})

test('with reduced motion (no cross-fade, the screen changes at once) the new heading keeps focus too', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await start(page)
  const tab = page.getByRole('link', { name: copy.nav.history })
  await tab.focus()
  await page.keyboard.press('Control+K')
  await expect(menu(page)).toBeVisible()
  await page.keyboard.type('settings')
  await expect(menu(page).getByRole('menuitem')).toHaveText(['Settings'])
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/settings$/)
  await expect(heading(page)).toHaveText(copy.settings.title)
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 300)))
  await expect(heading(page)).toBeFocused()
})

test('once the app is idle the search is loaded: keys typed right after Control+K all count', async ({ page }) => {
  await start(page)
  // The menu's search is its own chunk, fetched when the app is idle (CommandMenu.tsx).
  await expect
    .poll(() => page.evaluate(() => performance.getEntriesByType('resource').some((entry) => entry.name.includes('CommandSearch'))))
    .toBe(true)
  await page.keyboard.press('Control+K')
  await page.keyboard.type('his')
  await expect(menu(page).getByRole('searchbox')).toHaveValue('his')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/history$/)
})

test('Esc closes the menu and puts focus back where it was', async ({ page }) => {
  await start(page)
  const tab = page.getByRole('link', { name: copy.nav.meds })
  await tab.focus()
  await page.keyboard.press('Control+K')
  await expect(menu(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu(page)).toBeHidden()
  await expect(tab).toBeFocused()
  await expect(page).toHaveURL(/\/today$/)
})

test('G then H goes to History; N opens Add a med', async ({ page }) => {
  await start(page)
  await page.keyboard.press('g')
  await page.keyboard.press('h')
  await expect(page).toHaveURL(/\/history$/)
  await expect(heading(page)).toHaveText(copy.history.title)
  await page.keyboard.press('n')
  await expect(page).toHaveURL(/\/meds\/new$/)
})

test('typing g, t, n in the med name, a time field or the menu search goes nowhere (Review Focus 3)', async ({ page }) => {
  // Each run of letters ends in a G sequence: N alone would come back to this very page.
  await start(page, '/meds/new')
  const name = page.getByRole('textbox', { name: copy.meds.name })
  await name.click()
  await page.keyboard.type('ngt')
  await expect(page).toHaveURL(/\/meds\/new$/)
  await expect(name).toHaveValue('ngt')

  // Step 2 has a time field: React Aria's spinbutton segments (contenteditable).
  await name.fill('Metformin')
  await page.getByRole('button', { name: copy.meds.next }).click()
  await expect(heading(page)).toHaveText(copy.meds.whenTitle)
  const segment = page.getByRole('spinbutton').first()
  await segment.click()
  await page.keyboard.type('ngh')
  await expect(page).toHaveURL(/\/meds\/new$/)
  await expect(heading(page)).toHaveText(copy.meds.whenTitle)

  // The menu's own search.
  await page.keyboard.press('Control+K')
  await expect(menu(page)).toBeVisible()
  await page.keyboard.type('ngs')
  await expect(menu(page).getByRole('searchbox')).toHaveValue('ngs')
  await expect(page).toHaveURL(/\/meds\/new$/)
})

test('the open menu passes axe in both themes, has 48 px targets and no overflow at 200 % text', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-05T08:05:00+08:00'))
  await start(page)
  await seed(page, { meds: [metformin] })
  await expect(page.getByRole('region', { name: /^Next/ })).toBeVisible()
  await page.keyboard.press('Control+K')
  await expect(menu(page)).toBeVisible()
  // Every item, Do ones included: the Next card's Take and Snooze, with its labels.
  await expect(menu(page).getByRole('menuitem', { name: 'Take Metformin' })).toBeVisible()
  await expect(menu(page).getByRole('menuitem', { name: copy.today.snooze })).toBeVisible()
  await expectA11yBothThemes(page)
  await expectTargets48(page)
  await expectNoOverflowAt200(page)
  // No hints on a touch screen.
  await expect(menu(page).locator('kbd')).toHaveCount(0)
})

test('Take from the menu logs the dose with the Undo toast, as the Next card does', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-05T08:05:00+08:00'))
  await start(page)
  await seed(page, { meds: [metformin] })
  await expect(page.getByRole('region', { name: /^Next/ })).toBeVisible()
  await page.keyboard.press('Control+K')
  await expect(menu(page).getByRole('searchbox')).toBeFocused()
  await page.keyboard.type('take')
  await page.keyboard.press('Enter')
  await expect(menu(page)).toBeHidden()
  const toast = page.locator('.toast[data-open]')
  await expect(toast).toContainText('Got it. Logged at')
  await expect(toast.getByRole('button', { name: copy.common.undo })).toBeVisible()
  await expect(page.getByText(copy.today.allDone)).toBeVisible()
})

test('Settings has no keyboard shortcuts section on a touch screen', async ({ page }) => {
  await start(page, '/settings')
  await expect(page.getByRole('heading', { level: 2, name: copy.settings.dataHeading })).toBeVisible()
  await expect(page.getByRole('heading', { name: c.shortcutsHeading })).toHaveCount(0)
})

test.describe('with a mouse and a wide screen', () => {
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false })

  test('Settings lists the shortcuts with Ctrl+K, and its button opens the menu', async ({ page }) => {
    await start(page, '/settings')
    const section = page.getByRole('region', { name: c.shortcutsHeading })
    await expect(section).toBeVisible()
    await expect(section.getByText('Ctrl+K')).toBeVisible()
    await expect(section.getByText('G then T')).toBeVisible()
    const button = section.getByRole('button', { name: c.openMenu })
    await expect(button).toHaveAttribute('aria-keyshortcuts', 'Control+K')
    await button.click()
    await expect(menu(page)).toBeVisible()
    await expect(menu(page).getByRole('menuitem', { name: /^Today/ }).locator('kbd')).toHaveText('G then T')
    await expectA11yBothThemes(page)
    await expectTargets48(page)
    await expectNoOverflowAt200(page)
    await page.keyboard.press('Escape')
    await expect(button).toBeFocused()
  })
})
