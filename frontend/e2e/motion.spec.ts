import { expect, test, type Page } from '@playwright/test'
import { copy } from '../src/copy'
import type { DoseLog, Med } from '../src/domain/types'
import { seed } from './helpers'

// The motion pass (DESIGN.md 9.2): direction, the tab pill, the toast's exit, the sheet's scrim,
// the Next card and the form steps. Saturday 5 December 2026, in Manila.

const at = (time: string): number => Date.parse(`2026-12-05T${time}:00+08:00`)
const med = (id: string, name: string, times: string[]): Med => ({
  id,
  name,
  amount: 1,
  unit: 'tablet',
  periods: [{ schedule: { kind: 'daily', times }, startDate: '2026-12-01', from: 0 }],
  status: 'active',
  createdAt: 0,
})
const MEDS = [med('metformin', 'Metformin', ['08:00', '21:00']), med('amlodipine', 'Amlodipine', ['13:00'])]
const MORNING: DoseLog[] = [{ id: 'log-1', medId: 'metformin', slotAt: at('08:00'), action: 'taken', at: at('08:02') }]

async function openToday(page: Page) {
  await page.clock.setFixedTime(new Date(at('13:05')))
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await seed(page, { meds: MEDS, doseLogs: MORNING, settings: { missedReviewedUntil: at('13:05') } })
  await expect(page.locator('.next-card')).toBeVisible()
}

const take = (page: Page) => page.locator('.next-card').getByRole('button', { name: /^Take/ })
const tab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name })

/** Records data-nav each time it is set on <html>. */
async function watchDirections(page: Page) {
  await page.evaluate(() => {
    const seen: string[] = []
    Object.assign(window, { directions: seen })
    new MutationObserver(() => {
      const nav = document.documentElement.dataset.nav
      if (nav !== undefined) seen.push(nav)
    }).observe(document.documentElement, { attributeFilter: ['data-nav'] })
  })
  return () => page.evaluate(() => (window as unknown as { directions: string[] }).directions)
}
const settled = (page: Page) => expect.poll(() => page.evaluate(() => document.documentElement.dataset.nav ?? null)).toBeNull()

test('screens move by where they are: in is forward, out is back, Back included, and from tab to tab nothing shifts', async ({ page }) => {
  await openToday(page)
  const directions = await watchDirections(page)

  await tab(page, 'History').click()
  await settled(page)
  await tab(page, 'Meds').click()
  await settled(page)
  await page.locator('.meds-row').first().click()
  await settled(page)
  await page.goBack()
  await settled(page)

  expect(await directions()).toEqual(['tab', 'tab', 'forward', 'back'])
})

/** Counts the blocks that rise as a screen opens, from the page's first moment on. */
async function watchRises(page: Page) {
  await page.addInitScript(() => {
    Object.assign(window, { rises: 0 })
    document.addEventListener('animationstart', (event) => {
      if (event.animationName === 'block-in') (window as unknown as { rises: number }).rises += 1
    })
  })
  return {
    count: () => page.evaluate(() => (window as unknown as { rises: number }).rises),
    reset: () => page.evaluate(() => void Object.assign(window, { rises: 0 })),
  }
}
const opened = (page: Page) => expect(page.locator('.page[data-opening]')).toHaveCount(0)

test('a screen opens with its blocks rising, once: on load and on a change of tab, not when it slides', async ({ page }) => {
  const rises = await watchRises(page)
  await openToday(page)
  await opened(page)
  expect(await rises.count(), 'on load').toBeGreaterThan(1)

  // Something new on the open screen: the Next card's next dose, or a line. Nothing rises again.
  await rises.reset()
  await take(page).click()
  await expect(page.locator('.toast[data-open]')).toBeVisible()
  await page.waitForTimeout(400)
  expect(await rises.count(), 'after a Take').toBe(0)

  await tab(page, 'Meds').click()
  await expect(page.locator('.meds-row').first()).toBeVisible()
  await opened(page)
  expect(await rises.count(), 'on a change of tab').toBeGreaterThan(0)

  await rises.reset()
  await page.locator('.meds-row').first().click()
  await expect(page.locator('.page-back')).toBeVisible()
  await page.waitForTimeout(400)
  await page.goBack()
  await expect(page.locator('.meds-row').first()).toBeVisible()
  await page.waitForTimeout(400)
  expect(await rises.count(), 'further in and back: a slide only').toBe(0)
})

test('the tab pill glides: between the tabs on the way, on the new one at the end', async ({ page }) => {
  await openToday(page)
  const start = await page.locator('.tabbar-tabs').evaluate((bar) => bar.getBoundingClientRect().left + bar.clientLeft)
  const left = () => page.locator('.tabbar-pill').evaluate((pill) => pill.getBoundingClientRect().left)
  const width = await page.locator('.tabbar-pill').evaluate((pill) => pill.getBoundingClientRect().width)

  await page.evaluate(() => {
    const places: number[] = []
    Object.assign(window, { places })
    const tick = () => {
      places.push(document.querySelector('.tabbar-pill')!.getBoundingClientRect().left)
      requestAnimationFrame(tick)
    }
    tick()
  })
  await tab(page, 'Settings').click()
  await expect.poll(left).toBeCloseTo(start + 3 * width, 0)

  const places = await page.evaluate(() => (window as unknown as { places: number[] }).places)
  expect(places.some((x) => x > start + 5 && x < start + 3 * width - 5), 'somewhere in between').toBe(true)
  expect(Math.max(...places), 'no overshoot').toBeLessThan(start + 3 * width + 1)
})

test('a closing toast leaves a picture that is out of reach and goes by itself', async ({ page }) => {
  await openToday(page)
  await take(page).click()
  await expect(page.locator('.toast[data-open]')).toBeVisible()
  await page.evaluate(() => {
    const seen: { inert: boolean; hidden: string | null; live: number }[] = []
    Object.assign(window, { pictures: seen })
    new MutationObserver((records) => {
      for (const node of records.flatMap((record) => [...record.addedNodes]))
        if (node instanceof HTMLElement && node.classList.contains('toast-leaving'))
          seen.push({ inert: node.inert, hidden: node.getAttribute('aria-hidden'), live: node.querySelectorAll('[aria-live]').length })
    }).observe(document.querySelector('.toast-host')!, { childList: true })
  })

  await page.locator('.toast').getByRole('button', { name: copy.common.undo }).click()

  await expect.poll(() => page.evaluate(() => (window as unknown as { pictures: unknown[] }).pictures)).toEqual([
    { inert: true, hidden: 'true', live: 0 },
  ])
  await expect(page.locator('.toast-leaving')).toHaveCount(0)
})

test('the scrim answers a drag: the page lights up as the sheet is pulled down', async ({ page }) => {
  await openToday(page)
  await page.locator('.dose-row .button').first().click()
  const dim = () => page.locator('.sheet-dim').evaluate((element) => Number(getComputedStyle(element).opacity))
  await expect.poll(dim).toBe(1)
  const box = (await page.locator('.sheet-handle').boundingBox())!

  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, box.y + 90, { steps: 6 })
  await expect.poll(dim).toBeLessThan(0.95)

  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 6 })
  await page.waitForTimeout(120) // let go at rest, not in a flick
  await page.mouse.up()
  await expect.poll(dim).toBe(1)
})

test('with reduced motion none of it moves: opacity only', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openToday(page)
  await page.evaluate(() => {
    const moved: string[] = []
    Object.assign(window, { moved })
    const tick = () => {
      for (const animation of document.getAnimations()) {
        const frames = animation.effect instanceof KeyframeEffect ? animation.effect.getKeyframes() : []
        if (frames.some((frame) => 'transform' in frame)) moved.push(String((animation.effect as KeyframeEffect).target?.className))
      }
      requestAnimationFrame(tick)
    }
    tick()
  })

  await take(page).click()
  await page.locator('.toast').getByRole('button', { name: copy.common.undo }).click()
  await tab(page, 'Meds').click() // opens without its blocks rising
  await page.getByRole('button', { name: copy.meds.addMed }).click()
  await page.getByRole('textbox').first().fill('Losartan')
  await page.getByRole('button', { name: copy.meds.more }).click()
  await page.getByRole('button', { name: copy.meds.next }).click()
  await expect(page.getByRole('heading', { level: 1, name: copy.meds.whenTitle })).toBeFocused()
  await page.getByRole('button', { name: copy.meds.addTime }).click()

  expect(await page.evaluate(() => (window as unknown as { moved: string[] }).moved)).toEqual([])
})
