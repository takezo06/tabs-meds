import { expect, test, type Page } from '@playwright/test'
import type { DoseLog, Med, Snooze } from '../src/domain/types'
import { expectScreenDoD, seed } from './helpers'

/** Everything in the app's database, read with raw IndexedDB. */
function readDatabase(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('tabs-meds')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const names = ['meds', 'doseLogs', 'snoozes', 'settings', 'outbox']
    const tx = db.transaction(names, 'readonly')
    const rows = await Promise.all(
      names.map(
        (name) =>
          new Promise<unknown[]>((resolve, reject) => {
            const request = tx.objectStore(name).getAll()
            request.onsuccess = () => resolve(request.result)
            request.onerror = () => reject(request.error)
          }),
      ),
    )
    db.close()
    return Object.fromEntries(names.map((name, i) => [name, rows[i]]))
  })
}

test('tab links switch screens in place, focus the new heading, and both screens meet the UI DoD', async ({ page }) => {
  await page.goto('/')
  const tabs = page.getByRole('navigation', { name: 'Main' })
  await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible()
  await expect(tabs.getByRole('link', { name: 'Today' })).toHaveAttribute('aria-current', 'page')
  await expectScreenDoD(page)

  await page.evaluate(() => {
    Object.assign(window, { sameDocument: true }) // gone if the click loaded a new page
  })
  await tabs.getByRole('link', { name: 'Meds' }).click()

  await expect(page).toHaveURL('/meds')
  await expect(page.getByRole('heading', { level: 1, name: 'Meds' })).toBeFocused()
  await expect(tabs.getByRole('link', { name: 'Meds' })).toHaveAttribute('aria-current', 'page')
  await expect(tabs.getByRole('link', { name: 'Today' })).not.toHaveAttribute('aria-current')
  expect(await page.evaluate(() => 'sameDocument' in window), 'the tab link must not load a new page').toBe(true)
  await expectScreenDoD(page)

  await page.goBack()
  await expect(page).toHaveURL('/')
  await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeFocused()
})

test('seed writes rows straight into the app database', async ({ page }) => {
  const slotAt = Date.parse('2026-12-05T08:00:00+08:00')
  const med: Med = {
    id: 'med-1',
    name: 'Metformin',
    amount: 1,
    unit: 'tablet',
    periods: [{ schedule: { kind: 'daily', times: ['08:00'] }, startDate: '2026-12-01', from: 0 }],
    status: 'active',
    createdAt: 0,
  }
  const log: DoseLog = { id: 'log-1', medId: med.id, slotAt, action: 'taken', at: slotAt + 2 * 60_000 }
  const snooze: Snooze = { id: 'snooze-1', medId: med.id, slotAt: slotAt + 86_400_000, fireAt: slotAt + 86_400_000 + 600_000 }

  await page.goto('/')
  await seed(page, { meds: [med], doseLogs: [log], snoozes: [snooze], settings: { theme: 'dark', timeFormat: '24h' } })

  await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible()
  expect(await readDatabase(page)).toEqual({
    meds: [med],
    doseLogs: [log],
    snoozes: [snooze],
    settings: [
      { key: 'theme', value: 'dark' },
      { key: 'timeFormat', value: '24h' },
    ],
    outbox: [],
  })
})
