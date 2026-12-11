import { liveQuery } from 'dexie'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { getSetting } from './data/settings'
import { db } from './db/db'
import type { Settings } from './domain/types'
import { applyTheme } from './ui/theme'

// Open the database at startup, so it exists at its current version before any
// screen asks for it (e2e/helpers.ts `seed` waits for exactly that).
void db.open()

/** How long the first render waits for the stored theme before it goes ahead in System. */
const THEME_WAIT_MS = 1000

/**
 * The stored theme, or System when it can't be read in time: a database that fails to
 * open, or one held up (blocked by another tab), never keeps the app from starting.
 */
function storedTheme(): Promise<Settings['theme']> {
  return Promise.race([
    getSetting('theme').catch((): Settings['theme'] => 'system'),
    new Promise<Settings['theme']>((resolve) => setTimeout(() => resolve('system'), THEME_WAIT_MS)),
  ])
}

// The stored theme goes on <html> before the first render, so a Dark phone never
// flashes Light. After that the theme follows the stored setting wherever it changes:
// Settings, a Restore, Delete all data, or an Undo pressed on another screen. System
// removes the attribute, so the page follows the phone live (ui/theme.ts).
void storedTheme().then((theme) => {
  applyTheme(theme)
  let applied = theme
  liveQuery(() => getSetting('theme')).subscribe({
    next: (stored) => {
      if (stored === applied) return // only a change: the first answer repeats the theme just applied
      applied = stored
      applyTheme(stored)
    },
    error: () => {},
  })
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
})
