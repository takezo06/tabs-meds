import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { copy } from '../src/copy'
import { formatFullDate, formatTime } from '../src/domain/format'
import type { DoseLog, Med } from '../src/domain/types'
import { expectScreenDoD, seed } from './helpers'

// History on Saturday, 5 December 2026 at 2:30 PM in Manila (playwright.config.ts), with the
// days since 1 December behind it.

const TODAY = '2026-12-05'
const at = (time: string, date = TODAY): number => Date.parse(`${date}T${time}:00+08:00`)
const time = (ms: number): string => formatTime(ms, 'Asia/Manila', 'device')
const day = (date: string) => formatFullDate(date, TODAY)
/** A time in a name pattern: its space may read as a plain one in an accessible name. */
const timeIn = (ms: number): string => time(ms).replace(/\s/g, '\\s')

function med(id: string, name: string, extra: Partial<Med> = {}): Med {
  return {
    id,
    name,
    amount: 1,
    unit: 'tablet',
    periods: [{ schedule: { kind: 'daily', times: ['08:00', '21:00'] }, startDate: '2026-12-01', from: 0 }],
    status: 'active',
    createdAt: 0,
    ...extra,
  }
}

const MEDS: Med[] = [
  med('metformin', 'Metformin', { look: { shape: 'oval', color: 'white' } }),
  med('ibuprofen', 'Ibuprofen', { periods: [{ schedule: { kind: 'asNeeded' }, startDate: '2026-12-01', from: 0 }] }),
]
const LOGS: DoseLog[] = [
  { id: 'log-1', medId: 'metformin', slotAt: at('08:00', '2026-12-04'), action: 'taken', at: at('08:02', '2026-12-04') },
  { id: 'log-2', medId: 'metformin', slotAt: at('21:00', '2026-12-04'), action: 'skipped', at: at('21:30', '2026-12-04') },
  { id: 'log-3', medId: 'metformin', slotAt: at('08:00', '2026-12-03'), action: 'taken', at: at('08:10', '2026-12-03') },
  { id: 'log-4', medId: 'ibuprofen', slotAt: at('15:00', '2026-12-03'), action: 'taken', at: at('15:00', '2026-12-03') },
]

/** Opens History at 2:30 PM with the meds and logs seeded. */
async function openHistory(page: Page) {
  await page.clock.setFixedTime(new Date(at('14:30')))
  await page.goto('/history')
  // R75: the app renders a moment after load (the stored theme comes first): wait for it before seeding.
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await seed(page, { meds: MEDS, doseLogs: LOGS })
  await expect(page.getByRole('heading', { level: 2, name: day('2026-12-04') })).toBeVisible()
}

test('History meets the UI Definition of Done', async ({ page }) => {
  await openHistory(page)
  await expect(page.getByRole('heading', { level: 2, name: day('2026-12-01') })).toBeVisible()

  await expectScreenDoD(page)
})

test("log last Thursday's missed 9 PM dose late from its row", async ({ page }) => {
  await openHistory(page)
  const thursday = page.getByRole('region', { name: day('2026-12-03') })
  const evening = thursday.getByRole('button', { name: new RegExp(`Metformin 1 tablet · ${timeIn(at('21:00'))} Missed`) })

  await evening.click()
  const sheet = page.getByRole('dialog', { name: copy.today.sheetTitle('Metformin', time(at('21:00'))) })
  await expect(sheet).toBeVisible()
  await expectScreenDoD(page)
  await sheet.getByRole('button', { name: copy.today.markTaken }).click()

  // The field started at now's time of day: 2:30 PM on Friday, the latest that has passed.
  await expect(thursday.getByRole('button', { name: new RegExp(`· ${timeIn(at('21:00'))} Taken ${timeIn(at('14:30'))}`) })).toBeVisible()
  await expect(page.locator('.toast[data-open]')).toContainText(copy.today.logged(time(at('14:30'))))
})

test('Export, then Printable report, opens the report with its tables and the print button', async ({ page }) => {
  await openHistory(page)

  await page.getByRole('button', { name: copy.history.export }).click()
  const sheet = page.getByRole('dialog', { name: copy.history.exportTitle })
  await expect(sheet.getByRole('radio', { name: copy.history.last30 })).toBeChecked()
  await expectScreenDoD(page)
  // No cross-fade (the DoD check leaves this on too): the sheet closes in the render that
  // changes the page, and its inert page lifts only after App focuses the new heading.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await sheet.getByRole('button', { name: copy.history.printableReport }).click()

  await expect(page).toHaveURL('/history/report?range=30')
  await expect(page.getByRole('heading', { level: 1, name: copy.history.reportTitle })).toBeFocused()
  await expect(page.getByRole('button', { name: copy.history.print })).toBeVisible()
  await expect(page.getByRole('table').first()).toBeVisible()
  await expect(page.getByRole('table')).toHaveCount(4) // 1 to 4 December
  await expectScreenDoD(page)
})

test('Export, then CSV file, downloads the file with the BOM and the header', async ({ page }) => {
  await openHistory(page)

  await page.getByRole('button', { name: copy.history.export }).click()
  const sheet = page.getByRole('dialog', { name: copy.history.exportTitle })
  const downloading = page.waitForEvent('download')
  await sheet.getByRole('button', { name: copy.history.csvFile }).click()
  const download = await downloading

  expect(download.suggestedFilename()).toBe(copy.history.fileName(TODAY))
  const csv = await readFile(await download.path(), 'utf8')
  expect(csv.startsWith(`${String.fromCharCode(0xfeff)}Date,Scheduled time,Med,Amount,Status,Taken at\r\n`)).toBe(true)
  expect(csv).toContain(',Ibuprofen,1 tablet,As needed,')
  await expect(page.locator('.toast[data-open]')).toContainText(copy.history.saved(copy.history.fileName(TODAY)))
})
