import { expect, test, type Page } from '@playwright/test'
import { copy } from '../src/copy'
import type { DoseLog, Med } from '../src/domain/types'
import { expectScreenDoD, seed } from './helpers'

// The Meds list and the edit page (Task D2), with the UI Definition of Done, step 3, on
// the list and on the edit page of an active and of a finished med; and Delete, whose
// Undo brings the med back from the list it lands on.

const t = copy.meds

const metformin: Med = {
  id: 'med-metformin',
  name: 'Metformin',
  amount: 1,
  unit: 'tablet',
  note: 'after breakfast',
  look: { shape: 'oval', color: 'white' },
  periods: [{ schedule: { kind: 'daily', times: ['08:00', '20:00'] }, startDate: '2026-12-01', from: 0 }],
  status: 'active',
  createdAt: 0,
}
const amlodipine: Med = {
  ...metformin,
  id: 'med-amlodipine',
  name: 'Amlodipine',
  note: undefined,
  look: { shape: 'round', color: 'yellow' },
  periods: [{ schedule: { kind: 'weekdays', days: [1, 3, 5], times: ['13:00'] }, startDate: '2026-12-01', from: 0 }],
}
const ibuprofen: Med = {
  ...metformin,
  id: 'med-ibuprofen',
  name: 'Ibuprofen',
  amount: 1.5,
  unit: 'capsule',
  note: undefined,
  look: { shape: 'capsule', color: 'red' },
  periods: [{ schedule: { kind: 'asNeeded' }, startDate: '2026-12-01', from: 0 }],
}
const amoxicillin: Med = {
  ...metformin,
  id: 'med-amoxicillin',
  name: 'Amoxicillin',
  unit: 'capsule',
  note: undefined,
  look: undefined,
  status: 'finished',
  periods: [
    {
      schedule: { kind: 'interval', everyHours: 8, startTime: '06:00' },
      startDate: '2026-12-01',
      endDate: '2026-12-07',
      from: 0,
      to: Date.parse('2026-12-08T00:00:00+08:00'),
    },
  ],
}
const meds = [metformin, amlodipine, ibuprofen, amoxicillin]
const slotAt = Date.parse('2026-12-10T08:00:00+08:00')
const log: DoseLog = { id: 'log-1', medId: metformin.id, slotAt, action: 'taken', at: slotAt }

const heading = (page: Page) => page.getByRole('heading', { level: 1 })
const section = (page: Page, name: string) => page.getByRole('region', { name })

async function openWithData(page: Page, path: string) {
  // 10:00 on Friday 11 December 2026 in Manila.
  await page.clock.setFixedTime(new Date('2026-12-11T10:00:00+08:00'))
  await page.goto(path)
  await expect(heading(page)).toBeVisible() // the app renders a moment after load (ruling R75)
  await seed(page, { meds, doseLogs: [log] })
  await expect(heading(page)).toBeVisible()
}

test('the Meds list shows Active, As needed and Finished, and meets the UI DoD', async ({ page }) => {
  await openWithData(page, '/meds')

  await expect(heading(page)).toHaveText(t.title)
  await expect(section(page, t.active).getByRole('link')).toHaveCount(2)
  await expect(section(page, t.active).getByRole('link').first()).toContainText('Amlodipine')
  await expect(section(page, t.asNeeded).getByRole('link')).toContainText('Ibuprofen')
  await expect(section(page, t.finished).getByRole('link')).toContainText('Amoxicillin')
  await expect(page.getByRole('button', { name: t.restartMed('Amoxicillin') })).toBeVisible()
  await expectScreenDoD(page)
})

test('the empty Meds list offers Add a med, and meets the UI DoD', async ({ page }) => {
  await page.goto('/meds')
  await expect(page.getByText(t.empty)).toBeVisible()
  await expectScreenDoD(page)

  await page.getByRole('button', { name: t.addMed }).click()
  await expect(heading(page)).toHaveText(t.whatTitle)
})

test('the edit page of an active med meets the UI DoD', async ({ page }) => {
  await openWithData(page, '/meds')
  await section(page, t.active).getByRole('link', { name: /Metformin/ }).click()

  await expect(heading(page)).toHaveText('Metformin')
  await expect(page.getByRole('textbox', { name: t.name })).toHaveValue('Metformin')
  await expect(page.getByRole('button', { name: t.finish('Metformin') })).toBeVisible()
  await expectScreenDoD(page)

  // Enter in a text field saves, as in any form.
  await page.getByRole('textbox', { name: t.name }).fill('Metformin XR')
  await page.getByRole('textbox', { name: t.name }).press('Enter')
  await expect(page).toHaveURL('/meds')
  await expect(page.getByRole('status').filter({ hasText: t.saved })).toBeVisible()
  await expect(section(page, t.active).getByRole('link', { name: /Metformin XR/ })).toBeVisible()
})

test('the edit page of a finished med has Restart in place of the schedule, and meets the UI DoD', async ({ page }) => {
  await openWithData(page, `/meds/${amoxicillin.id}`)

  await expect(heading(page)).toHaveText('Amoxicillin')
  await expect(page.getByText(t.finishedLine)).toBeVisible()
  await expect(page.getByRole('radiogroup', { name: t.howOften })).toHaveCount(0)
  await expectScreenDoD(page)

  await page.getByRole('button', { name: t.restart, exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: t.restarted('Amoxicillin') })).toBeVisible()
  await expect(page.getByRole('radiogroup', { name: t.howOften })).toBeVisible()
})

test('Delete goes back to Meds, and Undo there brings the med back', async ({ page }) => {
  await openWithData(page, `/meds/${metformin.id}`)

  await page.getByRole('button', { name: t.deleteMed('Metformin') }).click()

  await expect(page).toHaveURL('/meds')
  await expect(page.getByRole('status').filter({ hasText: t.deleted('Metformin') })).toBeVisible()
  await expect(section(page, t.active).getByRole('link')).toHaveCount(1)
  await expectScreenDoD(page) // with the toast that stays showing

  await page.getByRole('button', { name: copy.common.undo }).click()

  await expect(section(page, t.active).getByRole('link')).toHaveCount(2)
  await section(page, t.active).getByRole('link', { name: /Metformin/ }).click()
  await expect(page.getByRole('textbox', { name: t.name })).toHaveValue('Metformin')
})
