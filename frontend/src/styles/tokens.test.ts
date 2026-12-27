import { describe, expect, it } from 'vitest'
import { CONFIRM_MS, EASE_GLIDE, FADE_MS, GLIDE_MS, OPEN_MS } from '../ui/motion'

// tokens.css is the brand kit's system (docs/design/GUIDELINES.md). These tests keep
// its promises: the kit's values, both themes complete, WCAG AA for every pair the UI
// draws, and no var() in the app's own stylesheets that nothing defines.

// Vitest stubs CSS imports (even ?raw ones) as empty, so the stylesheets are read from
// disk. This file runs in Node, but the app's types rightly leave Node's globals out.
declare const process: { getBuiltinModule(id: 'node:fs'): { readFileSync(path: URL, encoding: 'utf8'): string } }
const { readFileSync } = process.getBuiltinModule('node:fs')
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

const tokensCss = read('./tokens.css')

/** The custom properties one rule of a stylesheet declares, in order: '--color-bg' -> '#fafaf7'. */
function declarations(css: string, selector: string): Map<string, string> | undefined {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const rule = [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(
    ([, selectors]) => selectors.trim().replace(/\s+/g, ' ') === selector,
  )
  return rule && new Map([...rule[2].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]))
}

const RULES = {
  always: ':root',
  light: ":root, [data-theme='light']",
  systemDark: ":root:not([data-theme='light'])", // inside @media (prefers-color-scheme: dark)
  dark: "[data-theme='dark']",
}
const always = declarations(tokensCss, RULES.always) ?? new Map<string, string>()
const light = declarations(tokensCss, RULES.light) ?? new Map<string, string>()
const systemDark = declarations(tokensCss, RULES.systemDark) ?? new Map<string, string>()
const dark = declarations(tokensCss, RULES.dark) ?? new Map<string, string>()

/** WCAG 2 contrast ratio of two #rrggbb colors. */
function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl
  }
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (high + 0.05) / (low + 0.05)
}

function color(theme: Map<string, string>, name: string): string {
  const value = theme.get(name)
  if (!value || !/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`${name} is not a #rrggbb color: ${value}`)
  return value
}

describe('tokens.css', () => {
  it('has a rule for each theme: always, light, dark by the system, dark by the setting', () => {
    const missing = Object.values(RULES).filter((selector) => declarations(tokensCss, selector) === undefined)

    expect(missing).toEqual([])
  })

  it('gives every themed token a light and a dark value, the same in both dark rules', () => {
    expect(light.size).toBeGreaterThan(0)
    expect([...light.keys()].sort()).toEqual([...dark.keys()].sort())
    expect([...systemDark]).toEqual([...dark])
  })

  it('keeps the kit values (GUIDELINES.md "Color")', () => {
    const kit: [string, string, string][] = [
      ['--color-primary', '#0e6e8c', '#5bb8d4'],
      ['--color-bg', '#f3f3ef', '#0b1620'],
      ['--color-surface', '#ffffff', '#16212b'],
      ['--color-text', '#1f2937', '#f3f4f6'],
      ['--color-text-muted', '#4b5563', '#9ca3af'],
      ['--color-taken-text', '#15803d', '#4ade80'],
      ['--color-due-text', '#b45309', '#fbbf24'],
      ['--color-missed-text', '#b91c1c', '#f87171'],
      ['--color-skipped-text', '#4b5563', '#9ca3af'],
    ]
    for (const [name, lightValue, darkValue] of kit) {
      expect([name, light.get(name)?.toLowerCase(), dark.get(name)?.toLowerCase()]).toEqual([name, lightValue, darkValue])
    }
    const lightOnly: [string, string][] = [
      ['--color-on-primary', '#ffffff'],
      ['--color-border', '#e5e7eb'],
      ['--color-taken-bg', '#dcfce7'],
      ['--color-due-bg', '#fef3c7'],
      ['--color-skipped-bg', '#f3f4f6'],
      ['--color-taken-icon', '#15993f'],
      ['--color-due-icon', '#c96d04'],
      ['--color-missed-icon', '#dc2626'],
      ['--color-skipped-icon', '#6b7280'],
    ]
    for (const [name, value] of lightOnly) expect([name, light.get(name)?.toLowerCase()]).toEqual([name, value])
    expect(dark.get('--color-taken-bg')?.toLowerCase()).toBe('#12301f')
    expect(dark.get('--color-missed-bg')?.toLowerCase()).toBe('#2a1215')
  })

  it("draws the dark theme's toast as kit board 8 does: light, with a teal Undo", () => {
    const toast = ['--color-toast-bg', '--color-toast-text', '--color-toast-action', '--color-toast-on-action']

    expect(toast.map((name) => dark.get(name)?.toLowerCase())).toEqual(['#f3f4f6', '#0b1620', '#0e6e8c', '#ffffff'])
  })

  // Text needs 4.5:1 on what it sits on; icons and the edges of controls need 3:1.
  const TEXT = 4.5
  const NON_TEXT = 3
  // A skeleton block is decorative (aria-hidden, no information): it only has to be told apart
  // from the card or the page it sits on, as the borders are.
  const TELLS_APART = 1.3
  it.each([
    ['--color-text', '--color-bg', TEXT],
    ['--color-text', '--color-surface', TEXT],
    ['--color-text', '--color-surface-muted', TEXT],
    ['--color-text-muted', '--color-bg', TEXT],
    ['--color-text-muted', '--color-surface', TEXT],
    ['--color-text-muted', '--color-surface-muted', TEXT],
    ['--color-primary', '--color-bg', TEXT],
    ['--color-primary', '--color-surface', TEXT],
    ['--color-primary', '--color-primary-soft', TEXT],
    ['--color-on-primary', '--color-primary', TEXT],
    ['--color-on-primary', '--color-primary-hover', TEXT],
    ['--color-on-primary', '--color-primary-pressed', TEXT],
    ['--color-taken-text', '--color-taken-bg', TEXT],
    ['--color-due-text', '--color-due-bg', TEXT],
    ['--color-missed-text', '--color-missed-bg', TEXT],
    ['--color-skipped-text', '--color-skipped-bg', TEXT],
    ['--color-taken-icon', '--color-surface', NON_TEXT],
    ['--color-taken-icon', '--color-bg', NON_TEXT],
    ['--color-due-icon', '--color-surface', NON_TEXT],
    ['--color-due-icon', '--color-bg', NON_TEXT],
    ['--color-missed-icon', '--color-surface', NON_TEXT],
    ['--color-missed-icon', '--color-bg', NON_TEXT],
    ['--color-skipped-icon', '--color-surface', NON_TEXT],
    ['--color-skipped-icon', '--color-bg', NON_TEXT],
    ['--color-control-border', '--color-surface', NON_TEXT],
    ['--color-control-border', '--color-bg', NON_TEXT],
    ['--color-control-border', '--color-surface-muted', NON_TEXT],
    ['--color-med-outline', '--color-surface-muted', NON_TEXT],
    // A skeleton block on a card (surface) and on the page (bg), where the loading screens draw them.
    ['--color-skeleton', '--color-surface', TELLS_APART],
    ['--color-skeleton', '--color-bg', TELLS_APART],
    // The danger button (Delete) and error messages: missed red as text on the page.
    ['--color-missed-text', '--color-bg', TEXT],
    ['--color-missed-text', '--color-surface', TEXT],
    // A chosen option (ChoiceGroup) sits on primary-soft.
    ['--color-text', '--color-primary-soft', TEXT],
    ['--color-text-muted', '--color-primary-soft', TEXT],
    // The toast: the other theme's colors, with its Undo button and focus ring on them.
    ['--color-toast-text', '--color-toast-bg', TEXT],
    ['--color-toast-on-action', '--color-toast-action', TEXT],
    ['--color-toast-on-action', '--color-toast-action-hover', TEXT],
    ['--color-toast-on-action', '--color-toast-action-pressed', TEXT],
    // toast-action on the toast: Undo's fill and the focus ring need 3:1, and a persistent
    // toast's quiet Close sets its words in it, on the toast and on toast-soft (hovered, pressed).
    ['--color-toast-action', '--color-toast-bg', TEXT],
    ['--color-toast-action', '--color-toast-soft', TEXT],
    // Close while its toast's undo runs: off, in the toast's muted words.
    ['--color-toast-muted', '--color-toast-bg', TEXT],
  ] as const)('%s on %s reaches %s:1 in light and dark', (fg, bg, min) => {
    const ratios = [light, dark].map((theme) => Math.floor(contrast(color(theme, fg), color(theme, bg)) * 100) / 100)

    expect(Math.min(...ratios), `light ${ratios[0]}:1, dark ${ratios[1]}:1`).toBeGreaterThanOrEqual(min)
  })

  it('sizes text in rem, never below 15px (0.9375rem) at the default size', () => {
    const sizes = [...always].filter(([name]) => name.startsWith('--text-'))

    expect(sizes.length).toBeGreaterThan(0)
    for (const [name, value] of sizes) {
      expect(value, name).toMatch(/^\d*\.?\d+rem$/)
      expect(parseFloat(value), name).toBeGreaterThanOrEqual(0.9375)
    }
  })

  it('gives scripts (ui/motion.ts) the motion it gives stylesheets', () => {
    const ms = (name: string) => parseFloat(always.get(name) ?? '')

    expect(always.get('--ease-glide')).toBe(EASE_GLIDE)
    expect(ms('--dur-glide')).toBe(GLIDE_MS)
    expect(ms('--dur-fade')).toBe(FADE_MS)
    expect(4 * ms('--stagger-open') + ms('--dur-open')).toBe(OPEN_MS)
    expect(ms('--dur-confirm')).toBe(CONFIRM_MS)
  })

  it('defines every var() that a stylesheet in src uses', () => {
    // Set from script, not CSS: the tab bar and a showing toast publish the room they take;
    // React Aria's modal the visible viewport; a skeleton block (ui/Skeleton.tsx) its own size.
    const runtime = new Set(['--tabbar-height', '--toast-height', '--visual-viewport-height', '--skeleton-width', '--skeleton-height'])
    // Every stylesheet but tokens.css, the ones screens and features keep beside them
    // included. The glob only lists the files (it loads nothing); each is read from disk.
    const files = Object.keys(import.meta.glob(['../**/*.css', '!./tokens.css']))
    const defined = (css: string) => new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map(([, name]) => name))
    const tokens = defined(tokensCss)

    const missing = files.flatMap((file) => {
      const css = read(file)
      const local = defined(css)
      return [...css.matchAll(/var\(\s*(--[\w-]+)/g)]
        .map(([, name]) => name)
        .filter((name) => !tokens.has(name) && !local.has(name) && !runtime.has(name))
        .map((name) => `${file}: ${name}`)
    })
    expect(files).toEqual(expect.arrayContaining(['../index.css', '../ui/ui.css', '../screens/kit.css']))
    expect(files.filter((file) => file.endsWith('/tokens.css'))).toEqual([])
    expect(missing).toEqual([])
  })
})
