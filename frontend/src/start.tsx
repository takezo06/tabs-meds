import { StrictMode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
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
 * started. One held up (blocked by another tab) never keeps the app from starting: after
 * `waitMs` it goes ahead. The error is logged by its kind only.
 */
export function start(
  container: HTMLElement,
  {
    open = () => db.open(),
    readTheme,
    waitMs = THEME_WAIT_MS,
  }: { open?: () => Promise<unknown>; readTheme?: () => Promise<Settings['theme']>; waitMs?: number } = {},
): Root {
  const root = createRoot(container)
  let failed = false
  let stopFollowing = () => {}
  const opened = open().then(
    () => {},
    (error: unknown) => {
      failed = true
      console.error('Opening the database failed:', errorKind(error))
      stopFollowing()
      root.render(
        <StrictMode>
          <StorageUnavailable />
        </StrictMode>,
      )
    },
  )

  void Promise.race([opened, new Promise((resolve) => setTimeout(resolve, waitMs))])
    .then(() => (failed ? undefined : storedTheme(readTheme)))
    .then((theme) => {
      if (failed || theme === undefined) return // the plain screen shows instead
      applyTheme(theme)
      stopFollowing = followStoredTheme(theme)
      root.render(
        <StrictMode>
          <App />
        </StrictMode>,
      )
    })
  return root
}
