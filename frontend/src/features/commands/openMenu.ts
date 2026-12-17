import { createContext } from 'react'

/** Opens the command menu (App provides it); null outside the app, as in a screen's own tests. */
export const OpenCommandMenu = createContext<(() => void) | null>(null)
