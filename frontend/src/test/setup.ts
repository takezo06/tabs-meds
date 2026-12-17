process.env.TZ = 'Asia/Manila' // Results never depend on the machine's zone; Node applies a runtime change.

import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import 'fake-indexeddb/auto'
import { afterEach } from 'vitest'
import { resetTakeGuard } from '../features/doses/doseGuard'

// This file runs in Node, but the app's types (tsconfig.app.json) rightly leave Node's globals out.
declare const process: { env: Record<string, string | undefined> }

// Vitest runs without globals, so Testing Library can't register its own cleanup.
// Every test also starts at the app root, with nothing to go forward to (a push
// drops the entries a previous test went back from).
// Service worker code is tested in the node environment (no DOM at all, as in a worker), so
// every DOM line here is guarded.
const hasDom = typeof window !== 'undefined'

afterEach(() => {
  cleanup()
  resetTakeGuard() // the dose guard is app-wide (R74): no dose stays guarded from one test to the next
  if (hasDom) history.pushState(null, '', '/')
})

// jsdom has no layout and logs "not implemented" for scrollTo, which App calls after each navigation.
if (hasDom) window.scrollTo = () => {}
