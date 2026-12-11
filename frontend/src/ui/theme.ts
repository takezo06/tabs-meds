import type { Settings } from '../domain/types'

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
