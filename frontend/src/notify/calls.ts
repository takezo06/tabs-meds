import { errorKind } from '@tabs-meds/shared'
import type { Notifier } from './notifier'

/** One call to the notifier, named by its kind for the log (never with a med name). */
export type NotifierCall = { kind: keyof Notifier; run: () => Promise<void> }

/**
 * R81: runs notifier calls one after the other, after `after`, without anyone awaiting them. A
 * call that fails is logged by its kind only and the next one still runs; one that never answers
 * holds up only the calls behind it, never the UI. Returns the chain, for calls that must follow.
 */
export function notifyInOrder(calls: NotifierCall[], after: Promise<void> = Promise.resolve()): Promise<void> {
  return calls.reduce(
    (chain, call) =>
      // run() inside a promise: one that throws at once is caught and logged like one that rejects (R87).
      chain.then(() =>
        Promise.resolve()
          .then(() => call.run())
          .catch((error: unknown) => {
            console.warn('Notifier call failed:', call.kind, errorKind(error))
          }),
      ),
    after,
  )
}
