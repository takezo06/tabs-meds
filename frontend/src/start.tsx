import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { db } from './db/db'
import type { Settings } from './domain/types'
import { errorKind } from './features/doses/actions'
import { followStoredTheme, storedTheme, THEME_WAIT_MS } from './features/settings/startTheme'
import { StorageUnavailable } from './StorageUnavailable'
import { applyTheme } from './ui/theme'

/**
 * Starts the app in `container` (main.tsx). The database opens first, so it exists at its
 * current version before any screen asks for it (e2e/helpers.ts `seed` waits for exactly that).
 * The stored theme goes on <html> before the first render, so a Dark phone never flashes Light;
 * after that the theme follows the stored setting wherever it changes (Settings, a Restore,
 * Delete all data, an Undo on another screen). System removes the attribute, so the page
 * follows the phone live (ui/theme.ts).
 *
 * A database that cannot open (storage blocked, e.g. some private browsing) shows one plain
 * screen instead of an app that silently saves nothing, even when it fails after the app has
 * started. One held up (blocked by another tab) never keeps the app from starting: the open and
 * the theme read start together and each waits at most `waitMs` (THEME_WAIT_MS), so the first
 * render comes within about that long. The error is logged by its kind only.
 *
 * Returns a stop function (for tests): unmounts and stops following the theme.
 */
export function start(
  container: HTMLElement,
  {
    open = () => db.open(),
    readTheme,
    waitMs = THEME_WAIT_MS,
  }: { open?: () => Promise<unknown>; readTheme?: () => Promise<Settings['theme']>; waitMs?: number } = {},
): () => void {
  const root = createRoot(container)
  let failed = false
  let stopped = false
  let stopFollowing = () => {}
  const opened = open().then(
    () => {},
    (error: unknown) => {
      failed = true
      console.error('Opening the database failed:', errorKind(error))
      stopFollowing()
      if (stopped) return
      root.render(
        <StrictMode>
          <StorageUnavailable />
        </StrictMode>,
      )
    },
  )
  // Both start now, side by side: a held-up open delays the first render by waitMs at most,
  // never by the open's wait and then the theme's.
  const held = new Promise<void>((resolve) => setTimeout(resolve, waitMs))
  const theme = storedTheme(readTheme)

  void Promise.all([Promise.race([opened, held]), theme]).then(([, theme]) => {
    if (failed || stopped) return // the plain screen shows instead
    applyTheme(theme)
    stopFollowing = followStoredTheme(theme)
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    )
  })

  return () => {
    stopped = true
    stopFollowing()
    root.unmount()
  }
}
