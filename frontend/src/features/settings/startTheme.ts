import { liveQuery } from 'dexie'
import { getSetting } from '../../data/settings'
import type { Settings } from '../../domain/types'
import { applyTheme } from '../../ui/theme'

// The theme at start-up (main.tsx): read before the first render, then followed.

type Theme = Settings['theme']

/** How long the first render waits for the stored theme before it goes ahead in System. */
export const THEME_WAIT_MS = 1000

/** How long after a failed watch the theme is watched again: once per failure, never in a tight loop. */
export const THEME_RETRY_MS = 1000

/**
 * The stored theme, or System when it can't be read in time: a database that fails to
 * open, or one held up (blocked by another tab), never keeps the app from starting.
 */
export function storedTheme(read: () => Promise<Theme> = () => getSetting('theme')): Promise<Theme> {
  return Promise.race([
    read().catch((): Theme => 'system'),
    new Promise<Theme>((resolve) => setTimeout(() => resolve('system'), THEME_WAIT_MS)),
  ])
}

/** An error's kind (its name, such as a DOMException's), never its message, which could hold data. */
function kindOf(error: unknown): string {
  const name: unknown = typeof error === 'object' && error !== null ? (error as { name?: unknown }).name : undefined
  return typeof name === 'string' ? name : typeof error
}

/** What followStoredTheme watches: Dexie's liveQuery, or a stand-in in tests. */
export interface ThemeSource {
  subscribe(observer: { next: (theme: Theme) => void; error: (error: unknown) => void }): { unsubscribe(): void }
}

/**
 * Keeps <html> on the stored theme as it changes: Settings, a Restore, Delete all data,
 * or an Undo pressed on another screen. `applied` is the theme already applied; only a
 * change is applied again. A failure ends a liveQuery for good, so it is logged (its kind
 * only) and the theme is watched again THEME_RETRY_MS later. Returns a stop function.
 */
export function followStoredTheme(
  applied: Theme,
  watch: () => ThemeSource = () => liveQuery(() => getSetting('theme')),
  apply: (theme: Theme) => void = applyTheme,
): () => void {
  let current = applied
  let stopped = false
  let subscription: { unsubscribe(): void } | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  const follow = () => {
    retry = undefined
    subscription = watch().subscribe({
      next: (stored) => {
        if (stored === current) return // the first answer repeats the theme just applied
        current = stored
        apply(stored)
      },
      error: (error) => {
        console.error('Following the theme failed:', kindOf(error))
        if (!stopped) retry = setTimeout(follow, THEME_RETRY_MS)
      },
    })
  }
  follow()
  return () => {
    stopped = true
    clearTimeout(retry)
    subscription?.unsubscribe()
  }
}
