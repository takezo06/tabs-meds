import { copy } from '../copy'

// Placeholder until Track D builds the Meds list (Task D2).
// Every screen gives its <h1> tabIndex={-1}: App moves focus there after a
// navigation, so screen readers announce the screen.
export function MedsScreen() {
  return <h1 tabIndex={-1}>{copy.meds.title}</h1>
}
