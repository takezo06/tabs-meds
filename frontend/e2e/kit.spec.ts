import { expect, test, type Locator, type Page } from '@playwright/test'
import { copy } from '../src/copy'
import {
  expectA11yBothThemes,
  expectNoOverflowAt200,
  expectScreenDoD,
  expectTargets48,
  recordSheet,
  sheetOffset,
  type SheetFrame,
} from './helpers'

// The UI kit page (/__kit, development and e2e builds only): every shared component in
// a light panel and a dark panel, a sample sheet and sample toasts. UI Definition of
// Done, step 3, plus the theme rules the components rely on.

const LIGHT_BG = 'rgb(243, 243, 239)' // --color-bg, light
const DARK_BG = 'rgb(11, 22, 32)' // --color-bg, dark
const SHEET_TITLE = 'Metformin, 8:00 AM'
const BANNER_TITLE = 'Time for Metformin, 1 tablet.'
const TOAST = 'Got it. Logged at 9:01\u00a0PM.'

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

/** Scrolls the page until `control` sits at the very bottom of the window, where a toast rises. */
async function toTheBottom(page: Page, control: Locator): Promise<void> {
  // Measured at rest: an opening screen's blocks rise into place.
  await page.evaluate(() => Promise.allSettled(document.getAnimations().map((animation) => animation.finished)))
  await control.evaluate((element) => window.scrollBy(0, element.getBoundingClientRect().bottom - window.innerHeight + 4))
  const box = (await control.boundingBox())!
  expect(box.y + box.height, 'the control at the bottom of the window').toBeCloseTo(page.viewportSize()!.height - 4, 0)
}

/** Times inside root ("8:02 AM", from text/format.ts): how many, and those that run over two lines. */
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

/** The toast's own Undo (the panels show a quiet Undo button too). */
function toastUndo(page: Page): Locator {
  return page.locator('.toast').getByRole('button', { name: copy.common.undo })
}

test('the kit shows every component in a light and a dark panel, and meets the UI DoD', async ({ page }) => {
  await page.goto('/__kit')

  await expect(page.getByRole('heading', { level: 1, name: 'UI kit' })).toBeVisible()
  await expect(page.getByRole('link', { name: copy.nav.today })).toHaveAttribute('href', '/today')
  for (const panel of Object.values(panels(page))) {
    // Take and Snooze: on their own, and again in the reminder banner.
    await expect(panel.getByRole('button', { name: 'Take', exact: true })).toHaveCount(2)
    await expect(panel.getByRole('button', { name: 'Snooze 10\u00a0min' })).toHaveCount(2)
    await expect(panel.getByRole('button', { name: 'Delete' })).toBeVisible()
    for (const word of Object.values(copy.status)) await expect(panel.getByText(word, { exact: true }).first()).toBeVisible()
    await expect(panel.getByText(`${copy.status.taken} 8:02 AM`).first()).toBeVisible()
    await expect(panel.getByRole('img', { name: 'White oval tablet' }).first()).toBeVisible()

    const banner = panel.getByRole('region', { name: BANNER_TITLE })
    await expect(banner.getByText('After breakfast · 8:00\u00a0AM')).toBeVisible()
    await expect(banner.getByRole('button', { name: copy.common.close })).toBeVisible()

    await expect(panel.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: 'Same as phone' })).toBeChecked()
    await expect(panel.getByRole('radiogroup', { name: 'Shape' }).getByRole('radio')).toHaveCount(7)
    await expect(panel.getByText('Pick how often you take it.')).toBeVisible()
    await expect(panel.getByRole('group', { name: 'Dose time', exact: true }).getByRole('spinbutton')).toHaveText(['8', '00', 'AM'])
    await expect(panel.getByRole('group', { name: 'Dose time, 24-hour clock' }).getByRole('spinbutton')).toHaveText(['21', '00'])
  }
  await expectScreenDoD(page)
})

test('the danger button (Delete) reads in red at 4.5:1 or more, in both panels', async ({ page }) => {
  await page.goto('/__kit')

  for (const panel of Object.values(panels(page))) {
    const { text, background } = await panel.getByRole('button', { name: 'Delete' }).evaluate((button) => ({
      text: getComputedStyle(button).color,
      background: getComputedStyle(button.closest('.kit-panel')!).backgroundColor,
    }))
    expect(contrast(text, background)).toBeGreaterThanOrEqual(4.5)
  }
})

test('the loading skeletons of Today, Meds and History are still, hidden, and told apart from card and page, in both panels', async ({ page }) => {
  await page.goto('/__kit')

  for (const panel of Object.values(panels(page))) {
    const groups = panel.locator('.skeleton-group')
    await expect(groups).toHaveCount(3) // Today, Meds, History
    for (const group of await groups.all()) await expect(group).toHaveAttribute('aria-hidden', 'true')
    await expect(panel.locator('.skeleton-group .skeleton').first()).toBeVisible()

    // A block on a dose row's card, and one on the page (the panel's own color); neither moves.
    const seen = await panel.evaluate((root) => {
      const colors = (block: Element, behind: Element) => ({
        block: getComputedStyle(block).backgroundColor,
        behind: getComputedStyle(behind).backgroundColor,
        animation: getComputedStyle(block).animationName,
      })
      const onCard = root.querySelector('.dose-row .skeleton')!
      const onPage = root.querySelector('.meds-add .skeleton')!
      return { card: colors(onCard, onCard.closest('.button')!), page: colors(onPage, root) }
    })
    for (const { block, behind, animation } of [seen.card, seen.page]) {
      expect(contrast(block, behind), `${block} on ${behind}`).toBeGreaterThanOrEqual(1.3)
      expect(animation).toBe('none')
    }
  }
})

test('in forced colors every skeleton block shows in one system color, apart from the page', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' })
  await page.goto('/__kit')
  await expect(page.getByRole('heading', { level: 1, name: 'UI kit' })).toBeVisible()

  const seen = await page.evaluate(() => {
    const blocks = [...document.querySelectorAll('.skeleton')]
    return {
      count: blocks.length,
      colors: [...new Set(blocks.map((block) => getComputedStyle(block).backgroundColor))],
      page: getComputedStyle(document.body).backgroundColor,
    }
  })
  expect(seen.count).toBeGreaterThan(0)
  expect(seen.colors, 'one color for every block').toHaveLength(1)
  expect(seen.colors[0], 'not the page color, which forced colors would make it').not.toBe(seen.page)
  expect(seen.colors[0]).not.toBe('rgba(0, 0, 0, 0)')
})

test("at 200% text a skeleton dose row's chip block wraps under the name and sits at the end, as the real chip does", async ({ page }) => {
  await page.goto('/__kit')
  await expect(page.getByRole('heading', { level: 1, name: 'UI kit' })).toBeVisible()
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' })

  const rows = await page.locator('.kit-panel').first().evaluate((panel) =>
    [...panel.querySelectorAll('.skeleton-group .dose-row')].map((row) => {
      const box = row.firstElementChild!
      const chip = box.lastElementChild!.getBoundingClientRect() // the chip's block is the box's last child
      const text = box.querySelector('.dose-row-med')!.getBoundingClientRect()
      const css = getComputedStyle(box)
      const innerEnd = box.getBoundingClientRect().right - parseFloat(css.paddingRight) - parseFloat(css.borderRightWidth)
      return { under: chip.top >= text.bottom - 1, fromEnd: innerEnd - chip.right }
    }),
  )
  expect(rows.length).toBeGreaterThan(0)
  for (const row of rows) {
    expect(row.under, 'the chip block wrapped under the name').toBe(true)
    expect(Math.abs(row.fromEnd), 'px from the row end, where .dose-row .chip sits').toBeLessThan(1)
  }
})

test('a reminder banner is a named region, said politely when it appears, never an alert', async ({ page }) => {
  await page.goto('/__kit')

  await expect(page.getByRole('alert')).toHaveCount(0)
  // The announcer was on the page before the banners came: their words are said once, politely.
  await expect(page.locator('[aria-live="polite"]').filter({ hasText: BANNER_TITLE })).toHaveText(
    `${BANNER_TITLE} After breakfast · 8:00\u00a0AM`,
  )
  await expect(page.locator('[aria-live="assertive"]').filter({ hasText: BANNER_TITLE })).toHaveCount(0)
})

test('a toast rises at the bottom with its buttons, and the screen meets the UI DoD while it shows', async ({ page }) => {
  await page.goto('/__kit')
  const status = page.getByRole('status')
  await expect(status).toHaveText('') // on the page, empty, before any toast

  await page.getByRole('button', { name: 'Show a toast' }).click()
  await expect(status).toHaveText(TOAST)
  await toastUndo(page).focus() // it waits while focus is on it, however long the checks take
  await expectScreenDoD(page)

  await expect(status).toHaveText(TOAST)
  await expect(toastUndo(page)).toBeFocused()

  // One that stays: Close after Undo.
  await page.getByRole('button', { name: 'Show one that stays' }).click()
  await expect(page.locator('.toast').getByRole('button')).toHaveText([copy.common.undo, copy.common.close])
  await expectScreenDoD(page)
})

test('a toast that stays waits as long as it takes, and Close takes it away and gives focus back', async ({ page }) => {
  await page.clock.install()
  await page.goto('/__kit')
  const status = page.getByRole('status')
  const opener = page.getByRole('button', { name: 'Show one that stays' })
  await opener.focus()
  await page.keyboard.press('Enter')

  await page.clock.runFor(60_000)
  await expect(status).toHaveText('Deleted Metformin.')

  await page.locator('.toast').getByRole('button', { name: copy.common.close }).focus()
  await page.keyboard.press('Enter')
  await expect(status).toHaveText('')
  await expect(opener).toBeFocused()
})

test('a toast never hides the end of the page or the control in focus, at 100% and 200% text', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' }) // measured where it rests, not as it rises
  await page.goto('/__kit')
  const toast = page.locator('.toast')
  const height = page.viewportSize()!.height
  const lastControls = ['Show a toast', 'Show a long toast', 'Show one that stays', 'Show one without Undo', 'Show an Undo that fails']
  const lastContent = page.locator('main').getByRole('button').last()
  await page.getByRole('button', { name: 'Show one that stays' }).click()
  await expect(toast).toBeVisible()

  // The room it takes, from its top to the bottom of the window (the kit has no tab bar),
  // is published for the page, and kept up to date as the toast grows.
  const published = async () => {
    const room = await page.evaluate(() =>
      parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--toast-height')),
    )
    return Math.abs(room - (height - (await toast.boundingBox())!.y)) < 0.5
  }

  for (const size of ['100%', '200%']) {
    if (size === '200%') await page.addStyleTag({ content: 'html { font-size: 200% !important; }' })
    await expect.poll(published, { message: `--toast-height at ${size} text` }).toBe(true)

    // Keyboard focus lands clear of it: from the top of the page, Tab down to the last controls.
    await page.getByRole('button', { name: 'Open a sample sheet' }).focus()
    await page.evaluate(() => window.scrollTo(0, 0))
    for (const name of lastControls) {
      await page.keyboard.press('Tab')
      await expect(page.getByRole('button', { name, exact: true })).toBeFocused()
      const [focused, over] = [(await page.locator(':focus').boundingBox())!, (await toast.boundingBox())!]
      const clear = focused.y + focused.height <= over.y || focused.y >= over.y + over.height
      expect(clear, `${name} under the toast at ${size} text`).toBe(true)
    }

    // Scrolled to the bottom, the page's last content sits above it.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    const [last, over] = [(await lastContent.boundingBox())!, (await toast.boundingBox())!]
    expect(last.y + last.height, `the end of the page at ${size} text`).toBeLessThanOrEqual(over.y)
  }
})

test('a toast that rises over the control with keyboard focus scrolls it clear', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' }) // measured where it rests, not as it rises
  await page.goto('/__kit')
  const toast = page.locator('.toast')
  const opener = page.getByRole('button', { name: 'Show one that stays' })
  await page.getByRole('button', { name: 'Show a long toast' }).focus()
  await page.keyboard.press('Tab')
  await expect(opener).toBeFocused()
  await toTheBottom(page, opener)

  await page.keyboard.press('Enter') // focus stays on the opener, where the toast rises

  await expect(toast).toBeVisible()
  await expect(opener).toBeFocused()
  const [box, over] = [(await opener.boundingBox())!, (await toast.boundingBox())!]
  expect(box.y + box.height, 'the opener clear of the toast').toBeLessThanOrEqual(over.y)
})

test('keyboard focus that a closing sheet gives back is clear of the toast the sheet shows', async ({ page }) => {
  // With motion: the sheet slides away first, so focus comes back after the toast has risen.
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/__kit')
  const toast = page.locator('.toast')
  const opener = page.getByRole('button', { name: 'Open a sample sheet' })
  await page.getByRole('button', { name: 'Show a toast', exact: true }).focus()
  await page.keyboard.press('Shift+Tab')
  await expect(opener).toBeFocused()
  await toTheBottom(page, opener)
  await page.keyboard.press('Enter')
  const sheet = page.getByRole('dialog', { name: SHEET_TITLE })
  await sheet.getByRole('button', { name: 'Taken' }).focus()

  await page.keyboard.press('Enter') // the sheet closes, a toast rises, focus comes back to the opener

  await expect(sheet).toHaveCount(0)
  await expect(page.getByRole('status')).toHaveText('Got it. Logged at 8:02\u00a0AM.')
  await expect(opener).toBeFocused()
  await toast.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)))
  const [box, over] = [(await opener.boundingBox())!, (await toast.boundingBox())!]
  expect(box.y + box.height, 'the opener clear of the toast').toBeLessThanOrEqual(over.y)
})

test('a toast shown with a tap leaves the page where it is', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/__kit')
  const opener = page.getByRole('button', { name: 'Show one that stays' })
  await toTheBottom(page, opener)
  const before = await page.evaluate(() => window.scrollY)
  const box = (await opener.boundingBox())!

  // A finger on the screen, there: no scrolling first, as locator.tap() would.
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)

  await expect(page.locator('.toast')).toBeVisible()
  expect(await page.evaluate(() => window.scrollY)).toBe(before)
})

test('a toast keeps above the tab bar, as wide as main at most, and out of the top half of the screen', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' }) // measured where it rests, not as it rises
  await page.goto('/__kit')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible() // the app renders once the stored theme is on <html> (main.tsx)
  const toast = page.locator('.toast')
  const viewport = page.viewportSize()!
  // The kit has no tab bar: stand one in, as TabBar publishes its height.
  await page.evaluate(() => document.documentElement.style.setProperty('--tabbar-height', '80px'))

  await page.getByRole('button', { name: 'Show a toast' }).click()
  const box = (await toast.boundingBox())!
  expect(box.y + box.height).toBeCloseTo(viewport.height - 80 - 12, 0)
  expect(box.x).toBeCloseTo(20, 0)
  expect(box.width).toBeCloseTo(viewport.width - 40, 0)

  // Long words in large text: the toast grows up to the middle of the screen, no further, and Undo stays in view.
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' })
  await page.getByRole('button', { name: 'Show a long toast' }).click()
  const tall = (await toast.boundingBox())!
  expect(tall.y).toBeGreaterThanOrEqual(viewport.height / 2 - 1)
  await expect(toastUndo(page)).toBeInViewport({ ratio: 1 })

  // On a wide screen, it keeps main's width (34rem) and its middle.
  await page.setViewportSize({ width: 1280, height: 800 })
  const wide = (await toast.boundingBox())!
  const rem = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))
  expect(wide.width).toBeLessThanOrEqual(34 * rem)
  expect(wide.x + wide.width / 2).toBeCloseTo(640, 0)
})

/** The properties the toast's own transitions start on (CSS `transitionrun`), recorded from here on. */
async function recordToastTransitions(toast: Locator): Promise<() => Promise<string[]>> {
  await toast.evaluate((element) => {
    const names: string[] = []
    Object.assign(window, { toastTransitions: names })
    element.addEventListener('transitionrun', (event) => {
      if (event.target === element) names.push((event as TransitionEvent).propertyName)
    })
  })
  return () => toast.evaluate(() => (window as unknown as { toastTransitions: string[] }).toastTransitions)
}

test('toast rises by transition, not keyframes', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/__kit')
  const toast = page.locator('.toast')
  const style = () =>
    toast.evaluate((element) => {
      const { animationName, transitionProperty, transitionDuration } = getComputedStyle(element)
      return { animationName, transitionProperty, transitionDuration }
    })
  const risen = await recordToastTransitions(toast)

  await page.getByRole('button', { name: 'Show a toast', exact: true }).click()
  await expect(page.getByRole('status')).toHaveText(TOAST)

  const moving = await style()
  expect(moving.animationName).toBe('none')
  expect(moving.transitionProperty).toContain('transform')
  expect(moving.transitionDuration).toContain('0.2s')
  // And it did rise: the transition ran, on opacity and transform (a declared start state that never applies would pass the checks above).
  await expect.poll(risen).toEqual(expect.arrayContaining(['opacity', 'transform']))

  // Reduced motion: no transition is declared at all (the default: all, 0s), and none runs.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/__kit')
  const stillRisen = await recordToastTransitions(toast)
  await page.getByRole('button', { name: 'Show a toast', exact: true }).click()
  await expect(page.getByRole('status')).toHaveText(TOAST)

  expect(await style()).toEqual({ animationName: 'none', transitionProperty: 'all', transitionDuration: '0s' })
  // Two frames after the toast is up: the browser has had its chance to start a transition (it would run on the first), and none did.
  await toast.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
  expect(await toast.evaluate((element) => element.getAnimations().length)).toBe(0)
  expect(await stillRisen()).toEqual([])
})

test('a toast leaves after 6 s, but waits while the pointer or the focus is on it', async ({ page }) => {
  await page.clock.install()
  await page.goto('/__kit')
  const status = page.getByRole('status')
  const opener = page.getByRole('button', { name: 'Show a toast' })

  await opener.click()
  await page.clock.runFor(4_000)
  await expect(status).toHaveText(TOAST)
  await page.clock.runFor(3_000)
  await expect(status).toHaveText('')

  await opener.click()
  await page.locator('.toast').hover()
  await page.clock.runFor(10_000)
  await expect(status).toHaveText(TOAST)
  await page.mouse.move(1, 1)
  await page.clock.runFor(7_000)
  await expect(status).toHaveText('')

  await opener.click()
  await toastUndo(page).focus()
  await page.clock.runFor(10_000)
  await expect(status).toHaveText(TOAST)
  await opener.focus()
  await page.clock.runFor(7_000)
  await expect(status).toHaveText('')
})

test('Undo runs once, the toast closes and focus goes back where it was', async ({ page }) => {
  await page.goto('/__kit')
  const opener = page.getByRole('button', { name: 'Show a toast' })
  await opener.focus()
  await page.keyboard.press('Enter')

  await toastUndo(page).focus()
  await page.keyboard.press('Enter')

  await expect(page.getByRole('status')).toHaveText('')
  await expect(toastUndo(page)).toHaveCount(0)
  await expect(opener).toBeFocused()
})

test('an open sheet hides the page from screen readers, but not the toast, so a toast shown as it closes is heard', async ({ page }) => {
  await page.goto('/__kit')
  await page.getByRole('button', { name: 'Show a long toast' }).click() // 10 s: time enough to open the sheet
  await page.getByRole('button', { name: 'Open a sample sheet' }).click()
  const sheet = page.getByRole('dialog', { name: SHEET_TITLE })
  await expect(sheet).toBeVisible()

  // React Aria takes the page behind the sheet away from screen readers (inert), all but the toast.
  const outOfReach = (selector: string) =>
    page.locator(selector).evaluate((element) => element.closest('[inert], [aria-hidden="true"]') !== null)
  expect(await outOfReach('h1')).toBe(true)
  expect(await outOfReach('.toast')).toBe(false)
  await expect(page.getByRole('status')).toHaveText(/^Got it\. Logged Metformin and Vitamin D/)

  await sheet.getByRole('button', { name: 'Taken' }).click()
  await expect(page.getByRole('status')).toHaveText('Got it. Logged at 8:02\u00a0AM.')
  await expect(sheet).toHaveCount(0)
})

test('a choice group is one tab stop, chosen or not, and the arrow keys move the choice', async ({ page }) => {
  await page.goto('/__kit')
  const { light } = panels(page)
  const theme = light.getByRole('radiogroup', { name: 'Theme' })
  const often = light.getByRole('radiogroup', { name: 'How often?' })

  await theme.getByRole('radio', { name: 'Same as phone' }).focus()
  await page.keyboard.press('ArrowDown')
  await expect(theme.getByRole('radio', { name: 'Light' })).toBeChecked()
  await expect(theme.getByRole('radio', { name: 'Light' })).toBeFocused()

  await page.keyboard.press('Tab') // to the next group, on its chosen option
  await expect(light.getByRole('radiogroup', { name: 'Shape' }).getByRole('radio', { name: 'Oval' })).toBeFocused()
  await page.keyboard.press('Tab') // nothing chosen here yet: its first option
  await expect(often.getByRole('radio', { name: 'Every day' })).toBeFocused()
  await page.keyboard.press('Tab') // and on, out of the group
  expect(await often.evaluate((group) => group.contains(document.activeElement))).toBe(false)

  await light.getByText('On some days').click() // a tap on the card
  await expect(often.getByRole('radio', { name: 'On some days' })).toBeChecked()
  await expect(light.getByText('Pick how often you take it.')).toHaveCount(0)
})

test('the selection glides from the card chosen before to the new one, and turns from where it is', async ({ page }) => {
  await page.goto('/__kit')
  const { light } = panels(page)
  const theme = light.getByRole('radiogroup', { name: 'Theme' })
  await expect(theme.getByRole('radio', { name: 'Same as phone' })).toBeChecked()
  /** Chooses an option and gives how far from it, down the list, its selection starts, held there. */
  const startOf = (name: string) =>
    theme.evaluate(async (group, label) => {
      const card = [...group.querySelectorAll<HTMLElement>('.choice')].find((choice) => choice.textContent!.trim() === label)!
      card.click()
      await new Promise<void>((done) => requestAnimationFrame(() => done()))
      const field = card.closest('.choice-field')!
      const [glide] = field.getAnimations({ subtree: true }).filter((a) => !(a instanceof CSSTransition || a instanceof CSSAnimation))
      glide.pause()
      const y = () => new DOMMatrix(getComputedStyle(field, '::after').transform).m42
      glide.currentTime = 0
      const start = y()
      glide.currentTime = 60 // part of the way: the next choice starts from here
      const later = y()
      return { start, later, step: (field as HTMLElement).offsetTop }
    }, name)

  expect(await page.evaluate(() => document.getAnimations().filter((a) => !(a instanceof CSSTransition || a instanceof CSSAnimation)).length), 'nothing glides at first').toBe(0)
  const down = await startOf('Dark')
  expect(down.start, 'from the first card, above').toBeLessThan(-50)
  expect(down.later).toBeGreaterThan(down.start)
  const back = await startOf('Light')
  // Dark is below Light, but its selection had not got there: Light's starts from where it was.
  const reached = down.step + down.later
  expect(back.step + back.start).toBeCloseTo(reached, 0)
})

test('a time input takes a time typed on the number keyboard, and gives back "HH:MM"', async ({ page }) => {
  await page.goto('/__kit')
  const { light } = panels(page)
  const field = light.getByRole('group', { name: 'Dose time', exact: true })

  await field.getByRole('spinbutton').first().click()
  await page.keyboard.type('915p')

  await expect(field.getByRole('spinbutton')).toHaveText(['9', '15', 'PM'])
  await expect(light.getByText('Value: 21:15')).toBeVisible()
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
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible() // the app renders once the stored theme is on <html> (main.tsx)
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

/** Opens the sample sheet from the keyboard, so its opener has focus, and waits until it has risen. */
async function openSampleSheet(page: Page) {
  const opener = page.getByRole('button', { name: 'Open a sample sheet' })
  await opener.focus()
  await page.keyboard.press('Enter')
  const sheet = page.getByRole('dialog', { name: SHEET_TITLE })
  await expect(sheet).toBeVisible()
  await expect.poll(() => sheetOffset(page), { message: 'the sheet risen into place' }).toBe(0)
  return { opener, sheet }
}

/** Waits `count` animation frames in the page. */
function frames(page: Page, count: number): Promise<void> {
  return page.evaluate(
    (count) =>
      new Promise<void>((resolve) => {
        let left = count
        const tick = () => (--left <= 0 ? resolve() : requestAnimationFrame(tick))
        requestAnimationFrame(tick)
      }),
    count,
  )
}

/**
 * Drags the sheet with the mouse from the middle of `from` (the grab handle, say) straight
 * down by `share` of the sheet's height, in 10 steps. Then, unless `flick`, it holds still
 * for 10 frames (motion measures the speed it is let go at over the last 100 ms), so only
 * the distance decides; a flick lets go at once. Gives the sheet's height and where it
 * was just before it was let go.
 */
async function dragDown(page: Page, from: Locator, share: number, { flick = false, beforeRelease = async () => {} } = {}) {
  const box = (await from.boundingBox())!
  const height = (await page.locator('.sheet').boundingBox())!.height
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y + height * share, { steps: flick ? 1 : 10 })
  if (!flick) await frames(page, 10)
  const offset = await sheetOffset(page)
  await beforeRelease()
  await page.mouse.up()
  return { height, offset }
}

test('dragging the sheet by its handle past a third of its height closes it, and focus goes back to its opener', async ({ page }) => {
  await page.goto('/__kit')
  const { opener, sheet } = await openSampleSheet(page)

  const { height, offset } = await dragDown(page, page.locator('.sheet-handle'), 0.6)

  expect(Math.abs(offset - height * 0.6), 'the sheet under the finger, 60% of its height down').toBeLessThanOrEqual(1)
  await expect(sheet).toHaveCount(0)
  await expect(opener).toBeFocused()
})

test('a sheet dragged a little way down springs back into place and stays open', async ({ page }) => {
  await page.goto('/__kit')
  const { sheet } = await openSampleSheet(page)

  const { height, offset } = await dragDown(page, page.locator('.sheet-handle'), 0.1)

  expect(Math.abs(offset - height * 0.1), 'the sheet under the finger, 10% of its height down').toBeLessThanOrEqual(1)
  await expect.poll(() => sheetOffset(page), { message: 'the sheet back in place' }).toBe(0)
  await expect(sheet).toBeVisible()
})

test('a quick flick down closes the sheet, though it moved less than a third', async ({ page }) => {
  await page.goto('/__kit')
  const { opener, sheet } = await openSampleSheet(page)

  await dragDown(page, page.getByRole('heading', { name: SHEET_TITLE }), 0.3, { flick: true }) // by its title

  await expect(sheet).toHaveCount(0)
  await expect(opener).toBeFocused()
})

test('a sheet closed in the middle of a drag (Esc) falls from where it is and goes; the page is live and focus goes back', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/__kit')
  const { opener, sheet } = await openSampleSheet(page)
  const handle = (await page.locator('.sheet-handle').boundingBox())!
  const height = (await page.locator('.sheet').boundingBox())!.height
  const [x, y] = [handle.x + handle.width / 2, handle.y + handle.height / 2]
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y + height * 0.2, { steps: 10 })

  const recording = await recordSheet(page)
  await page.keyboard.press('Escape') // the finger still down
  await page.mouse.move(x, y + height * 0.1, { steps: 5 }) // and moving back up: the sheet no longer follows
  await page.mouse.up()
  await expect(sheet).toHaveCount(0)

  const offsets = (await recording()).map((frame) => frame.offset)
  expect(offsets.length, 'frames recorded as it fell').toBeGreaterThan(0)
  const rises = offsets.slice(1).filter((offset, index) => offset < offsets[index] - 0.5)
  expect(rises, 'frames where the falling sheet moved back up').toEqual([])
  await expect(page.locator('[inert]')).toHaveCount(0)
  await expect(opener).toBeFocused()
})

test('a drag only starts on the handle or the title: Close never moves the sheet, and the content still scrolls', async ({ page }) => {
  await page.goto('/__kit')
  const { sheet } = await openSampleSheet(page)

  const { offset } = await dragDown(page, sheet.getByRole('button', { name: copy.common.close }), 0.6)

  expect(offset, 'the sheet where it rests, under a press on Close').toBe(0)
  await expect(sheet).toBeVisible() // the press left Close, so it closed nothing
  const touchAction = (selector: string) => page.locator(selector).evaluate((element) => getComputedStyle(element).touchAction)
  expect(await touchAction('.sheet-handle')).toBe('none')
  expect(await touchAction('.sheet-title')).toBe('none')
  expect(await touchAction('.sheet')).toBe('auto') // the sheet and its content scroll as usual
})

test('the sheet slides up over a fading scrim as it opens, and slides down as it closes', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/__kit')

  const opening = await recordSheet(page)
  const { sheet } = await openSampleSheet(page)
  const opened = await opening()
  expect(opened[0].offset, 'the sheet below where it rests at first').toBeGreaterThan(0)
  expect(opened[0].scrim, 'the scrim faint at first').toBeLessThan(1)

  const closing = await recordSheet(page)
  await sheet.getByRole('button', { name: copy.common.close }).click()
  await expect(sheet).toHaveCount(0)
  const closed = await closing()
  expect(Math.max(...closed.map((frame) => frame.offset)), 'the sheet slid down before it went').toBeGreaterThan(0)
})

test('with reduced motion the sheet comes and goes at once, and Close leaves no animation running', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/__kit')

  const recording = await recordSheet(page)
  const { opener, sheet } = await openSampleSheet(page)
  await sheet.getByRole('button', { name: copy.common.close }).click()
  await expect(sheet).toHaveCount(0)

  expect(await page.evaluate(() => document.getAnimations().length), 'animations right after Close').toBe(0)
  const recorded = await recording()
  expect(recorded.length, 'frames recorded with the sheet open').toBeGreaterThan(0)
  expect(recorded.filter((frame) => frame.offset !== 0 || frame.scrim !== 1 || frame.animations !== 0)).toEqual([])
  await expect(opener).toBeFocused()
})

test('with reduced motion a drag still follows the finger, and the sheet snaps back or closes at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/__kit')
  const { opener, sheet } = await openSampleSheet(page)
  const handle = page.locator('.sheet-handle')

  // Let go short of a third: from where it was held straight back to 0, never in between.
  let snapping: (() => Promise<SheetFrame[]>) | undefined
  const short = await dragDown(page, handle, 0.1, { beforeRelease: async () => void (snapping = await recordSheet(page)) })
  expect(Math.abs(short.offset - short.height * 0.1), 'the sheet under the finger').toBeLessThanOrEqual(1)
  await expect.poll(() => sheetOffset(page), { message: 'the sheet back in place' }).toBe(0)
  const snapped = await snapping!()
  expect(snapped.filter((frame) => (frame.offset !== 0 && frame.offset !== short.offset) || frame.animations !== 0)).toEqual([])
  await expect(sheet).toBeVisible()

  // Pulled up, it does not stretch, so has nothing to spring back from.
  let pulling: (() => Promise<SheetFrame[]>) | undefined
  const up = await dragDown(page, handle, -0.1, { beforeRelease: async () => void (pulling = await recordSheet(page)) })
  expect(up.offset, 'the sheet pulled up').toBe(0)
  await frames(page, 3)
  expect((await pulling!()).filter((frame) => frame.offset !== 0 || frame.animations !== 0)).toEqual([])

  // Let go past a third: it goes from where it was held, without moving.
  let closing: (() => Promise<SheetFrame[]>) | undefined
  const long = await dragDown(page, handle, 0.6, { beforeRelease: async () => void (closing = await recordSheet(page)) })
  await expect(sheet).toHaveCount(0)
  const closed = await closing!()
  expect(closed.filter((frame) => frame.offset !== long.offset || frame.animations !== 0)).toEqual([])
  expect(await page.evaluate(() => document.getAnimations().length), 'animations as it closes').toBe(0)
  await expect(opener).toBeFocused()
})

test('with reduced motion a flick down closes the sheet where it was let go: no glide on from its speed', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/__kit')
  const { opener, sheet } = await openSampleSheet(page)

  let closing: (() => Promise<SheetFrame[]>) | undefined
  const flick = await dragDown(page, page.locator('.sheet-handle'), 0.6, {
    flick: true,
    beforeRelease: async () => void (closing = await recordSheet(page)),
  })
  await expect(sheet).toHaveCount(0)

  expect(flick.offset, 'the sheet held down where the finger took it').toBeGreaterThan(0)
  const closed = await closing!()
  expect(closed.length, 'frames recorded as it was let go').toBeGreaterThan(0)
  expect(closed.filter((frame) => frame.offset !== flick.offset || frame.animations !== 0)).toEqual([])
  expect(await page.evaluate(() => document.getAnimations().length), 'animations as it closes').toBe(0)
  await expect(opener).toBeFocused()
})

test("Esc on a sheet, Ctrl+K while it falls, then Esc on the menu: focus goes back to the sheet's opener, not to the page body", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/__kit')
  const { opener, sheet } = await openSampleSheet(page)
  const menu = page.getByRole('dialog', { name: copy.commands.title })

  // In the page, frame by frame, so Ctrl+K lands inside the fall however slow the machine: focus is
  // then on nothing (body), which is what the menu would otherwise give back.
  const falling = await page.evaluate(
    () =>
      new Promise<{ sheets: number; focusOnBody: boolean }>((resolve) => {
        const key = (type: 'keydown' | 'keyup', name: string, ctrlKey = false) =>
          (document.activeElement ?? document.body).dispatchEvent(
            new KeyboardEvent(type, { key: name, code: name === 'k' ? 'KeyK' : name, ctrlKey, bubbles: true, cancelable: true, composed: true }),
          )
        key('keydown', 'Escape') // the sheet starts to fall
        key('keyup', 'Escape')
        // Ctrl+K in the first frame where focus has left the falling sheet (for nothing) and the sheet is still there.
        const tick = () => {
          const state = { sheets: document.querySelectorAll('.sheet').length, focusOnBody: document.activeElement === document.body }
          if (state.sheets > 0 && !state.focusOnBody) return requestAnimationFrame(tick)
          key('keydown', 'k', true)
          key('keyup', 'k', true)
          resolve(state)
        }
        requestAnimationFrame(tick)
      }),
  )
  expect(falling, 'Ctrl+K pressed while the sheet was still falling, focus on nothing').toEqual({ sheets: 1, focusOnBody: true })
  await expect(menu).toBeVisible()
  await expect(sheet).toHaveCount(0) // the fall ends with the menu open

  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(opener).toBeFocused()
  expect(await page.evaluate(() => document.activeElement === document.body), 'focus left on the page body').toBe(false)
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
