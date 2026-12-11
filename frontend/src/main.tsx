import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { db } from './db/db'
import { followStoredTheme, storedTheme } from './features/settings/startTheme'
import { applyTheme } from './ui/theme'

// Open the database at startup, so it exists at its current version before any
// screen asks for it (e2e/helpers.ts `seed` waits for exactly that).
void db.open()

// The stored theme goes on <html> before the first render, so a Dark phone never
// flashes Light. After that the theme follows the stored setting wherever it changes:
// Settings, a Restore, Delete all data, or an Undo pressed on another screen. System
// removes the attribute, so the page follows the phone live (ui/theme.ts).
void storedTheme().then((theme) => {
  applyTheme(theme)
  followStoredTheme(theme)
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
})
