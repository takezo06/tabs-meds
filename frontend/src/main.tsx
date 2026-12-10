import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { db } from './db/db'

// Open the database at startup, so it exists at its current version before any
// screen asks for it (e2e/helpers.ts `seed` waits for exactly that).
void db.open()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
