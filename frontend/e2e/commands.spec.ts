import { expect, test, type Page } from '@playwright/test'
import { copy } from '../src/copy'
import type { DoseLog, Med } from '../src/domain/types'
import { SETTLE_MS } from '../src/features/doses/pressGuard'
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

/** The dose logs in the app's database, read with raw IndexedDB. */
function storedLogs(page: Page): Promise<DoseLog[]> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('tabs-meds')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const logs = await new Promise<DoseLog[]>((resolve, reject) => {
      const request = db.transaction('doseLogs', 'readonly').objectStore('doseLogs').getAll()
      request.onsuccess = () => resolve(request.result as DoseLog[])
      request.onerror = () => reject(request.error)
    })
    db.close()
    return logs
  })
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

/** Today at 08:05 with Metformin's 08:00 dose due: the Next card shows Take and Snooze. */
async function dueDose(page: Page): Promise<void> {
  await page.clock.setFixedTime(new Date('2026-12-05T08:05:00+08:00'))
  await start(page)
  await seed(page, { meds: [metformin] })
  await expect(page.getByRole('region', { name: /^Next/ })).toBeVisible()
}

test('Take from the menu, highlighted and settled, logs the dose with the Undo toast, as the Next card does', async ({ page }) => {
  await dueDose(page)
  await page.keyboard.press('Control+K')
  await expect(menu(page).getByRole('searchbox')).toBeFocused()
  const take = menu(page).getByRole('menuitem', { name: 'Take Metformin' })
  await expect(take).toBeVisible()
  await page.keyboard.type('take')
  await expect(take).toHaveAttribute('data-focused', 'true') // under the arrows
  // R120: a Take that has only just appeared in the menu can't be chosen yet.
  await page.waitForTimeout(SETTLE_MS)
  await page.keyboard.press('Enter')
  await expect(menu(page)).toBeHidden()
  const toast = page.locator('.toast[data-open]')
  await expect(toast).toContainText('Got it. Logged at')
  await expect(toast.getByRole('button', { name: copy.common.undo })).toBeVisible()
  await expect(page.getByText(copy.today.allDone)).toBeVisible()
  expect((await storedLogs(page)).map((log) => log.action)).toEqual(['taken'])
})

test('typing "take" and Enter at once takes nothing: the menu stays open (medication safety)', async ({ page }) => {
  await dueDose(page)
  await page.keyboard.press('Control+K')
  await page.keyboard.type('take')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(SETTLE_MS) // anything Enter could have started has had time to write
  await expect(menu(page)).toBeVisible()
  expect(await storedLogs(page)).toEqual([])
  await expect(page.locator('.toast[data-open]')).toHaveCount(0)
})

test('Enter with Take settled but not highlighted takes nothing: only a Go item is ever the top match', async ({ page }) => {
  await dueDose(page)
  await page.keyboard.press('Control+K')
  await expect(menu(page).getByRole('menuitem', { name: 'Take Metformin' })).toBeVisible()
  await page.waitForTimeout(SETTLE_MS) // Take is settled: only the top-match rule stands in the way
  await page.keyboard.type('take')
  await page.keyboard.press('ArrowLeft') // moves the text cursor and takes the highlight off Take
  await expect(menu(page).getByRole('menuitem', { name: 'Take Metformin' })).not.toHaveAttribute('data-focused')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(SETTLE_MS)
  await expect(menu(page)).toBeVisible()
  expect(await storedLogs(page)).toEqual([])
})

for (const gap of [0, 10, 20, 30, 40, 60, 80, 150]) {
  test(`opened from the Next card's Take, "meds" and Enter twice (${gap} ms apart) goes to Meds and takes nothing`, async ({ page }) => {
    await dueDose(page)
    const cardTake = page.getByRole('region', { name: /^Next/ }).getByRole('button', { name: 'Take Metformin' })
    await cardTake.focus()
    await page.keyboard.press('Control+K')
    await expect(menu(page).getByRole('searchbox')).toBeFocused()
    await page.keyboard.type('meds')
    await expect(menu(page).getByRole('menuitem')).toHaveText(['Meds'])
    await page.keyboard.press('Enter')
    if (gap > 0) await page.waitForTimeout(gap) // a person's double press
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/\/meds$/)
    await expect(heading(page)).toHaveText(copy.meds.title)
    await expect(heading(page)).toBeFocused()
    await page.waitForTimeout(SETTLE_MS)
    expect(await storedLogs(page)).toEqual([])
    await expect(heading(page)).toBeFocused()
  })
}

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

test.describe('while the search is still loading', () => {
  // The service worker would serve the search's chunk from its cache, past page.route.
  test.use({ serviceWorkers: 'block' })

  test('keys typed are kept: the field holds them, and the search starts from them, focused, caret at the end, the same size', async ({
    page,
  }) => {
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    await page.route(/\/assets\/CommandSearch-[^/]*\.js$/, async (route) => {
      await held
      await route.continue()
    })
    await start(page)
    await page.keyboard.press('Control+K')
    const search = menu(page).getByRole('searchbox', { name: c.search })
    await expect(search).toBeFocused()
    await expect(menu(page).getByRole('menu')).toHaveCount(0) // still loading
    // Measured at rest: the menu comes in a touch smaller, for 180 ms.
    await page.locator('.command-modal').evaluate((modal) => Promise.all(modal.getAnimations().map((animation) => animation.finished)))
    const waitingBox = (await search.boundingBox())!
    await expectA11yBothThemes(page)
    await page.keyboard.type('his')
    await page.keyboard.press('Enter') // nothing to choose yet: nothing happens
    await expect(search).toHaveValue('his')
    await expect(menu(page)).toBeVisible()

    release()
    await expect(menu(page).getByRole('menu')).toBeVisible()
    await expect(search).toHaveValue('his')
    await expect(search).toBeFocused()
    expect(await search.evaluate((input: HTMLInputElement) => [input.selectionStart, input.selectionEnd])).toEqual([3, 3])
    expect(await search.boundingBox(), 'the field where and as big as it was').toEqual(waitingBox)
    await expect(menu(page).getByRole('menuitem')).toHaveText(['History'])
    await page.keyboard.type('t') // the next key adds to the end
    await expect(search).toHaveValue('hist')
    await page.keyboard.press('Enter')
    await expect(heading(page)).toHaveText(copy.history.title)
  })

  test('a search that fails to load says so, keeps focus in the menu, and Esc closes it', async ({ page }) => {
    let fail = () => {}
    const failing = new Promise<void>((resolve) => (fail = resolve))
    await page.route(/\/assets\/CommandSearch-[^/]*\.js$/, async (route) => {
      await failing
      await route.abort()
    })
    await start(page)
    await page.keyboard.press('Control+K')
    await expect(menu(page).getByRole('searchbox', { name: c.search })).toBeFocused() // the field that waits for it

    fail()
    await expect(menu(page).getByText(c.loadFailed)).toBeVisible()
    await expect(menu(page).getByRole('button', { name: copy.common.close })).toBeFocused()
    expect(await menu(page).evaluate((dialog) => dialog.contains(document.activeElement)), 'focus in the menu').toBe(true)
    await page.keyboard.press('g') // a letter shortcut, G then H: off while the menu is open
    await page.keyboard.press('h')
    await page.keyboard.press('Escape')
    await expect(menu(page)).toHaveCount(0)
    await expect(heading(page)).toHaveText(copy.today.title) // still Today: nothing went to the page behind
  })
})
