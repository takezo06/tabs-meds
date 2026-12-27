import { expect, test, type Page } from '@playwright/test'
import { copy } from '../src/copy'
import type { DoseLog, Med, Snooze } from '../src/domain/types'
import { expectA11yBothThemes, expectScreenDoD, inBothThemes, seed } from './helpers'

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

/** Each tab as drawn: its box and row, its label, and the pill and icon above the label. */
function readTabs(page: Page) {
  return page.locator('nav.tabbar a').evaluateAll((links) =>
    links.map((link) => {
      const box = link.getBoundingClientRect()
      const pill = link.querySelector('.tabbar-icon')
      const pillBox = pill?.getBoundingClientRect()
      // One filled pill for the whole bar, as large as a tab, lies over the current tab (it glides there).
      const fill = link.closest('nav')!.querySelector('.tabbar-pill')!
      const fillBox = fill.getBoundingClientRect()
      const filled = Math.abs(fillBox.left - box.left) < 1 && Math.abs(fillBox.top - box.top) < 1
      const icon = link.querySelector('svg')!
      const iconBox = icon.getBoundingClientRect()
      const label = document.createRange()
      label.selectNodeContents([...link.childNodes].find((node) => node.nodeType === Node.TEXT_NODE)!)
      const labelBox = label.getBoundingClientRect()
      return {
        name: link.textContent,
        current: link.getAttribute('aria-current') === 'page',
        top: Math.round(box.top),
        width: box.width,
        height: box.height,
        labelFits: labelBox.left >= box.left - 0.5 && labelBox.right <= box.right + 0.5,
        label: getComputedStyle(link).color,
        bar: getComputedStyle(link.closest('.tabbar-tabs')!).backgroundColor,
        pill: pill && pillBox ? { background: filled ? getComputedStyle(fill, '::before').backgroundColor : 'transparent', width: pillBox.width, height: pillBox.height } : null,
        icon: { color: getComputedStyle(icon).color, width: iconBox.width, height: iconBox.height },
      }
    }),
  )
}

/** How many tabs sit in each row, top to bottom. */
function rowSizes(tabs: { top: number }[]): number[] {
  const rows = new Map<number, number>()
  for (const tab of tabs) rows.set(tab.top, (rows.get(tab.top) ?? 0) + 1)
  return [...rows.keys()].sort((a, b) => a - b).map((top) => rows.get(top)!)
}

const isTransparent = (color: string) => color === 'transparent' || /^rgba\(.*,\s*0\)$/.test(color)

test('the current tab has a pill; only the labels grow with the text, in 4 columns or 2, in both themes', async ({ page }) => {
  await page.goto('/')

  await inBothThemes(page, async (colorScheme) => {
    for (const size of ['100%', '125%', '150%', '175%', '200%']) {
      await setTextSize(page, size)
      const tabs = await readTabs(page)
      const at = `${colorScheme}, ${size}`

      expect(tabs.map((tab) => tab.current), at).toEqual([true, false, false, false])
      // One row of 4 while the labels fit, else 2 rows of 2; never 3 + 1.
      const rows = rowSizes(tabs)
      if (size === '100%') expect(rows, `rows (${at})`).toEqual([4])
      else if (size === '200%') expect(rows, `rows (${at})`).toEqual([2, 2])
      else expect([[4], [2, 2]], `rows (${at}): ${rows.join(' + ')}`).toContainEqual(rows)
      for (const tab of tabs) {
        expect(tab.width, `${tab.name} width (${at})`).toBeGreaterThanOrEqual(48)
        expect(tab.height, `${tab.name} height (${at})`).toBeGreaterThanOrEqual(48)
        expect(tab.labelFits, `${tab.name} label fits its tab (${at})`).toBe(true)
        // Icon and pill keep their size, like a phone's own navigation bar; only the labels grow.
        expect(tab.icon.width, `${tab.name} icon width (${at})`).toBeCloseTo(24, 0)
        expect(tab.icon.height, `${tab.name} icon height (${at})`).toBeCloseTo(24, 0)
        expect(tab.pill, `${tab.name} icon sits in a pill box (${at})`).not.toBeNull()
        expect(tab.pill!.width, `${tab.name} pill width (${at})`).toBeCloseTo(64, 0)
        expect(tab.pill!.height, `${tab.name} pill height (${at})`).toBeCloseTo(32, 0)
      }
      const [current, ...others] = tabs
      // The cue that isn't color alone: only the current tab's pill is filled, in the
      // primary color its label uses, and stands out from the bar and from its icon.
      expect(current.pill!.background, at).toBe(current.label)
      expect(contrast(current.pill!.background, current.bar), `pill vs bar (${at})`).toBeGreaterThanOrEqual(3)
      expect(contrast(current.icon.color, current.pill!.background), `icon vs pill (${at})`).toBeGreaterThanOrEqual(4.5)
      for (const tab of others) expect(isTransparent(tab.pill!.background), `${tab.name} has no pill (${at})`).toBe(true)
    }
  })

  await setTextSize(page, '100%')
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Meds' }).click()
  await expect.poll(async () => (await readTabs(page)).map((tab) => !isTransparent(tab.pill!.background))).toEqual([false, true, false, false])
})

test('the e2e build serves the UI kit page at /__kit, without the tab bar', async ({ page }) => {
  await page.goto('/__kit')

  const title = page.getByRole('heading', { level: 1 })
  await expect(title).toBeVisible()
  await expect(title).not.toHaveText('Today') // production builds show Today here instead
  await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0)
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
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible() // the app renders once the stored theme is on <html> (main.tsx)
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
  await expect(page.getByRole('heading', { level: 1, name: copy.meds.whatTitle })).toBeVisible()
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

/** What watchViewTransitions has seen on the page. */
type TransitionLog = {
  /** Calls to document.startViewTransition. */
  started: number
  /** Transitions not yet finished. */
  running: number
  /** Transitions whose overlay is up: ready has fired, and they have not finished. */
  showing: number
  /** Presses (pointerdown, by finger or mouse) that came while an overlay was up. */
  pressesDuring: number
  /** Each transition's animations once they start, as '::view-transition-old(root) 200'. */
  animations: string[][]
}

/**
 * Watches the view transitions the app starts: counts them and the presses that come
 * while one's overlay is up, and notes each one's animations. Returns a reader of the log.
 */
async function watchViewTransitions(page: Page): Promise<() => Promise<TransitionLog>> {
  await page.addInitScript(() => {
    const log: TransitionLog = { started: 0, running: 0, showing: 0, pressesDuring: 0, animations: [] }
    Object.assign(window, { transitionLog: log })
    const start = document.startViewTransition.bind(document)
    document.startViewTransition = (update) => {
      const transition = start(update)
      const index = log.started
      let shown = false
      log.started += 1
      log.running += 1
      transition.ready.then(
        () => {
          shown = true
          log.showing += 1
          log.animations[index] = document.getAnimations().flatMap((animation) => {
            const effect = animation.effect
            return effect instanceof KeyframeEffect && effect.pseudoElement?.startsWith('::view-transition')
              ? [`${effect.pseudoElement} ${effect.getTiming().duration}`]
              : []
          })
        },
        () => {},
      )
      const done = () => {
        log.running -= 1
        if (shown) log.showing -= 1
      }
      transition.finished.then(done, done)
      return transition
    }
    // Added before the app's own listener, so it sees the press before the app ends the transition.
    document.addEventListener(
      'pointerdown',
      () => {
        if (log.showing > 0) log.pressesDuring += 1
      },
      { capture: true },
    )
  })
  return () => page.evaluate(() => (window as Window & { transitionLog?: TransitionLog }).transitionLog!)
}

/** Waits, frame by frame, until a transition's overlay is up (its ready has fired). */
async function overlayUp(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as Window & { transitionLog?: TransitionLog }).transitionLog!.showing > 0)
}

/** The snapshots that animate (not their groups), each listed once. */
const animatedImages = (animations: string[]) =>
  [...new Set(animations.filter((animation) => /^::view-transition-(old|new)\(/.test(animation)))].sort()

test('screen changes cross-fade, except with reduced motion', async ({ page }) => {
  const transitions = await watchViewTransitions(page)
  await page.goto('/')
  const tabs = page.getByRole('navigation', { name: 'Main' })
  await expect(page.getByRole('heading', { level: 1, name: copy.today.title })).toBeVisible()
  expect((await transitions()).started).toBe(0)

  await tabs.getByRole('link', { name: 'Meds' }).click()

  await expect(page.getByRole('heading', { level: 1, name: copy.meds.title })).toBeFocused()
  expect((await transitions()).started).toBe(1)
  // All of it in 200 ms, and only the screen fades: the tab bar and the toast hold still.
  await expect.poll(async () => (await transitions()).animations[0]).toBeDefined()
  const [animations] = (await transitions()).animations
  expect(animations.length).toBeGreaterThan(0)
  for (const animation of animations) expect(animation).toMatch(/ 200$/)
  expect(animatedImages(animations)).toEqual(['::view-transition-new(root) 200', '::view-transition-old(root) 200'])

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await tabs.getByRole('link', { name: 'History' }).click()

  await expect(page.getByRole('heading', { level: 1, name: copy.history.title })).toBeFocused()
  expect((await transitions()).started).toBe(1)
})

test('the tab bar fades with the page into and out of a screen without it', async ({ page }) => {
  const transitions = await watchViewTransitions(page)
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: copy.today.title })).toBeVisible()

  await page.getByRole('button', { name: copy.today.addFirst }).click()
  await expect(page.getByRole('heading', { level: 1, name: copy.meds.whatTitle })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0)
  await expect.poll(async () => (await transitions()).animations[0]).toBeDefined()
  expect(animatedImages((await transitions()).animations[0])).toEqual([
    '::view-transition-new(root) 200',
    '::view-transition-old(root) 200',
    '::view-transition-old(tabbar) 200',
  ])

  await page.goBack()
  await expect(page.getByRole('heading', { level: 1, name: copy.today.title })).toBeFocused()
  await expect.poll(async () => (await transitions()).animations[1]).toBeDefined()
  expect(animatedImages((await transitions()).animations[1])).toEqual([
    '::view-transition-new(root) 200',
    '::view-transition-new(tabbar) 200',
    '::view-transition-old(root) 200',
  ])
})

test('a tap during the cross-fade reaches the new screen', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  const transitions = await watchViewTransitions(page)
  await page.goto('/')
  const tabs = page.getByRole('navigation', { name: 'Main' })
  await expect(page.getByRole('heading', { level: 1, name: copy.today.title })).toBeVisible()

  await tabs.getByRole('link', { name: 'Meds' }).tap()
  await overlayUp(page)
  // Force: Playwright would otherwise hold the tap until nothing covers the tab, after the cross-fade.
  await tabs.getByRole('link', { name: 'History' }).tap({ force: true })

  await expect(page).toHaveURL('/history')
  await expect(page.getByRole('heading', { level: 1, name: copy.history.title })).toBeFocused()
  const log = await transitions()
  expect(log.pressesDuring, 'the second tap came while the cross-fade showed').toBe(1)
  expect(log.started).toBe(2)
  expect(errors).toEqual([])
})

test('a mouse click during the cross-fade, where the screens differ, is dropped: never the old screen\'s Take', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  // Today at 1:05 PM with a 1 PM dose due: its Take is on the screen being left.
  const now = Date.parse('2026-12-05T13:05:00+08:00')
  const med: Med = {
    id: 'med-1',
    name: 'Amlodipine',
    amount: 1,
    unit: 'tablet',
    periods: [{ schedule: { kind: 'daily', times: ['13:00'] }, startDate: '2026-12-01', from: 0 }],
    status: 'active',
    createdAt: 0,
  }
  await page.clock.setFixedTime(new Date(now))
  const transitions = await watchViewTransitions(page)
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await seed(page, { meds: [med], settings: { missedReviewedUntil: now } })
  const take = page.getByRole('region', { name: /^Next/ }).getByRole('button', { name: /^Take/ })
  await expect(take).toBeVisible()
  const box = (await take.boundingBox())!
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Meds' }).click()
  await overlayUp(page)
  await page.mouse.click(point.x, point.y) // where Take was; the Meds screen has something else there, or nothing
  await expect.poll(async () => (await transitions()).running).toBe(0)

  expect(new URL(page.url()).pathname).toBe('/meds')
  await expect(page.getByRole('heading', { level: 1, name: copy.meds.title })).toBeVisible()
  const data = await readDatabase(page)
  expect(data.doseLogs, 'no dose was taken').toEqual([])
  expect(data.snoozes).toEqual([])
  expect((await transitions()).pressesDuring, 'the click came while the cross-fade showed').toBe(1)
  expect(errors).toEqual([])
})

/** A page whose theme a script sets, as the saved Theme setting will, a moment after the system theme changes. */
const LATE_THEME_PAGE = `<!doctype html>
<html lang="en">
  <head>
    <title>Late theme</title>
    <style>
      body { background: #ffffff; color: #1f1f1f; }
      html[data-theme='dark'] body { background: #121212; color: #ededed; }
    </style>
  </head>
  <body>
    <main><h1>Late theme</h1><p>This page turns dark a moment after the system does.</p></main>
    <script>
      const dark = matchMedia('(prefers-color-scheme: dark)')
      dark.addEventListener('change', () => {
        setTimeout(() => (document.documentElement.dataset.theme = dark.matches ? 'dark' : 'light'), 200)
      })
    </script>
  </body>
</html>`

test('the both-themes check waits for a dark theme that a script applies late', async ({ page }) => {
  await page.setContent(LATE_THEME_PAGE)

  await expectA11yBothThemes(page)
})

test('the both-themes check still fails when the dark theme never applies', async ({ page }) => {
  await page.setContent('<!doctype html><html lang="en"><title>Light only</title><main><h1>Light only</h1></main></html>')

  await expect(expectA11yBothThemes(page)).rejects.toThrow(/the dark theme never applied/)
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
      { key: 'accountOffered', value: true }, // seed's own default: no offer over the screen under test
      { key: 'theme', value: 'dark' },
      { key: 'timeFormat', value: '24h' },
    ],
    outbox: [],
  })
})

test('with storage blocked, one plain screen says so, without the tab bar, and meets the UI DoD', async ({ page }) => {
  // As a browser that blocks storage: opening any database fails at once.
  await page.addInitScript(() => {
    indexedDB.open = () => {
      throw new DOMException('Storage is blocked', 'SecurityError')
    }
  })
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  await page.goto('/')

  await expect(page.getByRole('heading', { level: 1, name: copy.common.storageTitle })).toBeVisible()
  await expect(page.getByText(copy.common.storageBody)).toBeVisible()
  await expect(page.getByRole('navigation')).toHaveCount(0)
  await expectScreenDoD(page)
  // Logged once, by kind only.
  expect(errors).toHaveLength(1)
  expect(errors[0]).toMatch(/^Opening the database failed: \w+$/)
})
