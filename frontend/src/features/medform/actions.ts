import { errorKind } from '@tabs-meds/shared'

/** Logs that a data write failed, by the kind of error only (R85): its message could name a med. */
export function logWriteFailure(error: unknown): void {
  console.error('Saving the med failed:', errorKind(error))
}
