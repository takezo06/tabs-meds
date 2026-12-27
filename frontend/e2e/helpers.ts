import AxeBuilder from '@axe-core/playwright'
import { expect, type Page } from '@playwright/test'
import type { DoseLog, Med, Settings, Snooze } from '../src/domain/types'

// Shared e2e helpers: start a screen from known data, and check the UI Definition
// of Done, step 3 (docs/PLAN-frontend.md, Global Constraints) on whatever is on screen.

const DB_NAME = 'tabs-meds'
/** Dexie stores its version times ten: db.version(3) is IndexedDB version 30. */
const DB_VERSION = 30

/**
 * Writes rows straight into the app's database, then reloads so the app shows them.
 * The page must be on an app URL: the app opens its database at startup, and this
 * waits until it exists at the current version before writing, all in one transaction.
 * The account offer counts as shown unless `settings` says otherwise, so it never covers a screen
 * that is about something else.
 */
export async function seed(
  page: Page,
  data: { meds?: Med[]; doseLogs?: DoseLog[]; snoozes?: Snooze[]; settings?: Partial<Settings> },
): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(
          async ({ name, version }) =>
            (await indexedDB.databases()).some((db) => db.name === name && db.version === version),
          { name: DB_NAME, version: DB_VERSION },
        ),
      { message: `the app's database "${DB_NAME}" at Dexie version 3` },
    )
    .toBe(true)

  await page.evaluate(
    async ({ name, data }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(name)
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(['meds', 'doseLogs', 'snoozes', 'settings'], 'readwrite')
          tx.oncomplete = () => resolve()
          tx.onabort = () => reject(tx.error)
          try {
            for (const med of data.meds ?? []) tx.objectStore('meds').put(med)
            for (const log of data.doseLogs ?? []) tx.objectStore('doseLogs').put(log)
            for (const snooze of data.snoozes ?? []) tx.objectStore('snoozes').put(snooze)
            for (const [key, value] of Object.entries(data.settings ?? {})) tx.objectStore('settings').put({ key, value })
          } catch (error) {
            tx.abort() // e.g. a row without an id: write nothing rather than part of the data
            reject(error)
          }
        })
      } finally {
        db.close()
      }
    },
    { name: DB_NAME, data: { ...data, settings: { accountOffered: true, ...data.settings } } },
  )
  await page.reload()
}

/** Waits until the page has drawn a frame: media query listeners have run, and what they changed is on screen. */
async function nextPaint(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
}

/**
 * Runs check in the light theme, then in the dark one, and ends in light. Fails if the
 * dark theme never shows (the dark pass would prove nothing), e.g. when a saved Light
 * theme setting overrides the system one. A theme that a script applies can land a
 * moment after the switch, so the dark theme gets up to 2 s to show.
 */
export async function inBothThemes(page: Page, check: (colorScheme: 'light' | 'dark') => Promise<void>): Promise<void> {
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  let lightBackground = ''
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await nextPaint(page)
    if (colorScheme === 'light') lightBackground = await background()
    else {
      await expect
        .poll(background, { message: `the dark theme never applied: the page background stayed ${lightBackground}`, timeout: 2_000 })
        .not.toBe(lightBackground)
    }
    // A chip or mark still fading in (150 ms, PLAN-delight.md) is checked as it settles, not mid-fade.
    await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.then(() => undefined, () => undefined))))
    await check(colorScheme)
  }
  await page.emulateMedia({ colorScheme: 'light' })
  await nextPaint(page)
}

/** axe (wcag2a, wcag2aa) finds nothing in the light theme, then the dark one (see inBothThemes). Ends in light. */
export async function expectA11yBothThemes(page: Page): Promise<void> {
  await inBothThemes(page, async (colorScheme) => {
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()
    const found = violations.map(
      (violation) => `${violation.id}: ${violation.help} at ${violation.nodes.map((node) => node.target.join(' ')).join(' | ')}`,
    )
    expect(found, `axe violations in the ${colorScheme} theme`).toEqual([])
  })
}

/**
 * Every visible interactive element is at least 48 x 48 px. A visually hidden input
 * (React Aria's radios, checkboxes and switches) is measured by its label, which is
 * what a finger presses. A control inside a clipped box of 1 px or less is there for
 * screen readers only (React Aria's Dismiss buttons at the edges of a modal sheet) and
 * nothing to tap, so it is skipped. Lists every failure at once.
 */
export async function expectTargets48(page: Page): Promise<void> {
  const tooSmall = await page.evaluate(() => {
    const roles = ['button', 'link', 'radio', 'checkbox', 'switch', 'tab', 'menuitem', 'option', 'spinbutton', 'slider']
    const selector = [
      'a[href]',
      'button',
      'input:not([type="hidden"])',
      'select',
      'textarea',
      ...roles.map((role) => `[role="${role}"]`),
    ].join(', ')
    const MIN = 48 - 0.5

    const nameOf = (element: HTMLElement) => {
      const labelledBy = (element.getAttribute('aria-labelledby') ?? '')
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent ?? '')
        .join(' ')
      const labels = element instanceof HTMLInputElement ? [...(element.labels ?? [])].map((l) => l.textContent).join(' ') : ''
      const name =
        element.getAttribute('aria-label') || labelledBy.trim() || labels || element.textContent || element.title || ''
      return name.replace(/\s+/g, ' ').trim()
    }

    /** Inside a box of 1 px or less that clips its content: a visually hidden helper. */
    const screenReaderOnly = (element: HTMLElement) => {
      for (let box: HTMLElement | null = element; box && box !== document.body; box = box.parentElement) {
        const { overflowX, overflowY } = getComputedStyle(box)
        const clips = [overflowX, overflowY].some((overflow) => overflow === 'hidden' || overflow === 'clip')
        const { width, height } = box.getBoundingClientRect()
        if (clips && (width <= 1 || height <= 1)) return true
      }
      return false
    }

    const failures: string[] = []
    for (const element of document.querySelectorAll<HTMLElement>(selector)) {
      if (element.closest('[aria-hidden="true"], [inert]')) continue
      if (element.getClientRects().length === 0 || !element.checkVisibility({ visibilityProperty: true })) continue
      let box = element.getBoundingClientRect()
      if (element instanceof HTMLInputElement && (box.width <= 2 || box.height <= 2)) {
        const label = element.closest('label') ?? element.labels?.[0]
        if (label) box = label.getBoundingClientRect()
      } else if (screenReaderOnly(element)) continue
      if (box.width < MIN || box.height < MIN) {
        const role = element.getAttribute('role')
        failures.push(
          `<${element.tagName.toLowerCase()}${role ? ` role="${role}"` : ''}> "${nameOf(element)}" is ` +
            `${Math.round(box.width * 10) / 10} x ${Math.round(box.height * 10) / 10} px`,
        )
      }
    }
    return failures
  })
  expect(tooSmall, 'interactive elements smaller than 48 x 48 px').toEqual([])
}

/**
 * With text at 200%, the page doesn't scroll sideways and no text is clipped: no box
 * with overflow hidden or clip, or an ellipsis, cuts its content, and no text runs past
 * the window's edge (a fixed bar such as the tabs or a toast can do that without making
 * the page scroll). Visually hidden helpers (1 px boxes) and sideways scrollers are skipped.
 */
export async function expectNoOverflowAt200(page: Page): Promise<void> {
  const style = await page.addStyleTag({ content: 'html { font-size: 200% !important; }' })
  try {
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
    const problems = await page.evaluate(() => {
      const found: string[] = []
      const root = document.documentElement
      const snippet = (text: string | null) => (text ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)
      const clipping = (css: CSSStyleDeclaration) =>
        [css.overflowX, css.overflowY].some((overflow) => overflow === 'hidden' || overflow === 'clip')
      const visuallyHidden = (element: HTMLElement) =>
        clipping(getComputedStyle(element)) && (element.clientWidth <= 1 || element.clientHeight <= 1)

      if (root.scrollWidth > root.clientWidth) {
        found.push(`the page scrolls sideways: ${root.scrollWidth} px wide in a ${root.clientWidth} px window`)
      }

      for (const element of document.querySelectorAll('body, body *')) {
        if (!(element instanceof HTMLElement)) continue // SVG icons hold no text
        const css = getComputedStyle(element)
        if (!(clipping(css) || css.textOverflow === 'ellipsis')) continue
        if (element.clientWidth <= 1 || element.clientHeight <= 1) continue
        const overX = element.scrollWidth - element.clientWidth
        const overY = element.scrollHeight - element.clientHeight
        if (overX > 1 || overY > 1) {
          found.push(
            `<${element.tagName.toLowerCase()}> "${snippet(element.textContent)}" clips ` +
              `${Math.max(overX, 0)} x ${Math.max(overY, 0)} px`,
          )
        }
      }

      const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
      const range = document.createRange()
      for (let node = texts.nextNode(); node !== null; node = texts.nextNode()) {
        const parent = node.parentElement
        if (!snippet(node.textContent) || !parent?.checkVisibility({ visibilityProperty: true })) continue
        let skip = false
        for (let element: HTMLElement | null = parent; element && element !== document.body; element = element.parentElement) {
          const overflowX = getComputedStyle(element).overflowX
          if (overflowX === 'auto' || overflowX === 'scroll' || visuallyHidden(element)) skip = true
        }
        if (skip) continue
        range.selectNodeContents(node)
        const outside = [...range.getClientRects()].some((r) => r.width > 0 && (r.left < -1 || r.right > root.clientWidth + 1))
        if (outside) found.push(`"${snippet(node.textContent)}" runs past the edge of the window`)
      }
      return found
    })
    expect(problems, 'layout problems with text at 200%').toEqual([])
  } finally {
    await style.evaluate((node) => {
      node.parentNode?.removeChild(node)
    })
  }
}

/** UI Definition of Done, step 3, for the screen as it is now. */
export async function expectScreenDoD(page: Page): Promise<void> {
  await expectA11yBothThemes(page)
  await expectTargets48(page)
  await expectNoOverflowAt200(page)
}

/** The open sheet, in one frame: how far it sits below where it rests, and how dim the page is. */
export type SheetFrame = { offset: number; scrim: number; animations: number }

/** How far the open sheet sits below where it rests, in px (its transform's translateY; 0 at rest). */
export function sheetOffset(page: Page): Promise<number> {
  return page.locator('.sheet').evaluate((sheet) => new DOMMatrix(getComputedStyle(sheet).transform).f)
}

/**
 * Starts recording the sheet frame by frame (Sheet.tsx moves it by script, so only its
 * computed style shows where it is): its offset, the scrim's opacity and how many
 * animations the page runs. Frames without a sheet are left out. Call the returned
 * function to stop and get the frames.
 */
export async function recordSheet(page: Page): Promise<() => Promise<SheetFrame[]>> {
  await page.evaluate(() => {
    const frames: SheetFrame[] = []
    const recorder = { frames, running: true }
    ;(window as unknown as { sheetRecorder: typeof recorder }).sheetRecorder = recorder
    const tick = () => {
      const sheet = document.querySelector('.sheet')
      const scrim = document.querySelector('.sheet-scrim')
      if (sheet && scrim) {
        frames.push({
          offset: new DOMMatrix(getComputedStyle(sheet).transform).f,
          scrim: Number(getComputedStyle(scrim).opacity),
          animations: document.getAnimations().length,
        })
      }
      if (recorder.running) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  return () =>
    page.evaluate(() => {
      const recorder = (window as unknown as { sheetRecorder: { frames: SheetFrame[]; running: boolean } }).sheetRecorder
      recorder.running = false
      return recorder.frames
    })
}
