import type { Settings } from '../domain/types'
import { runViewTransition } from '../viewTransition'

/**
 * Applies the Theme setting. Light and Dark set data-theme on <html>, which tokens.css
 * puts before the phone's own setting. System removes it, so the page follows
 * prefers-color-scheme live, through CSS alone: no listener to keep in step.
 */
export function applyTheme(theme: Settings['theme']): void {
  const root = document.documentElement
  if (theme === 'system') delete root.dataset.theme
  else root.dataset.theme = theme
}

/** The theme a fade is on its way to, until it applies. */
let fadingTo: Settings['theme'] | null = null

/**
 * Applies a theme chosen while the app is open with a cross-fade, never a flash from light to dark
 * (at once with reduced motion). Settings and the watch on the stored theme both call it for one
 * choice: the second call finds the theme applied, or on its way, and does nothing.
 */
export function fadeToTheme(theme: Settings['theme']): void {
  if ((fadingTo ?? document.documentElement.dataset.theme ?? 'system') === theme) return
  fadingTo = theme
  runViewTransition(
    () => {
      if (fadingTo === theme) fadingTo = null
      applyTheme(theme)
    },
    { kind: 'theme' },
  )
}
