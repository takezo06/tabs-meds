import { expect, test, type Page } from '@playwright/test'
import { copy } from '../src/copy'
import type { Med } from '../src/domain/types'
import { expectScreenDoD } from './helpers'

// Add a med (Task D1): the three steps from /meds/new to Today, with the UI Definition
// of Done, step 3, on each step. Today's own "Add your first med" button is Task E1's.

const t = copy.meds

/** The meds in the app's database, read with raw IndexedDB. */
function storedMeds(page: Page): Promise<Med[]> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('tabs-meds')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const meds = await new Promise<Med[]>((resolve, reject) => {
      const request = db.transaction('meds', 'readonly').objectStore('meds').getAll()
      request.onsuccess = () => resolve(request.result as Med[])
      request.onerror = () => reject(request.error)
    })
    db.close()
    return meds
  })
}

const heading = (page: Page) => page.getByRole('heading', { level: 1 })

test('adds a med in three steps and lands on Today with a toast', async ({ page }) => {
  // 09:20 on Friday 11 December 2026 in Manila: new times start at 10:00.
  await page.clock.setFixedTime(new Date('2026-12-11T09:20:00+08:00'))
  await page.goto('/meds/new')
  await expect(heading(page)).toBeVisible() // the app renders a moment after load (ruling R75)

  // Step 1: what.
  await expect(heading(page)).toHaveText(t.whatTitle)
  await expect(page.getByText(t.step(1, 3))).toBeVisible()
  const name = page.getByRole('textbox', { name: t.name })
  await expect(name).toBeFocused()
  await expectScreenDoD(page)
  await name.fill('Metformin')
  await page.getByRole('button', { name: t.more }).click()
  await expect(page.getByRole('group', { name: t.amount }).getByRole('status')).toHaveText('1½ tablets')
  await page.getByRole('button', { name: t.next }).click()

  // Step 2: when. Some days, with every control of the step open for the checks.
  await expect(heading(page)).toHaveText(t.whenTitle)
  await expect(heading(page)).toBeFocused()
  await page.getByText(t.kinds.weekdays, { exact: true }).click()
  await page.getByText(copy.format.weekdaysShort[1], { exact: true }).click() // Mon
  await page.getByText(copy.format.weekdaysShort[4], { exact: true }).click() // Thu
  await expect(page.getByRole('checkbox', { name: 'Monday' })).toBeChecked()
  await page.getByRole('button', { name: t.addTime }).click()
  await page.getByRole('textbox', { name: t.note }).fill('after breakfast')
  await page.getByRole('button', { name: t.changeStart }).click()
  await page.getByText(t.stopOnDate, { exact: true }).click()
  await expectScreenDoD(page)
  // The last day is not filled in yet: Next says so next to it and stays.
  await page.getByRole('button', { name: t.next }).click()
  await expect(page.getByText(t.errors.endDate)).toBeVisible()
  await expect(heading(page)).toHaveText(t.whenTitle)
  await expectScreenDoD(page)
  const end = page.getByRole('group', { name: t.endDate })
  await expect(end.getByRole('spinbutton').first()).toBeFocused()
  await page.keyboard.type('12312026')
  await page.getByRole('button', { name: t.next }).click()

  // Step 3: how it looks.
  await expect(heading(page)).toHaveText(t.lookTitle)
  await page.getByText(t.shapes.oval, { exact: true }).click()
  await page.getByText(copy.format.colors.white, { exact: true }).click()
  await expect(page.getByRole('img', { name: 'White oval tablet' })).toBeVisible()
  await expectScreenDoD(page)
  await page.getByRole('button', { name: t.save }).click()

  await expect(page.getByText(t.added('Metformin'))).toBeVisible()
  await expect(page).toHaveURL(/\/today$/)
  const meds = await storedMeds(page)
  expect(meds).toHaveLength(1)
  expect(meds[0]).toMatchObject({
    name: 'Metformin',
    amount: 1.5,
    unit: 'tablet',
    note: 'after breakfast',
    look: { shape: 'oval', color: 'white' },
    status: 'active',
    periods: [
      {
        schedule: { kind: 'weekdays', days: [1, 4], times: ['10:00', '11:00'] },
        startDate: '2026-12-11',
        endDate: '2026-12-31',
      },
    ],
  })
})

test('shows an error next to the name on Next, never a dialog, and passes the checks with it', async ({ page }) => {
  await page.goto('/meds/new')
  await expect(heading(page)).toBeVisible() // the app renders a moment after load (ruling R75)
  await page.getByRole('button', { name: t.next }).click()

  const name = page.getByRole('textbox', { name: t.name })
  await expect(name).toBeFocused()
  await expect(name).toHaveAttribute('aria-invalid', 'true')
  await expect(page.getByText(t.errors.name)).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expectScreenDoD(page)
})
