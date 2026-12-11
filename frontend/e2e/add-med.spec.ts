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

/**
 * Presses Tab (or Shift+Tab) until `target` has focus, as a keyboard user would, and
 * fails if it never does.
 */
async function tabTo(page: Page, target: ReturnType<Page['getByRole']>, key: 'Tab' | 'Shift+Tab' = 'Tab') {
  for (let presses = 0; presses < 40; presses++) {
    if (await target.evaluate((element) => element === document.activeElement)) return
    await page.keyboard.press(key)
  }
  await expect(target).toBeFocused()
}

test('adds a med with the keyboard only, and every few hours and as needed meet the checks', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-11T09:20:00+08:00'))
  await page.goto('/meds/new')
  await expect(heading(page)).toBeVisible() // the app renders a moment after load (ruling R75)

  // Step 1: the name has focus; type it, + once, then the next unit with the arrow keys.
  await expect(page.getByRole('textbox', { name: t.name })).toBeFocused()
  await page.keyboard.type('Ibuprofen')
  await tabTo(page, page.getByRole('button', { name: t.more }))
  await page.keyboard.press('Enter')
  await expect(page.getByRole('group', { name: t.amount }).getByRole('status')).toHaveText('1½ tablets')
  await tabTo(page, page.getByRole('radio', { name: t.units.tablet }))
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('radio', { name: t.units.capsule })).toBeChecked()
  await tabTo(page, page.getByRole('button', { name: t.next }))
  await page.keyboard.press('Enter')

  // Step 2: every few hours, then as needed, each with the checks.
  await expect(heading(page)).toHaveText(t.whenTitle)
  await expect(heading(page)).toBeFocused()
  await tabTo(page, page.getByRole('radio', { name: t.kinds.daily }))
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('radio', { name: t.kinds.interval })).toBeChecked()
  await expect(page.getByRole('group', { name: t.everyHours }).getByRole('status')).toHaveText(t.hours(8))
  await expectScreenDoD(page)
  await tabTo(page, page.getByRole('radio', { name: t.kinds.interval }), 'Shift+Tab')
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('radio', { name: t.kinds.asNeeded })).toBeChecked()
  await expectScreenDoD(page)
  await tabTo(page, page.getByRole('textbox', { name: t.note }))
  await page.keyboard.type('for pain')
  await page.keyboard.press('Enter') // the form's Next
  await expect(heading(page)).toHaveText(t.lookTitle)

  // Step 3: the arrow keys move to and pick a shape; Space picks the focused color.
  await tabTo(page, page.getByRole('radio', { name: t.shapes.round }))
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('radio', { name: t.shapes.oval })).toBeChecked()
  await tabTo(page, page.getByRole('radio', { name: copy.format.colors.white }))
  await page.keyboard.press('Space')
  await expect(page.getByRole('radio', { name: copy.format.colors.white })).toBeChecked()
  await tabTo(page, page.getByRole('button', { name: t.save }))
  await page.keyboard.press('Enter')

  await expect(page.getByText(t.added('Ibuprofen'))).toBeVisible()
  await expect(page).toHaveURL(/\/today$/)
  const [med] = await storedMeds(page)
  expect(med).toMatchObject({
    name: 'Ibuprofen',
    amount: 1.5,
    unit: 'capsule',
    note: 'for pain',
    look: { shape: 'oval', color: 'white' },
    periods: [{ schedule: { kind: 'asNeeded' }, startDate: '2026-12-11' }],
  })
})
