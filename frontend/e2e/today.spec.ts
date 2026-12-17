import { expect, test, type Locator, type Page } from '@playwright/test'
import { copy } from '../src/copy'
import type { DoseLog, Med } from '../src/domain/types'
import { expectNoOverflowAt200, expectScreenDoD, recordSheet, seed } from './helpers'

// Today on a seeded Saturday, 5 December 2026, in Manila (playwright.config.ts): the kit's day.

const at = (time: string): number => Date.parse(`2026-12-05T${time}:00+08:00`)

function med(id: string, name: string, times: string[], extra: Partial<Med> = {}): Med {
  return {
    id,
    name,
    amount: 1,
    unit: 'tablet',
    periods: [{ schedule: { kind: 'daily', times }, startDate: '2026-12-01', from: 0 }],
    status: 'active',
    createdAt: 0,
    ...extra,
  }
}

const MEDS: Med[] = [
  med('metformin', 'Metformin', ['08:00', '21:00'], { look: { shape: 'oval', color: 'white' } }),
  med('vitamin-d', 'Vitamin D', ['08:00'], { unit: 'capsule', look: { shape: 'capsule', color: 'yellow' } }),
  med('amlodipine', 'Amlodipine', ['13:00'], { note: 'after lunch' }),
]
const MORNING: DoseLog[] = [
  { id: 'log-1', medId: 'metformin', slotAt: at('08:00'), action: 'taken', at: at('08:02') },
  { id: 'log-2', medId: 'vitamin-d', slotAt: at('08:00'), action: 'taken', at: at('08:03') },
]

/** Opens Today at `time` on the seeded day, with `doseLogs` already written. */
async function openToday(page: Page, time: string, data: { meds?: Med[]; doseLogs?: DoseLog[] } = {}) {
  await page.clock.setFixedTime(new Date(at(time)))
  await page.goto('/')
  // R75: the app renders a moment after load (the stored theme comes first): wait for it before seeding.
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  // Misses already reviewed, so the app stays on Today (missed.spec.ts covers the redirect).
  await seed(page, { ...data, settings: { missedReviewedUntil: at(time) } })
  await expect(page.getByRole('heading', { level: 1, name: copy.today.title })).toBeVisible()
}

const takeButton = (page: Page) => page.getByRole('region', { name: /^Next/ }).getByRole('button', { name: /^Take/ })

test('take the due dose from the Next card, then Undo it', async ({ page }) => {
  await openToday(page, '13:05', { meds: MEDS, doseLogs: MORNING })

  await expect(page.getByRole('progressbar', { name: copy.today.progress(2, 4) })).toBeVisible()
  await takeButton(page).click()

  const toast = page.locator('.toast[data-open]')
  await expect(toast).toContainText('Got it. Logged at')
  await expect(page.getByRole('progressbar', { name: copy.today.progress(3, 4) })).toBeVisible()
  await expect(page.getByRole('region', { name: /^Next/ })).toContainText('Metformin') // the 9 PM dose comes next

  await toast.getByRole('button', { name: copy.common.undo }).click()
  await expect(page.getByRole('progressbar', { name: copy.today.progress(2, 4) })).toBeVisible()
  await expect(page.getByRole('region', { name: /^Next/ })).toContainText('Amlodipine')
})

test('Today with doses meets the UI Definition of Done', async ({ page }) => {
  await openToday(page, '13:05', { meds: MEDS, doseLogs: MORNING })
  await expect(takeButton(page)).toBeVisible()

  await expectScreenDoD(page)
})

test('a day of 24 doses keeps the progress on screen with text at 200% (G)', async ({ page }) => {
  const hourly = Array.from({ length: 24 }, (_, hour) => `${String(hour).padStart(2, '0')}:30`)
  await openToday(page, '13:05', { meds: [med('insulin', 'Insulin', hourly)] })
  await expect(page.getByRole('progressbar', { name: copy.today.progress(0, 24) })).toBeVisible()

  await expectNoOverflowAt200(page)
})

test('the log sheet meets the UI Definition of Done', async ({ page }) => {
  await openToday(page, '13:05', { meds: MEDS, doseLogs: MORNING })

  await page.getByRole('button', { name: /^Metformin 1 tablet .* Taken/ }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByRole('button', { name: copy.today.clear })).toBeVisible()

  await expectScreenDoD(page)
})

test('Close pressed while the log sheet still rises: it turns back and goes, the page is live, and focus is back on the row', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await openToday(page, '13:05', { meds: MEDS, doseLogs: MORNING })
  const row = page.getByRole('button', { name: /^Metformin 1 tablet .* Taken/ })
  await row.focus()
  const sheet = page.getByRole('dialog')

  const recording = await recordSheet(page)
  await page.keyboard.press('Enter') // the sheet opens and starts to rise
  // Close, pressed in the first frame the sheet shows: still on its way up, however slow the machine.
  const pressedAt = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const tick = () => {
          const shown = document.querySelector('.sheet')
          const close = shown?.querySelector<HTMLButtonElement>('.sheet-header button')
          if (!shown || !close) return requestAnimationFrame(tick)
          const offset = new DOMMatrix(getComputedStyle(shown).transform).f
          close.click()
          resolve(offset)
        }
        requestAnimationFrame(tick)
      }),
  )
  await expect(sheet).toHaveCount(0)

  expect(pressedAt, 'Close pressed while the sheet was below where it rests').toBeGreaterThan(0)
  const recorded = await recording()
  expect(recorded.length, 'frames recorded with the sheet open').toBeGreaterThan(0)
  const top = Math.min(...recorded.map((frame) => frame.offset))
  expect(top, 'the sheet turned back before it reached the top').toBeGreaterThan(0)
  await expect(row).toBeFocused()
  await expect(page.locator('[inert]')).toHaveCount(0)
  await page.getByRole('navigation', { name: copy.nav.label }).getByRole('link', { name: copy.nav.history }).click()
  await expect(page.getByRole('heading', { level: 1, name: copy.history.title })).toBeVisible()
})

test('a log sheet opened while the last one still leaves takes focus, closes on Esc, and gives focus back to its own row', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await openToday(page, '13:05', { meds: MEDS, doseLogs: MORNING })
  const metformin = page.getByRole('button', { name: /^Metformin 1 tablet .* Taken/ })
  const vitaminD = page.getByRole('button', { name: /^Vitamin D 1 capsule .* Taken/ })
  const sheets = page.getByRole('dialog')
  const focusIn = (sheet: Locator) => sheet.evaluate((dialog) => dialog.contains(document.activeElement))

  /**
   * Opens `from`'s sheet, closes it on Esc and, as it leaves, opens `to`'s. Esc and the reopening
   * happen in the page, a frame apart, so both land inside the fall however slow the machine is
   * (three round trips from the test could miss it).
   */
  async function reopen(from: Locator, to: Locator, name: RegExp) {
    await from.focus()
    await page.keyboard.press('Enter')
    await expect(sheets).toHaveCount(1)
    await expect.poll(() => focusIn(sheets), { message: 'focus in the first sheet' }).toBe(true)
    const dialogs = await to.evaluate(
      (row) =>
        new Promise<{ leaving: number; both: number }>((resolve) => {
          const key = (target: Element, type: 'keydown' | 'keyup', name: string) =>
            target.dispatchEvent(new KeyboardEvent(type, { key: name, code: name, bubbles: true, cancelable: true, composed: true }))
          const count = () => document.querySelectorAll('[role="dialog"]').length
          key(document.activeElement!, 'keydown', 'Escape') // the first sheet starts to leave
          key(document.activeElement!, 'keyup', 'Escape')
          requestAnimationFrame(() => {
            const leaving = count() // the first sheet, still there as it falls
            ;(row as HTMLElement).focus()
            key(row, 'keydown', 'Enter') // and the second opens as it does
            key(row, 'keyup', 'Enter')
            requestAnimationFrame(() => resolve({ leaving, both: count() }))
          })
        }),
    )
    expect(dialogs.leaving, 'the first sheet still there when the second opened').toBe(1)
    expect(dialogs.both, 'the first sheet still leaving as the second opened').toBe(2)
    const sheet = page.getByRole('dialog', { name })
    await expect.poll(() => focusIn(sheet), { message: 'focus in the new sheet' }).toBe(true)
    return sheet
  }

  // Closed at once, both sheets leave together.
  await reopen(metformin, vitaminD, /^Vitamin D/)
  await page.keyboard.press('Escape')
  await expect(sheets).toHaveCount(0)
  await expect(vitaminD).toBeFocused()

  // Closed once the first has gone: focus stayed inside it all along.
  const sheet = await reopen(vitaminD, metformin, /^Metformin/)
  await expect(sheets).toHaveCount(1)
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('Tab')
    expect(await focusIn(sheet), 'Tab keeps focus in the sheet').toBe(true)
  }
  await page.keyboard.press('Escape')
  await expect(sheets).toHaveCount(0)
  await expect(metformin).toBeFocused()

  await expect(page.locator('[inert]')).toHaveCount(0)
  const hiddenControls = await page.evaluate(
    () => [...document.querySelectorAll('[aria-hidden="true"]')].filter((element) => element.querySelector('button, a[href]')).length,
  )
  expect(hiddenControls, 'controls left hidden from screen readers').toBe(0)
})

test('all done meets the UI Definition of Done', async ({ page }) => {
  await openToday(page, '21:05', {
    meds: MEDS,
    doseLogs: [
      ...MORNING,
      { id: 'log-3', medId: 'amlodipine', slotAt: at('13:00'), action: 'taken', at: at('13:10') },
      { id: 'log-4', medId: 'metformin', slotAt: at('21:00'), action: 'taken', at: at('21:01') },
    ],
  })
  await expect(page.getByText(copy.today.allDone)).toBeVisible()

  await expectScreenDoD(page)
})

test('the empty state meets the UI Definition of Done and leads to the med form', async ({ page }) => {
  await openToday(page, '09:00')
  await expect(page.getByText(copy.today.empty)).toBeVisible()

  await expectScreenDoD(page)

  await page.getByRole('button', { name: copy.today.addFirst }).click()
  await expect(page).toHaveURL('/meds/new')
})
