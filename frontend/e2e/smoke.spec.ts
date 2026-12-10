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

/** Sets the root text size the way a browser's text zoom does ('100%' is the default). */
async function setTextSize(page: Page, size: string) {
  await page.evaluate((size) => {
    let style = document.getElementById('test-text-size')
    if (!style) {
      style = document.createElement('style')
      style.id = 'test-text-size'
      document.head.append(style)
    }
    style.textContent = `html { font-size: ${size} !important; }`
  }, size)
}

/** WCAG contrast ratio of two computed colors such as 'rgb(14, 110, 140)'. */
function contrast(a: string, b: string): number {
  const luminance = (color: string) => {
    const [r, g, b] = color
      .match(/[\d.]+/g)!
      .slice(0, 3)
      .map((value) => {
        const c = Number(value) / 255
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}

/** Each tab as drawn: its box, its label color, and the pill behind its icon. */
function readTabs(page: Page) {
  return page.locator('nav.tabbar a').evaluateAll((links) =>
    links.map((link) => {
      const box = link.getBoundingClientRect()
      const pill = link.querySelector('.tabbar-icon')
      const pillBox = pill?.getBoundingClientRect()
      return {
        name: link.textContent,
        current: link.getAttribute('aria-current') === 'page',
        width: box.width,
        height: box.height,
        label: getComputedStyle(link).color,
        bar: getComputedStyle(link.closest('nav')!).backgroundColor,
        pill: pill && pillBox ? { background: getComputedStyle(pill).backgroundColor, width: pillBox.width, height: pillBox.height } : null,
        icon: getComputedStyle(link.querySelector('svg')!).color,
        rem: parseFloat(getComputedStyle(document.documentElement).fontSize),
      }
    }),
  )
}

const isTransparent = (color: string) => color === 'transparent' || /^rgba\(.*,\s*0\)$/.test(color)

test('the current tab has a solid pill behind its icon, in both themes and at 100%, 150% and 200% text', async ({ page }) => {
  await page.goto('/')

  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    for (const size of ['100%', '150%', '200%']) {
      await setTextSize(page, size)
      const tabs = await readTabs(page)
      const at = `${colorScheme}, ${size}`

      expect(tabs.map((tab) => tab.current), at).toEqual([true, false, false, false])
      for (const tab of tabs) {
        expect(tab.width, `${tab.name} width (${at})`).toBeGreaterThanOrEqual(48)
        expect(tab.height, `${tab.name} height (${at})`).toBeGreaterThanOrEqual(48)
        expect(tab.pill, `${tab.name} icon sits in a pill box (${at})`).not.toBeNull()
        // The pill is sized in rem (about 4 x 2), so it grows with the text and still fits its tab.
        expect(tab.pill!.width, `${tab.name} pill width (${at})`).toBeCloseTo(4 * tab.rem, 0)
        expect(tab.pill!.height, `${tab.name} pill height (${at})`).toBeCloseTo(2 * tab.rem, 0)
        expect(tab.pill!.width, `${tab.name} pill fits (${at})`).toBeLessThanOrEqual(tab.width)
      }
      const [current, ...others] = tabs
      // The cue that isn't color alone: only the current tab's pill is filled, in the
      // primary color its label uses, and stands out from the bar and from its icon.
      expect(current.pill!.background, at).toBe(current.label)
      expect(contrast(current.pill!.background, current.bar), `pill vs bar (${at})`).toBeGreaterThanOrEqual(3)
      expect(contrast(current.icon, current.pill!.background), `icon vs pill (${at})`).toBeGreaterThanOrEqual(4.5)
      for (const tab of others) expect(isTransparent(tab.pill!.background), `${tab.name} has no pill (${at})`).toBe(true)
    }
  }

  await setTextSize(page, '100%')
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Meds' }).click()
  expect((await readTabs(page)).map((tab) => !isTransparent(tab.pill!.background))).toEqual([false, true, false, false])
})

test('main and focus scrolling clear the measured tab bar at any text size', async ({ page }) => {
  const measure = () =>
    page.evaluate(() => {
      const nav = document.querySelector('nav.tabbar')
      return {
        published: getComputedStyle(document.documentElement).getPropertyValue('--tabbar-height').trim(),
        bar: nav ? nav.getBoundingClientRect().height : 0,
        mainPadding: parseFloat(getComputedStyle(document.querySelector('main')!).paddingBottom),
        scrollPadding: parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom),
        rem: parseFloat(getComputedStyle(document.documentElement).fontSize),
      }
    })

  await page.goto('/')
  for (const size of ['100%', '200%']) {
    await setTextSize(page, size)
    // ResizeObserver reports the new height after the next layout.
    await expect.poll(async () => {
      const m = await measure()
      return Math.abs(parseFloat(m.published) - m.bar) < 0.5 && m.bar > 0
    }, `--tabbar-height follows the tab bar at ${size}`).toBe(true)
    const m = await measure()
    expect(m.mainPadding, `main's bottom room at ${size}`).toBeCloseTo(m.bar + 1.5 * m.rem, 0)
    expect(m.scrollPadding, `scroll padding at ${size}`).toBeCloseTo(m.mainPadding, 0)
  }

  await page.goto('/meds/new')
  await expect(page.getByRole('heading', { level: 1, name: 'Add a med' })).toBeVisible()
  const m = await measure()
  expect(m.published).toBe('0px')
  expect(m.mainPadding).toBeCloseTo(1.5 * m.rem, 0)
})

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
