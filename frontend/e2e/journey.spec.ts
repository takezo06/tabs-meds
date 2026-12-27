import { readFile } from 'node:fs/promises'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { copy } from '../src/copy'
import { formatAmount, formatFullDate, formatTime } from '../src/text/format'
import { expectA11yBothThemes } from './helpers'

// Phase 1, end to end (Task P1): one person's first day and the next morning, on the real app
// with nothing seeded. The page's clock is Playwright's (installed before the first page load,
// then moved forward), the zone Asia/Manila (playwright.config.ts). axe, in both themes, on
// every screen on the way.
//
// Day one is Friday 11 December 2026:
// - Metformin, every day at 08:00 and 21:00 (1 tablet).
// - Amoxicillin, every 8 hours from 06:00 for 3 days, to Sunday 13 December (1 capsule): its
//   slots are 06:00, 14:00 and 22:00. Added at 07:45, today's 06:00 dose is before the med
//   existed, so day one holds 4 doses.
// The 08:00 reminder group really holds Metformin alone: no slot of the day is shared, so the
// banner at 08:00 names Metformin (one banner, once), and the Next card's button is Take, not
// Take all. Amoxicillin's 14:00 dose gets its own banner.

const DAY_ONE = '2026-12-11'
const DAY_TWO = '2026-12-12'
const TZ = 'Asia/Manila'
const at = (time: string, date = DAY_ONE): number => Date.parse(`${date}T${time}:00+08:00`)
const time = (ms: number): string => formatTime(ms, TZ, 'device')
/** A time inside an accessible-name pattern: its no-break space may read as a plain one there. */
const timeIn = (ms: number): string => time(ms).replace(/\s/g, '\\s')

const METFORMIN_AMOUNT = formatAmount(1, 'tablet')
const AMOXICILLIN_AMOUNT = formatAmount(1, 'capsule')

/** Moves the page's clock forward to `target`, firing the timers due on the way (the app's 30 s tick among them). */
async function jumpTo(page: Page, target: number) {
  const now = await page.evaluate(() => Date.now())
  await page.clock.fastForward(target - now)
}

/** The page's own time: what a toast's "Logged at" reads. */
const pageNow = (page: Page) => page.evaluate(() => Date.now())

/**
 * Clicks `target` within one known minute and returns the page's time just before the click, which
 * a "Logged at" toast or a Taken chip then shows. Within 5 s of the next minute, the clock first
 * moves on to just past it, so the click never lands across a minute boundary.
 */
async function clickInOneMinute(page: Page, target: ReturnType<Page['getByRole']>): Promise<number> {
  let now = await pageNow(page)
  const intoMinute = now % 60_000
  if (intoMinute > 55_000) {
    await page.clock.fastForward(60_000 - intoMinute + 1_000)
    now = await pageNow(page)
  }
  await target.click()
  return now
}

const heading = (page: Page) => page.getByRole('heading', { level: 1 })
const toast = (page: Page) => page.locator('.toast[data-open]')
const banners = (page: Page) => page.locator('.reminder').getByRole('region')
const progress = (page: Page, taken: number, total: number) =>
  page.getByRole('progressbar', { name: copy.today.progress(taken, total) })
const tab = (page: Page, name: string) => page.getByRole('navigation', { name: copy.nav.label }).getByRole('link', { name })

/** axe (wcag2a, wcag2aa) on the page as it is, in the theme the app shows: for a stored Dark theme. */
async function expectA11yAsShown(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
  expect(violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([])
}

/** Types a time into a time field: its first part, then the digits and a or p, as on a phone keyboard. */
async function typeTime(page: Page, field: ReturnType<Page['getByRole']>, keys: string) {
  await field.getByRole('spinbutton').first().click()
  await page.keyboard.type(keys)
}

test('phase 1: add two meds, take, undo, reload, offline, the missed screen, history, CSV and dark', async ({ page, context }) => {
  test.slow() // one long story: every screen, each checked with axe in both themes

  // A fresh app at 07:45 on day one.
  await page.clock.install({ time: new Date(at('07:45')) })
  await page.goto('/')
  await expect(heading(page)).toBeVisible() // R75: the app renders a moment after load
  await expect(heading(page)).toHaveText(copy.today.title)
  await expect(page.getByText(copy.today.empty)).toBeVisible()
  await expectA11yBothThemes(page)

  // Metformin, from Today's own button: every day at 8:00 AM (the first free hour) and 9:00 PM.
  await page.getByRole('button', { name: copy.today.addFirst }).click()
  await expect(heading(page)).toHaveText(copy.meds.whatTitle)
  await page.getByRole('textbox', { name: copy.meds.name }).fill('Metformin')
  await expectA11yBothThemes(page)
  await page.getByRole('button', { name: copy.meds.next }).click()

  await expect(heading(page)).toHaveText(copy.meds.whenTitle)
  await expect(page.getByRole('radio', { name: copy.meds.kinds.daily })).toBeChecked()
  const times = page.getByRole('group', { name: copy.meds.times })
  await expect(times.getByRole('group', { name: copy.meds.time(null) }).getByRole('spinbutton')).toHaveText(['8', '00', 'AM'])
  await page.getByRole('button', { name: copy.meds.addTime }).click()
  await typeTime(page, times.getByRole('group', { name: copy.meds.time(2) }), '900p')
  await expect(times.getByRole('group', { name: copy.meds.time(2) }).getByRole('spinbutton')).toHaveText(['9', '00', 'PM'])
  await expectA11yBothThemes(page)
  await page.getByRole('button', { name: copy.meds.next }).click()

  await expect(heading(page)).toHaveText(copy.meds.lookTitle)
  await page.getByText(copy.meds.shapes.oval, { exact: true }).click()
  await page.getByText(copy.format.colors.white, { exact: true }).click()
  await expectA11yBothThemes(page)
  await page.getByRole('button', { name: copy.meds.save }).click()
  await expect(toast(page)).toContainText(copy.meds.added('Metformin'))
  await expect(heading(page)).toHaveText(copy.today.title)

  // Amoxicillin, from the Meds list: capsules, every 8 hours from 6:00 AM, last day Sunday 13 December.
  await tab(page, copy.nav.meds).click()
  await expect(heading(page)).toHaveText(copy.meds.title)
  await expect(page.getByRole('link', { name: /^Metformin/ })).toBeVisible()
  await expectA11yBothThemes(page)
  await page.getByRole('button', { name: copy.meds.addMed }).click()
  await expect(heading(page)).toHaveText(copy.meds.whatTitle)
  await page.getByRole('textbox', { name: copy.meds.name }).fill('Amoxicillin')
  await page.getByText(copy.meds.units.capsule, { exact: true }).click()
  await page.getByRole('button', { name: copy.meds.next }).click()

  await expect(heading(page)).toHaveText(copy.meds.whenTitle)
  await page.getByText(copy.meds.kinds.interval, { exact: true }).click()
  await expect(page.getByRole('group', { name: copy.meds.everyHours }).getByRole('status')).toHaveText(copy.meds.hours(8))
  await typeTime(page, page.getByRole('group', { name: copy.meds.firstDose }), '600a')
  await page.getByText(copy.meds.stopOnDate, { exact: true }).click()
  await typeTime(page, page.getByRole('group', { name: copy.meds.endDate }), '12132026')
  await expectA11yBothThemes(page)
  await page.getByRole('button', { name: copy.meds.next }).click()

  await expect(heading(page)).toHaveText(copy.meds.lookTitle)
  await page.getByRole('button', { name: copy.meds.skip }).click()
  await expect(toast(page)).toContainText(copy.meds.added('Amoxicillin'))
  await expect(heading(page)).toHaveText(copy.today.title)

  // Today before 8:00: four doses, Metformin's next.
  await expect(progress(page, 0, 4)).toBeVisible()
  await expect(page.getByRole('region', { name: copy.today.next(time(at('08:00'))) })).toContainText('Metformin')
  await expect(banners(page)).toHaveCount(0)

  // 8:00 AM: one banner, for the 08:00 group, which holds Metformin alone (see the top).
  await jumpTo(page, at('08:00') + 5_000)
  await expect(banners(page)).toHaveCount(1)
  const banner = page.getByRole('region', { name: copy.today.timeFor('Metformin', METFORMIN_AMOUNT) })
  await expect(banner).toBeVisible()
  await expectA11yBothThemes(page)

  // Take on the banner, then Undo on its toast.
  const bannerTakenAt = await clickInOneMinute(page, banner.getByRole('button', { name: copy.today.take }))
  await expect(toast(page)).toContainText(copy.today.logged(time(bannerTakenAt)))
  await expect(progress(page, 1, 4)).toBeVisible()
  await expect(banners(page)).toHaveCount(0)
  await toast(page).getByRole('button', { name: copy.common.undo }).click()
  await expect(progress(page, 0, 4)).toBeVisible()

  // The banner showed once: a minute on, with the dose open again, it does not come back.
  await jumpTo(page, (await pageNow(page)) + 60_000)
  await expect(page.getByRole('button', { name: new RegExp(`^Metformin ${METFORMIN_AMOUNT} .*${copy.status.due}`) })).toBeVisible()
  await expect(banners(page)).toHaveCount(0)

  // Take again, from the Next card: one med in the group, so its button is Take.
  const next = page.getByRole('region', { name: copy.today.next(time(at('08:00'))) })
  await expect(next.getByRole('button', { name: copy.today.takeAll })).toHaveCount(0)
  const takenAt = await clickInOneMinute(page, next.getByRole('button', { name: new RegExp(`^${copy.today.take}`) }))
  await expect(progress(page, 1, 4)).toBeVisible()

  // Reload: the log survives. Phase 1 has no service worker yet (H1 is phase 2), so a reload
  // while offline cannot load the page at all; the reload is online, then the already-open app
  // goes offline. The real offline start is H1's test.
  await page.reload()
  await expect(heading(page)).toHaveText(copy.today.title)
  await expect(progress(page, 1, 4)).toBeVisible()
  const metforminMorning = page.getByRole('button', {
    name: new RegExp(`^Metformin ${METFORMIN_AMOUNT} ${copy.status.taken} ${timeIn(takenAt)}`),
  })
  await expect(metforminMorning).toBeVisible()

  // Offline, the open app still shows the logs, and Take still works: 2:00 PM, Amoxicillin's banner.
  await context.setOffline(true)
  await expect(metforminMorning).toBeVisible()
  await jumpTo(page, at('14:00') + 5_000)
  const afternoon = page.getByRole('region', { name: copy.today.timeFor('Amoxicillin', AMOXICILLIN_AMOUNT) })
  await expect(banners(page)).toHaveCount(1)
  const afternoonTakenAt = await clickInOneMinute(page, afternoon.getByRole('button', { name: copy.today.take }))
  await expect(toast(page)).toContainText(copy.today.logged(time(afternoonTakenAt)))
  await expect(progress(page, 2, 4)).toBeVisible()
  await expect(metforminMorning).toBeVisible()
  await context.setOffline(false)

  // The next morning at 10:00 the app opens on the missed screen: 9 PM and 10 PM of day one,
  // 6 AM and 8 AM of day two. Focus is on the heading that names the first one.
  await jumpTo(page, at('10:00', DAY_TWO))
  await page.reload()
  const missedHeading = page.getByRole('heading', { level: 1, name: copy.missed.youMissed(time(at('21:00'))) })
  await expect(missedHeading).toBeVisible()
  await expect(page).toHaveURL('/missed')
  await expect(missedHeading).toBeFocused()
  // A reading place, not a control: no focus ring around the heading (P1 design review).
  await expect(missedHeading).toHaveCSS('outline-style', 'none')
  await expect(page.getByText(copy.missed.position(1, 4))).toBeVisible()
  await expect(page.getByText('Metformin', { exact: true })).toBeVisible()
  await expectA11yBothThemes(page)

  // Review later: back to Today, not asked again.
  await page.getByRole('button', { name: copy.missed.reviewLater }).click()
  await expect(heading(page)).toHaveText(copy.today.title)
  await expect(page).toHaveURL('/today')

  // History shows yesterday: what was taken and what was missed.
  await tab(page, copy.nav.history).click()
  await expect(heading(page)).toHaveText(copy.history.title)
  const yesterday = page.getByRole('region', { name: formatFullDate(DAY_ONE, DAY_TWO) })
  await expect(yesterday).toBeVisible()
  await expect(yesterday.getByText(copy.history.progress(2, 4))).toBeVisible()
  const row = (words: string) => yesterday.getByRole('button', { name: new RegExp(`^${words}`) })
  // Taken near its time: only when it was taken. Missed: when it was due.
  await expect(row(`Metformin ${METFORMIN_AMOUNT} ${copy.status.taken} ${timeIn(takenAt)}`)).toBeVisible()
  await expect(row(`Amoxicillin ${AMOXICILLIN_AMOUNT} ${copy.status.taken} ${timeIn(afternoonTakenAt)}`)).toBeVisible()
  await expect(row(`Metformin ${METFORMIN_AMOUNT} · ${timeIn(at('21:00'))} ${copy.status.missed}`)).toBeVisible()
  await expect(row(`Amoxicillin ${AMOXICILLIN_AMOUNT} · ${timeIn(at('22:00'))} ${copy.status.missed}`)).toBeVisible()
  await expectA11yBothThemes(page)

  // Export, CSV file: the download, its name, the BOM and the header, and both meds.
  await page.getByRole('button', { name: copy.history.export }).click()
  const sheet = page.getByRole('dialog', { name: copy.history.exportTitle })
  await expect(sheet).toBeVisible()
  await expectA11yBothThemes(page)
  const downloading = page.waitForEvent('download')
  await sheet.getByRole('button', { name: copy.history.csvFile }).click()
  const download = await downloading
  expect(download.suggestedFilename()).toBe(copy.history.fileName(DAY_TWO))
  const csv = await readFile(await download.path(), 'utf8')
  expect(csv.startsWith(`${String.fromCharCode(0xfeff)}${copy.history.csvHeader.join(',')}\r\n`)).toBe(true)
  expect(csv).toContain(`,Metformin,${METFORMIN_AMOUNT},${copy.status.taken},`)
  expect(csv).toContain(`,Amoxicillin,${AMOXICILLIN_AMOUNT},${copy.status.missed},`)
  await expect(toast(page)).toContainText(copy.history.saved(copy.history.fileName(DAY_TWO)))

  // Settings: checked in both themes as System, then Dark, which applies at once and is checked as shown.
  await tab(page, copy.nav.settings).click()
  await expect(heading(page)).toHaveText(copy.settings.title)
  await expect(page.getByText(copy.settings.version('0.1.0'))).toBeVisible()
  await expectA11yBothThemes(page)
  await page.getByText(copy.settings.themeDark, { exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(page.getByRole('radio', { name: copy.settings.themeDark })).toBeChecked()
  await expectA11yAsShown(page)

  // Dark stays: Today after a reload is dark too.
  await tab(page, copy.nav.today).click()
  await page.reload()
  await expect(heading(page)).toHaveText(copy.today.title)
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expectA11yAsShown(page)
})
