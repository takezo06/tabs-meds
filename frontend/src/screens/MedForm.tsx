import { copy } from '../copy'

// Placeholder until Track D builds adding (Task D1) and editing (Task D2) a med.
// Every screen gives its <h1> tabIndex={-1}: App moves focus there after a
// navigation, so screen readers announce the screen.
/** Adds a med when `id` is undefined, else edits that med. */
export function MedFormScreen({ id }: { id?: string }) {
  return <h1 tabIndex={-1}>{id === undefined ? copy.meds.addTitle : copy.meds.editTitle}</h1>
}
