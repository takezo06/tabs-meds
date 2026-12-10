process.env.TZ = 'Asia/Manila' // Results never depend on the machine's zone; Node applies a runtime change.

import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import 'fake-indexeddb/auto'
import { afterEach } from 'vitest'

// This file runs in Node, but the app's types (tsconfig.app.json) rightly leave Node's globals out.
declare const process: { env: Record<string, string | undefined> }

// Vitest runs without globals, so Testing Library can't register its own cleanup.
// Every test also starts at the app root, with nothing to go forward to (a push
// drops the entries a previous test went back from).
afterEach(() => {
  cleanup()
  history.pushState(null, '', '/')
})

// jsdom has no layout and logs "not implemented" for scrollTo, which App calls after each navigation.
window.scrollTo = () => {}
