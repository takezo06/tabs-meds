import { vi } from 'vitest'

/**
 * Gives jsdom a matchMedia where the queries in `matching` match and every other doesn't.
 * Returns a function that changes which match, telling the listeners. Undone by vi.unstubAllGlobals().
 */
export function stubMatchMedia(matching: string[] = []): (next: string[]) => void {
  let current = new Set(matching)
  const listeners = new Set<() => void>()
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return current.has(query)
    },
    media: query,
    onchange: null,
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }))
  return (next) => {
    current = new Set(next)
    for (const listener of listeners) listener()
  }
}
