import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { copy } from '../src/copy'
import { formatShortDate } from '../src/domain/format'
import type { DoseLog, Med } from '../src/domain/types'
import { expectScreenDoD, seed } from './helpers'

// Settings (Task F1): UI Definition of Done, step 3, with data and with a restore
// error open; a backup saved and restored for real; and the stored theme, which
// main.tsx applies before the first render and keeps following afterwards.

const s = copy.settings

const med: Med = {
  id: 'med-1',
  name: 'Metformin',
  amount: 1,
  unit: 'tablet',
  periods: [{ schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-12-01', from: 0 }],
  status: 'active',
  createdAt: 0,
}
const slotAt = Date.parse('2026-12-05T08:00:00+08:00')
const log: DoseLog = { id: 'log-1', medId: med.id, slotAt, action: 'taken', at: slotAt }

/** Today's date in Asia/Manila (the tests' zone), as "YYYY-MM-DD". */
const manilaToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date())

async function openSettings(page: Page) {
  await expect(page.getByRole('heading', { level: 1, name: s.title })).toBeVisible()
  await expect(page.getByText(s.reminderState.unsupported)).toBeVisible()
}

/** Picks a file through Restore from file, as the phone's file picker would. */
async function restoreFile(page: Page, text: string) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: s.restore }).click()])
  await chooser.setFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(text) })
}

test('Settings meets the UI DoD, with data and with a restore error showing', async ({ page }) => {
  await page.goto('/settings')
  await seed(page, { meds: [med], doseLogs: [log] })
  await openSettings(page)
  await expectScreenDoD(page)

  await restoreFile(page, 'not a backup')

  await expect(page.getByRole('status').filter({ hasText: s.restoreFailed.not_json })).toBeVisible()
  await expectScreenDoD(page)
})

test('a saved backup restores after Delete all data', async ({ page }) => {
  await page.goto('/settings')
  await seed(page, { meds: [med], doseLogs: [log] })
  await openSettings(page)

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: s.saveBackup }).click(),
  ])
  expect(download.suggestedFilename()).toBe(`tabs-meds-backup-${manilaToday()}.json`)
  const text = await readFile(await download.path(), 'utf8')
  expect(JSON.parse(text)).toMatchObject({ app: 'tabs-meds', version: 1, meds: [med], doseLogs: [log] })

  await page.getByRole('button', { name: s.deleteAll }).click()
  await expect(page.getByText(s.deleted)).toBeVisible()
  await page.getByRole('button', { name: copy.common.close }).click()
  await expect(page.getByRole('button', { name: s.restore })).toBeEnabled()

  await restoreFile(page, text)

  await expect(page.getByText(s.restored(1, 1, formatShortDate(manilaToday(), manilaToday())))).toBeVisible()
  await page.getByRole('navigation', { name: copy.nav.label }).getByRole('link', { name: copy.nav.meds }).click()
  await expect(page).toHaveURL('/meds')
})

test('the stored theme shows from the first render, and follows an Undo pressed on another screen', async ({ page }) => {
  // Notes the theme at the moment the app first puts anything on screen.
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      const root = document.getElementById('root')
      if (root && root.childElementCount > 0) {
        Object.assign(window, { firstRenderTheme: document.documentElement.dataset.theme ?? 'none' })
        observer.disconnect()
      }
    })
    observer.observe(document, { childList: true, subtree: true })
  })
  await page.goto('/settings')
  await seed(page, { meds: [med], settings: { theme: 'dark' } })
  await openSettings(page)

  expect(await page.evaluate(() => (window as { firstRenderTheme?: string }).firstRenderTheme)).toBe('dark')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(page.getByRole('radio', { name: s.themeDark })).toBeChecked()

  // A wipe resets the theme to System, so the page follows the phone again.
  await page.getByRole('button', { name: s.deleteAll }).click()
  await expect(page.getByText(s.deleted)).toBeVisible()
  await expect(page.locator('html')).not.toHaveAttribute('data-theme')

  await page.getByRole('navigation', { name: copy.nav.label }).getByRole('link', { name: copy.nav.today }).click()
  await expect(page).toHaveURL('/today')
  await page.getByRole('button', { name: copy.common.undo }).click()

  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
})

test('the theme choice applies at once and stays after a reload', async ({ page }) => {
  await page.goto('/settings')
  await openSettings(page)

  await page.getByText(s.themeLight, { exact: true }).click() // the card: the radio itself is hidden under it
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await expect(page.getByRole('radio', { name: s.themeLight })).toBeChecked() // shown from the store: it is saved

  await page.reload()
  await openSettings(page)
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await expect(page.getByRole('radio', { name: s.themeLight })).toBeChecked()
})
