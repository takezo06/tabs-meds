import { expect, test, type Locator, type Page } from '@playwright/test'
import { copy } from '../src/copy'
import { expectA11yBothThemes, expectNoOverflowAt200, expectScreenDoD, expectTargets48 } from './helpers'

// The UI kit page (/__kit, development and e2e builds only): every shared component in
// a light panel and a dark panel, and a sample sheet. UI Definition of Done, step 3,
// plus the theme rules the components rely on.

const LIGHT_BG = 'rgb(250, 250, 247)' // --color-bg, light
const DARK_BG = 'rgb(11, 22, 32)' // --color-bg, dark
const SHEET_TITLE = 'Metformin, 8:00 AM'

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

/** Times inside root ("8:02 AM", from domain/format.ts): how many, and those that run over two lines. */
function timesIn(root: Locator): Promise<{ count: number; split: string[] }> {
  return root.evaluate((element) => {
    const result = { count: 0, split: [] as string[] }
    const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    const range = document.createRange()
    for (let node = texts.nextNode(); node !== null; node = texts.nextNode()) {
      for (const match of (node.textContent ?? '').matchAll(/\d{1,2}:\d{2}\s(?:AM|PM)/g)) {
        range.setStart(node, match.index)
        range.setEnd(node, match.index + match[0].length)
        const lines = new Set([...range.getClientRects()].map((rect) => Math.round(rect.top)))
        result.count++
        if (lines.size > 1) result.split.push(match[0])
      }
    }
    return result
  })
}

function panels(page: Page) {
  return {
    light: page.getByRole('region', { name: 'Light theme' }),
    dark: page.getByRole('region', { name: 'Dark theme' }),
  }
}

test('the kit shows every component in a light and a dark panel, and meets the UI DoD', async ({ page }) => {
  await page.goto('/__kit')

  await expect(page.getByRole('heading', { level: 1, name: 'UI kit' })).toBeVisible()
  await expect(page.getByRole('link', { name: copy.nav.today })).toHaveAttribute('href', '/today')
  for (const panel of Object.values(panels(page))) {
    await expect(panel.getByRole('button', { name: 'Take', exact: true })).toBeVisible()
    await expect(panel.getByRole('button', { name: 'Snooze 10\u00a0min' })).toBeVisible()
    for (const word of Object.values(copy.status)) await expect(panel.getByText(word, { exact: true }).first()).toBeVisible()
    await expect(panel.getByText(`${copy.status.taken} 8:02 AM`).first()).toBeVisible()
    await expect(panel.getByRole('img', { name: 'White oval tablet' }).first()).toBeVisible()
  }
  await expectScreenDoD(page)
})

test('each panel keeps its own theme, whatever the system theme', async ({ page }) => {
  await page.goto('/__kit')
  const { light, dark } = panels(page)

  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await expect(page.locator('body')).toHaveCSS('background-color', colorScheme === 'light' ? LIGHT_BG : DARK_BG)
    await expect(light).toHaveCSS('background-color', LIGHT_BG)
    await expect(light).toHaveCSS('color-scheme', 'light')
    await expect(dark).toHaveCSS('background-color', DARK_BG)
    await expect(dark).toHaveCSS('color-scheme', 'dark')
  }
})

test('a saved Light or Dark theme (data-theme on <html>) wins over the system theme, and System follows it', async ({ page }) => {
  await page.goto('/__kit')
  const html = page.locator('html')
  const body = page.locator('body')
  const setTheme = (theme: 'light' | 'dark' | null) =>
    page.evaluate((theme) => {
      if (theme === null) delete document.documentElement.dataset.theme
      else document.documentElement.dataset.theme = theme
    }, theme)

  await page.emulateMedia({ colorScheme: 'dark' })
  await setTheme('light')
  await expect(body).toHaveCSS('background-color', LIGHT_BG)
  await expect(html).toHaveCSS('color-scheme', 'light')
  await setTheme(null)
  await expect(body).toHaveCSS('background-color', DARK_BG)
  await expect(html).toHaveCSS('color-scheme', 'dark')

  await page.emulateMedia({ colorScheme: 'light' })
  await expect(body).toHaveCSS('background-color', LIGHT_BG)
  await setTheme('dark')
  await expect(body).toHaveCSS('background-color', DARK_BG)
  await expect(html).toHaveCSS('color-scheme', 'dark')
})

test('a white pill keeps an outline of at least 3:1 against its badge, in both panels', async ({ page }) => {
  await page.goto('/__kit')

  for (const panel of Object.values(panels(page))) {
    const { outline, badge } = await panel
      .getByRole('img', { name: 'White oval tablet' })
      .first()
      .evaluate((icon) => ({
        outline: getComputedStyle(icon.querySelector('.med-icon-body')!).stroke,
        badge: getComputedStyle(icon.querySelector('.med-icon-badge')!).fill,
      }))
    expect(contrast(outline, badge)).toBeGreaterThanOrEqual(3)
  }
})

test('the sample sheet meets the UI DoD in both themes, closes on Esc and gives focus back', async ({ page }) => {
  await page.goto('/__kit')
  const opener = page.getByRole('button', { name: 'Open a sample sheet' })
  await opener.focus()
  await page.keyboard.press('Enter')

  const sheet = page.getByRole('dialog', { name: SHEET_TITLE })
  await expect(sheet).toBeVisible()
  await expect(sheet.getByRole('heading', { name: SHEET_TITLE })).toBeVisible()
  await expect(sheet.getByRole('button', { name: copy.common.close })).toBeVisible()
  await expectA11yBothThemes(page)
  await expectTargets48(page)
  await expectNoOverflowAt200(page)

  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await expect(opener).toBeFocused()
})

test('the sample sheet also closes from its Close button and from a tap outside it', async ({ page }) => {
  await page.goto('/__kit')
  const opener = page.getByRole('button', { name: 'Open a sample sheet' })
  const sheet = page.getByRole('dialog', { name: SHEET_TITLE })

  await opener.tap()
  await sheet.getByRole('button', { name: copy.common.close }).tap()
  await expect(sheet).toHaveCount(0)

  await opener.tap()
  await expect(sheet).toBeVisible()
  await page.touchscreen.tap(20, 20) // on the dimmed page above the sheet
  await expect(sheet).toHaveCount(0)
})

test.describe('on a 390 px wide phone', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('200% text still fits, and no time splits across two lines, on the kit and in its sheet', async ({ page }) => {
    await page.goto('/__kit')
    await expect(page.getByRole('heading', { level: 1, name: 'UI kit' })).toBeVisible()
    await expectNoOverflowAt200(page)

    const largeText = await page.addStyleTag({ content: 'html { font-size: 200% !important; }' })
    const onPage = await timesIn(page.locator('body'))
    expect(onPage.count, 'times measured on the kit').toBeGreaterThan(0)
    expect(onPage.split, 'times split across lines on the kit').toEqual([])

    await page.getByRole('button', { name: 'Open a sample sheet' }).click()
    const sheet = page.getByRole('dialog', { name: SHEET_TITLE })
    await expect(sheet).toBeVisible()
    const inSheet = await timesIn(sheet) // the page behind keeps its own times: count the sheet's alone
    expect(inSheet.count, 'times measured in the sheet').toBeGreaterThan(0)
    expect(inSheet.split, 'times split across lines in the sheet').toEqual([])
    await largeText.evaluate((node) => node.parentNode?.removeChild(node))
    await expectNoOverflowAt200(page)
  })
})

test('the sheet slides up, except with reduced motion', async ({ page }) => {
  await page.goto('/__kit')
  // Probes in the states React Aria gives the sheet while it opens and closes.
  const animations = () =>
    page.evaluate(() =>
      ['entering', 'exiting'].map((state) => {
        const probe = document.createElement('div')
        probe.className = 'sheet'
        probe.setAttribute(`data-${state}`, 'true')
        document.body.append(probe)
        const name = getComputedStyle(probe).animationName
        probe.remove()
        return name
      }),
    )

  await page.emulateMedia({ reducedMotion: 'no-preference' })
  expect(await animations()).not.toContain('none')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  expect(await animations()).toEqual(['none', 'none'])
})

test('the 48 px check skips screen-reader-only buttons but still catches small visible ones', async ({ page }) => {
  // React Aria's modal adds a Dismiss button for screen readers in a 1 px clipped box: nothing to tap.
  const hidden =
    '<div style="position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%)">' +
    '<button tabindex="-1" style="width: 1px; height: 1px">Dismiss</button></div>'
  const screen = (content: string) =>
    page.setContent(`<!doctype html><html lang="en"><title>Targets</title><main>${hidden}${content}</main></html>`)
  // The failure list is printed as quoted strings, so the quotes around "OK" come escaped.
  const tooSmall = /OK\W+is 40 x 40 px/

  await screen('<button style="width: 48px; height: 48px">OK</button>')
  await expectTargets48(page)

  await screen('<button style="width: 40px; height: 40px">OK</button>')
  await expect(expectTargets48(page)).rejects.toThrow(tooSmall)

  // A card that clips its content is no hidden helper: a small button in it still fails.
  await screen('<div style="width: 300px; height: 120px; overflow: hidden"><button style="width: 40px; height: 40px">OK</button></div>')
  await expect(expectTargets48(page)).rejects.toThrow(tooSmall)
})
